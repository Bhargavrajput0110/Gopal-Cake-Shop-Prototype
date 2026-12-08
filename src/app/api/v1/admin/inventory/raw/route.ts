import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';

// ── Shared auth helper ──────────────────────────────────────────────────────
async function getSessionAndPerms() {
  const session = await auth();
  if (!session?.user) return { session: null, role: '', customPerms: {} as Record<string, boolean>, allowed: false };

  const role = ((session.user as any)?.role || '').toUpperCase() as string;
  const rawPerms = (session.user as any)?.customPermissions;
  let customPerms: Record<string, boolean> = {};
  if (rawPerms) {
    try {
      customPerms = typeof rawPerms === 'string' ? JSON.parse(rawPerms) : rawPerms;
    } catch (e) {}
  }

  // Raw Ingredients tab is ADMIN-sensitive (pantry cost visibility)
  const allowed =
    role === 'ADMIN' ||
    role === 'MANAGER' ||
    customPerms['inventory_management'] === true ||
    customPerms['inv_raw_ingredients'] === true;

  return { session, role, customPerms, allowed };
}

function resolveScopedBranch(
  requestedId: string | null | undefined,
  role: string,
  session: any,
  allowCentral = false
): { branchId: string | null; error?: NextResponse } {
  if (role === 'SALESPERSON' || role === 'MANAGER') {
    const userBranchId = (session.user as any)?.branchId || null;
    if (!userBranchId) {
      return {
        branchId: null,
        error: NextResponse.json(
          { success: false, error: 'Forbidden: No branch assigned to your account.' },
          { status: 403 }
        ),
      };
    }
    if (
      requestedId &&
      requestedId !== 'ALL' &&
      !(allowCentral && requestedId === 'CENTRAL') &&
      requestedId !== userBranchId
    ) {
      return {
        branchId: null,
        error: NextResponse.json(
          { success: false, error: 'Forbidden: Cannot access raw ingredients outside your assigned branch.' },
          { status: 403 }
        ),
      };
    }
    return { branchId: userBranchId };
  }
  return { branchId: requestedId || null };
}
// ───────────────────────────────────────────────────────────────────────────

// GET all raw ingredients with branch filtering
export async function GET(req: NextRequest) {
  try {
    const { session, role, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Raw Ingredients access not permitted.' }, { status: 403 });

    const { searchParams } = new URL(req.url);
    const rawBranchId = searchParams.get('branchId');

    const where: any = {};
    if (role === 'SALESPERSON' || role === 'MANAGER') {
      const scoped = resolveScopedBranch(rawBranchId, role, session, true);
      if (scoped.error) return scoped.error;
      const staffBranch = scoped.branchId;
      if (rawBranchId === 'CENTRAL') {
        where.branchId = null;
      } else if (staffBranch) {
        where.OR = [{ branchId: staffBranch }, { branchId: null }];
      }
    } else if (rawBranchId === 'CENTRAL') {
      where.branchId = null;
    } else if (rawBranchId && rawBranchId !== 'ALL') {
      where.OR = [
        { branchId: rawBranchId },
        { branchId: null } // items common to all or central kitchen
      ];
    }

    const ingredients = await prisma.rawIngredient.findMany({
      where,
      include: {
        branch: { select: { id: true, name: true, code: true } }
      },
      orderBy: { name: 'asc' }
    });

    const totalStockKg = ingredients
      .filter(i => i.unit === 'kg')
      .reduce((sum, i) => sum + Number(i.currentStock), 0);

    const lowStockAlerts = ingredients.filter(
      i => Number(i.currentStock) <= Number(i.minAlertLevel)
    ).length;

    return NextResponse.json({
      success: true,
      ingredients,
      stats: {
        totalItemsCount: ingredients.length,
        totalStockKg: Math.round(totalStockKg),
        lowStockAlerts
      }
    });
  } catch (err: any) {
    console.error('GET /api/v1/admin/inventory/raw error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// POST: Add or adjust raw ingredient stock with branch association
export async function POST(req: NextRequest) {
  try {
    const { session, role, customPerms, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Raw Ingredients access not permitted.' }, { status: 403 });

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 });
    }
    const {
      name,
      category,
      subCategory,
      variantLabel,
      sellingPrice,
      currentStock,
      unit,
      minAlertLevel,
      costPerUnit,
      branchId: rawBranchId,
      notes,
      bestBeforeDate,
      shelfLifeDays,
      action = 'CREATE_OR_UPDATE'
    } = body;

    const scoped = resolveScopedBranch(rawBranchId, role, session, false);
    if (scoped.error) return scoped.error;
    const branchId = scoped.branchId;

    if (action === 'ADJUST_STOCK') {
      const { id, adjustmentQty, operation = 'ADD' } = body;
      if (!id) return NextResponse.json({ success: false, error: 'Ingredient ID required' }, { status: 400 });

      const rawAdj = Number(adjustmentQty);
      if (!Number.isFinite(rawAdj) || rawAdj <= 0) {
        return NextResponse.json({ success: false, error: 'adjustmentQty must be a positive number' }, { status: 400 });
      }

      const result = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'raw_ing:' + String(id)}))`;
        const existing = await tx.rawIngredient.findUnique({ where: { id } });
        if (!existing) {
          return { status: 404 as const, error: 'Ingredient not found' };
        }

        // Branch isolation for SALESPERSON and MANAGER (also blocks null Central Warehouse rows)
        if ((role === 'SALESPERSON' || role === 'MANAGER') && (!branchId || existing.branchId !== branchId)) {
          return { status: 403 as const, error: 'Forbidden: Ingredient belongs to a different branch or Central Warehouse.' };
        }

        const newQty = operation === 'ADD'
          ? Number(existing.currentStock) + rawAdj
          : Math.max(0, Number(existing.currentStock) - rawAdj);

        const updated = await tx.rawIngredient.update({
          where: { id },
          data: { currentStock: newQty }
        });

        return { status: 200 as const, existing, updated, newQty };
      });

      if (result.status !== 200) {
        return NextResponse.json({ success: false, error: result.error }, { status: result.status });
      }

      return NextResponse.json({
        success: true,
        message: `Updated ${result.existing.name} stock to ${result.newQty} ${result.existing.unit}`,
        ingredient: result.updated
      });
    }

    // Create / Update: requires edit permission
    const canEdit = role === 'ADMIN' || role === 'MANAGER' || customPerms['inv_edit_delete'] === true;
    if (!canEdit) {
      return NextResponse.json({ success: false, error: 'Forbidden: Modify permission (inv_edit_delete) required to add/update raw ingredients.' }, { status: 403 });
    }

    if (!name) {
      return NextResponse.json({ success: false, error: 'Ingredient name is required' }, { status: 400 });
    }

    if (currentStock !== undefined && (!Number.isFinite(Number(currentStock)) || Number(currentStock) < 0)) {
      return NextResponse.json({ success: false, error: 'currentStock cannot be negative' }, { status: 400 });
    }
    if (minAlertLevel !== undefined && (!Number.isFinite(Number(minAlertLevel)) || Number(minAlertLevel) < 0)) {
      return NextResponse.json({ success: false, error: 'minAlertLevel cannot be negative' }, { status: 400 });
    }
    if (costPerUnit !== undefined && (!Number.isFinite(Number(costPerUnit)) || Number(costPerUnit) < 0)) {
      return NextResponse.json({ success: false, error: 'costPerUnit cannot be negative' }, { status: 400 });
    }
    if (sellingPrice !== undefined && sellingPrice !== null && sellingPrice !== '' && (!Number.isFinite(Number(sellingPrice)) || Number(sellingPrice) < 0)) {
      return NextResponse.json({ success: false, error: 'sellingPrice cannot be negative' }, { status: 400 });
    }

    let computedBestBefore: Date | null = null;
    if (bestBeforeDate) {
      computedBestBefore = new Date(bestBeforeDate);
      if (Number.isNaN(computedBestBefore.getTime())) {
        return NextResponse.json({ success: false, error: 'Invalid bestBeforeDate format' }, { status: 400 });
      }
    } else if (shelfLifeDays !== undefined && shelfLifeDays !== null && shelfLifeDays !== '') {
      const days = Number(shelfLifeDays);
      if (!Number.isFinite(days) || days < 0) {
        return NextResponse.json({ success: false, error: 'shelfLifeDays cannot be negative' }, { status: 400 });
      }
      if (days > 0) {
        computedBestBefore = new Date();
        computedBestBefore.setDate(computedBestBefore.getDate() + days);
        computedBestBefore.setHours(23, 59, 59, 999);
      }
    }

    // Upsert strictly scoped by name + exact branchId (null for Central Warehouse)
    const targetBranch = branchId === 'CENTRAL' || branchId === 'ALL' ? null : (branchId || null);
    const existing = await prisma.rawIngredient.findFirst({
      where: {
        name: { equals: name.trim(), mode: 'insensitive' },
        branchId: targetBranch
      }
    });

    const centralTemplate = !existing && targetBranch !== null
      ? await prisma.rawIngredient.findFirst({
          where: {
            name: { equals: name.trim(), mode: 'insensitive' },
            branchId: null
          }
        })
      : null;

    let ingredient;
    if (existing) {
      ingredient = await prisma.rawIngredient.update({
        where: { id: existing.id },
        data: {
          category: category || existing.category,
          subCategory: subCategory !== undefined ? (subCategory || null) : existing.subCategory,
          variantLabel: variantLabel !== undefined ? (variantLabel || null) : existing.variantLabel,
          sellingPrice: sellingPrice !== undefined ? (sellingPrice !== null && sellingPrice !== '' ? Number(sellingPrice) : null) : existing.sellingPrice,
          currentStock: currentStock !== undefined ? Number(currentStock) : existing.currentStock,
          unit: unit || existing.unit,
          minAlertLevel: minAlertLevel !== undefined ? Number(minAlertLevel) : existing.minAlertLevel,
          costPerUnit: costPerUnit !== undefined ? Number(costPerUnit) : existing.costPerUnit,
          branchId: targetBranch,
          notes: notes !== undefined ? notes : existing.notes,
          bestBeforeDate: computedBestBefore || existing.bestBeforeDate
        }
      });
    } else {
      ingredient = await prisma.rawIngredient.create({
        data: {
          name: centralTemplate?.name || name.trim(),
          category: category || centralTemplate?.category || 'Basic Baking Ingredients',
          subCategory: subCategory !== undefined ? (subCategory || null) : (centralTemplate?.subCategory ?? null),
          variantLabel: variantLabel !== undefined ? (variantLabel || null) : (centralTemplate?.variantLabel ?? null),
          sellingPrice: sellingPrice !== undefined && sellingPrice !== null && sellingPrice !== ''
            ? Number(sellingPrice)
            : (centralTemplate?.sellingPrice ?? null),
          currentStock: Number(currentStock) || 0,
          unit: unit || centralTemplate?.unit || 'pcs',
          minAlertLevel: minAlertLevel !== undefined ? Number(minAlertLevel) : (centralTemplate ? Number(centralTemplate.minAlertLevel) : 2),
          costPerUnit: Number(costPerUnit) || 0,
          branchId: targetBranch,
          notes,
          bestBeforeDate: computedBestBefore
        }
      });
    }

    return NextResponse.json({
      success: true,
      message: `Raw ingredient "${ingredient.name}" saved successfully`,
      ingredient
    });
  } catch (err: any) {
    console.error('POST /api/v1/admin/inventory/raw error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// PUT: Modify an existing raw ingredient
export async function PUT(req: NextRequest) {
  try {
    const { session, role, customPerms, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Raw Ingredients access not permitted.' }, { status: 403 });

    const canEdit = role === 'ADMIN' || role === 'MANAGER' || customPerms['inv_edit_delete'] === true;
    if (!canEdit) {
      return NextResponse.json({ success: false, error: 'Forbidden: Modify permission (inv_edit_delete) required.' }, { status: 403 });
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 });
    }
    const { id, name, category, subCategory, variantLabel, sellingPrice, currentStock, unit, minAlertLevel, costPerUnit, bestBeforeDate, notes } = body;

    if (!id) return NextResponse.json({ success: false, error: 'Ingredient ID required' }, { status: 400 });

    const existing = await prisma.rawIngredient.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Ingredient not found' }, { status: 404 });
    }
    if (role === 'SALESPERSON' || role === 'MANAGER') {
      const userBranchId = (session.user as any)?.branchId;
      if (!userBranchId || existing.branchId !== userBranchId) {
        return NextResponse.json({ success: false, error: 'Forbidden: Cannot modify raw ingredients outside your assigned branch.' }, { status: 403 });
      }
    }

    const dataToUpdate: any = {};
    if (name !== undefined) dataToUpdate.name = name.trim();
    if (category !== undefined) dataToUpdate.category = category;
    if (subCategory !== undefined) dataToUpdate.subCategory = subCategory || null;
    if (variantLabel !== undefined) dataToUpdate.variantLabel = variantLabel || null;
    if (sellingPrice !== undefined) {
      if (sellingPrice !== null && sellingPrice !== '') {
        const val = Number(sellingPrice);
        if (!Number.isFinite(val) || val < 0) {
          return NextResponse.json({ success: false, error: 'sellingPrice cannot be negative' }, { status: 400 });
        }
        dataToUpdate.sellingPrice = val;
      } else {
        dataToUpdate.sellingPrice = null;
      }
    }
    if (currentStock !== undefined) {
      const val = Number(currentStock);
      if (!Number.isFinite(val) || val < 0) {
        return NextResponse.json({ success: false, error: 'currentStock cannot be negative' }, { status: 400 });
      }
      dataToUpdate.currentStock = val;
    }
    if (unit !== undefined) dataToUpdate.unit = unit;
    if (minAlertLevel !== undefined) {
      const val = Number(minAlertLevel);
      if (!Number.isFinite(val) || val < 0) {
        return NextResponse.json({ success: false, error: 'minAlertLevel cannot be negative' }, { status: 400 });
      }
      dataToUpdate.minAlertLevel = val;
    }
    if (costPerUnit !== undefined) {
      const val = Number(costPerUnit);
      if (!Number.isFinite(val) || val < 0) {
        return NextResponse.json({ success: false, error: 'costPerUnit cannot be negative' }, { status: 400 });
      }
      dataToUpdate.costPerUnit = val;
    }
    if (notes !== undefined) dataToUpdate.notes = notes;
    if (bestBeforeDate !== undefined) {
      if (bestBeforeDate) {
        const parsed = new Date(bestBeforeDate);
        if (Number.isNaN(parsed.getTime())) {
          return NextResponse.json({ success: false, error: 'Invalid bestBeforeDate format' }, { status: 400 });
        }
        dataToUpdate.bestBeforeDate = parsed;
      } else {
        dataToUpdate.bestBeforeDate = null;
      }
    }

    const updated = await prisma.rawIngredient.update({
      where: { id },
      data: dataToUpdate
    });

    return NextResponse.json({ success: true, message: 'Raw ingredient updated successfully', ingredient: updated });
  } catch (err: any) {
    console.error('PUT /api/v1/admin/inventory/raw error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// DELETE: Delete a raw ingredient
export async function DELETE(req: NextRequest) {
  try {
    const { session, role, customPerms, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Raw Ingredients access not permitted.' }, { status: 403 });

    const canDelete = role === 'ADMIN' || customPerms['inv_edit_delete'] === true;
    if (!canDelete) {
      return NextResponse.json({ success: false, error: 'Forbidden: Delete permission (inv_edit_delete) required.' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) return NextResponse.json({ success: false, error: 'Ingredient ID required' }, { status: 400 });

    const existing = await prisma.rawIngredient.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Ingredient not found' }, { status: 404 });
    }
    if (role === 'SALESPERSON' || role === 'MANAGER') {
      const userBranchId = (session.user as any)?.branchId;
      if (!userBranchId || existing.branchId !== userBranchId) {
        return NextResponse.json({ success: false, error: 'Forbidden: Cannot delete raw ingredients outside your assigned branch.' }, { status: 403 });
      }
    }

    await prisma.rawIngredient.delete({ where: { id } });

    return NextResponse.json({ success: true, message: 'Raw ingredient deleted successfully' });
  } catch (err: any) {
    console.error('DELETE /api/v1/admin/inventory/raw error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
