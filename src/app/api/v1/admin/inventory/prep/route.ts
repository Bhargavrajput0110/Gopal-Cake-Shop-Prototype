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

  const allowed =
    role === 'ADMIN' ||
    role === 'MANAGER' ||
    role === 'CHEF' ||
    customPerms['inventory_management'] === true ||
    customPerms['inv_kitchen_prep'] === true;

  return { session, role, customPerms, allowed };
}

function resolveScopedBranch(
  requestedId: string | null | undefined,
  role: string,
  session: any,
  allowCentral = false
): { branchId: string | null; error?: NextResponse } {
  if (role === 'SALESPERSON' || role === 'MANAGER' || role === 'CHEF') {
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
          { success: false, error: 'Forbidden: Cannot access prep stock outside your assigned branch.' },
          { status: 403 }
        ),
      };
    }
    return { branchId: userBranchId };
  }
  return { branchId: requestedId || null };
}
// ───────────────────────────────────────────────────────────────────────────

// GET: Fetch prep stocks (Sponges, Creams, Fillings) with branch & category filtering
export async function GET(req: NextRequest) {
  try {
    const { session, role, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Kitchen Prep access not permitted.' }, { status: 403 });

    const { searchParams } = new URL(req.url);
    const rawBranchId = searchParams.get('branchId');
    const category = searchParams.get('category');

    const scoped = resolveScopedBranch(rawBranchId, role, session, true);
    if (scoped.error) return scoped.error;
    const branchId = scoped.branchId;

    const where: any = {};
    if (branchId && branchId !== 'ALL') {
      where.OR = [
        { branchId: branchId },
        { branchId: null } // Central Warasiya factory / common to all
      ];
    }
    if (category && category !== 'ALL') {
      where.category = category;
    }

    const items = await prisma.prepStock.findMany({
      where,
      include: {
        branch: { select: { id: true, name: true, code: true } }
      },
      orderBy: [{ category: 'asc' }, { name: 'asc' }]
    });

    const totalSpongesCount = items
      .filter(i => i.category === 'SPONGE')
      .reduce((sum, i) => sum + Number(i.currentStock), 0);

    const totalCreamsKg = items
      .filter(i => i.category === 'CREAM')
      .reduce((sum, i) => sum + Number(i.currentStock), 0);

    const lowStockAlerts = items.filter(
      i => Number(i.currentStock) <= Number(i.minAlertLevel)
    ).length;

    return NextResponse.json({
      success: true,
      items,
      stats: {
        totalItemsCount: items.length,
        totalSpongesCount: Math.round(totalSpongesCount),
        totalCreamsKg: Math.round(totalCreamsKg),
        lowStockAlerts
      }
    });
  } catch (err: any) {
    console.error('GET /api/v1/admin/inventory/prep error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// POST: Add new prep stock or Chef Log / Quick Deduct
export async function POST(req: NextRequest) {
  try {
    const { session, role, customPerms, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Kitchen Prep access not permitted.' }, { status: 403 });

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 });
    }
    const {
      action = 'CREATE_OR_UPDATE',
      id,
      name,
      category = 'SPONGE',
      flavor,
      currentStock = 0,
      unit = 'pcs',
      minAlertLevel = 5,
      costPerUnit = 0,
      branchId: rawBranchId,
      adjustmentQty,
      operation = 'SUBTRACT',
      notes,
      bestBeforeDate,
      shelfLifeDays = 3
    } = body;

    const scoped = resolveScopedBranch(rawBranchId, role, session, false);
    if (scoped.error) return scoped.error;
    const branchId = scoped.branchId;

    // Action: Chef Log / Quick Adjust (-1, -5, +10)
    if (action === 'CHEF_LOG' || action === 'ADJUST_STOCK') {
      if (!id || adjustmentQty === undefined) {
        return NextResponse.json({ success: false, error: 'Item ID and adjustment quantity are required' }, { status: 400 });
      }

      const rawAdj = Number(adjustmentQty);
      if (!Number.isFinite(rawAdj) || rawAdj <= 0) {
        return NextResponse.json({ success: false, error: 'adjustmentQty must be a positive number' }, { status: 400 });
      }

      const result = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'prep_stock:' + String(id)}))`;
        const existing = await tx.prepStock.findUnique({ where: { id } });
        if (!existing) {
          return { status: 404 as const, error: 'Prep stock item not found' };
        }

        // Branch isolation for SALESPERSON and MANAGER (also blocks null Central Warehouse rows)
        if ((role === 'SALESPERSON' || role === 'MANAGER') && (!branchId || existing.branchId !== branchId)) {
          return { status: 403 as const, error: 'Forbidden: Item belongs to a different branch or Central Warehouse.' };
        }

        const newStock = operation === 'ADD'
          ? Number(existing.currentStock) + rawAdj
          : Math.max(0, Number(existing.currentStock) - rawAdj);

        const updated = await tx.prepStock.update({
          where: { id },
          data: { currentStock: newStock }
        });

        return { status: 200 as const, existing, updated, newStock };
      });

      if (result.status !== 200) {
        return NextResponse.json({ success: false, error: result.error }, { status: result.status });
      }

      return NextResponse.json({
        success: true,
        message: `${operation === 'ADD' ? 'Added' : 'Chef consumed'} ${rawAdj} ${result.existing.unit} of ${result.existing.name}. Remaining: ${result.newStock}`,
        item: result.updated
      });
    }

    // Action: Create or Update — requires edit permission
    const canEdit = role === 'ADMIN' || role === 'MANAGER' || customPerms['inv_edit_delete'] === true;
    if (!canEdit) {
      return NextResponse.json({ success: false, error: 'Forbidden: Modify permission (inv_edit_delete) required to add/update prep items.' }, { status: 403 });
    }

    if (!name || !name.trim()) {
      return NextResponse.json({ success: false, error: 'Item name is required' }, { status: 400 });
    }

    const parsedStock = Number(currentStock);
    if (!Number.isFinite(parsedStock) || parsedStock < 0) {
      return NextResponse.json({ success: false, error: 'currentStock cannot be negative' }, { status: 400 });
    }
    const parsedMinAlert = Number(minAlertLevel);
    if (!Number.isFinite(parsedMinAlert) || parsedMinAlert < 0) {
      return NextResponse.json({ success: false, error: 'minAlertLevel cannot be negative' }, { status: 400 });
    }
    const parsedCost = Number(costPerUnit);
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      return NextResponse.json({ success: false, error: 'costPerUnit cannot be negative' }, { status: 400 });
    }

    const trimmedName = name.trim();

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

    const targetBranch = branchId && branchId !== 'ALL' ? branchId : null;
    const existing = await prisma.prepStock.findFirst({
      where: {
        name: { equals: trimmedName, mode: 'insensitive' },
        branchId: targetBranch
      }
    });

    let item;
    if (existing) {
      item = await prisma.prepStock.update({
        where: { id: existing.id },
        data: {
          category,
          flavor: flavor || existing.flavor,
          currentStock: body.currentStock !== undefined ? parsedStock : existing.currentStock,
          unit: unit || existing.unit,
          minAlertLevel: body.minAlertLevel !== undefined ? parsedMinAlert : existing.minAlertLevel,
          costPerUnit: body.costPerUnit !== undefined ? parsedCost : existing.costPerUnit,
          branchId: targetBranch,
          notes: notes || existing.notes,
          bestBeforeDate: computedBestBefore || existing.bestBeforeDate
        }
      });
    } else {
      item = await prisma.prepStock.create({
        data: {
          name: trimmedName,
          category,
          flavor: flavor || null,
          currentStock: parsedStock,
          unit: unit || 'pcs',
          minAlertLevel: parsedMinAlert,
          costPerUnit: parsedCost,
          branchId: targetBranch,
          notes: notes || null,
          bestBeforeDate: computedBestBefore
        }
      });
    }

    return NextResponse.json({
      success: true,
      message: `Prep stock item "${item.name}" saved successfully`,
      item
    });
  } catch (err: any) {
    console.error('POST /api/v1/admin/inventory/prep error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// PUT: Modify an existing prep stock item
export async function PUT(req: NextRequest) {
  try {
    const { session, role, customPerms, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Kitchen Prep access not permitted.' }, { status: 403 });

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
    const { id, name, category, flavor, currentStock, minAlertLevel, unit, bestBeforeDate } = body;

    if (!id) return NextResponse.json({ success: false, error: 'Item ID required' }, { status: 400 });

    const existing = await prisma.prepStock.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Prep stock item not found' }, { status: 404 });
    }
    if (role === 'SALESPERSON' || role === 'MANAGER' || role === 'CHEF') {
      const userBranchId = (session.user as any)?.branchId;
      if (!userBranchId || existing.branchId !== userBranchId) {
        return NextResponse.json({ success: false, error: 'Forbidden: Cannot modify prep stock outside your assigned branch.' }, { status: 403 });
      }
    }

    const dataToUpdate: any = {};
    if (name !== undefined) dataToUpdate.name = name.trim();
    if (category !== undefined) dataToUpdate.category = category;
    if (flavor !== undefined) dataToUpdate.flavor = flavor;
    if (currentStock !== undefined) {
      const val = Number(currentStock);
      if (!Number.isFinite(val) || val < 0) {
        return NextResponse.json({ success: false, error: 'currentStock cannot be negative' }, { status: 400 });
      }
      dataToUpdate.currentStock = val;
    }
    if (minAlertLevel !== undefined) {
      const val = Number(minAlertLevel);
      if (!Number.isFinite(val) || val < 0) {
        return NextResponse.json({ success: false, error: 'minAlertLevel cannot be negative' }, { status: 400 });
      }
      dataToUpdate.minAlertLevel = val;
    }
    if (unit !== undefined) dataToUpdate.unit = unit;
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

    const updated = await prisma.prepStock.update({
      where: { id },
      data: dataToUpdate
    });

    return NextResponse.json({ success: true, message: 'Prep stock item updated successfully', item: updated });
  } catch (err: any) {
    console.error('PUT /api/v1/admin/inventory/prep error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// DELETE: Delete a prep stock item
export async function DELETE(req: NextRequest) {
  try {
    const { session, role, customPerms, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Kitchen Prep access not permitted.' }, { status: 403 });

    const canDelete = role === 'ADMIN' || customPerms['inv_edit_delete'] === true;
    if (!canDelete) {
      return NextResponse.json({ success: false, error: 'Forbidden: Delete permission (inv_edit_delete) required.' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) return NextResponse.json({ success: false, error: 'Item ID required' }, { status: 400 });

    const existing = await prisma.prepStock.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Prep stock item not found' }, { status: 404 });
    }
    if (role === 'SALESPERSON' || role === 'MANAGER' || role === 'CHEF') {
      const userBranchId = (session.user as any)?.branchId;
      if (!userBranchId || existing.branchId !== userBranchId) {
        return NextResponse.json({ success: false, error: 'Forbidden: Cannot delete prep stock outside your assigned branch.' }, { status: 403 });
      }
    }

    await prisma.prepStock.delete({ where: { id } });

    return NextResponse.json({ success: true, message: 'Prep item deleted successfully' });
  } catch (err: any) {
    console.error('DELETE /api/v1/admin/inventory/prep error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
