import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import {
  matchBranchFromList,
  normalizeInventoryBranchId,
} from '@/lib/inventory/purchaseBillSync';
import {
  normalizeTransferLines,
  transferRawItemsBetweenBranches,
} from '@/lib/inventory/rawStockTransfer';

async function getRawTransferSession() {
  const session = await auth();
  if (!session?.user) return null;

  const role = ((session.user as any)?.role || '').toUpperCase() as string;
  const rawPerms = (session.user as any)?.customPermissions;
  let customPerms: Record<string, boolean> = {};
  if (rawPerms) {
    try {
      customPerms = typeof rawPerms === 'string' ? JSON.parse(rawPerms) : rawPerms;
    } catch {
      customPerms = {};
    }
  }

  const canRead =
    role === 'ADMIN' ||
    role === 'MANAGER' ||
    customPerms['inventory_management'] === true ||
    customPerms['inv_raw_ingredients'] === true;

  const canTransfer =
    role === 'ADMIN' ||
    role === 'MANAGER' ||
    customPerms['inventory_management'] === true ||
    customPerms['inv_raw_ingredients'] === true ||
    customPerms['inv_edit_delete'] === true;

  return {
    userId: (session.user as any)?.id as string | undefined,
    branchId: (session.user as any)?.branchId as string | undefined,
    role,
    canRead,
    canTransfer,
  };
}

export async function GET() {
  try {
    const ctx = await getRawTransferSession();
    if (!ctx) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!ctx.canRead) {
      return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    }

    let where: any = {};
    if (ctx.role !== 'ADMIN' && ctx.role !== 'MANAGER') {
      if (!ctx.branchId) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: No branch assigned to your account.' },
          { status: 403 }
        );
      }
      where = {
        OR: [{ fromBranchId: ctx.branchId }, { toBranchId: ctx.branchId }],
      };
    }

    const transfers = await prisma.rawStockTransfer.findMany({
      where,
      include: {
        fromBranch: { select: { id: true, name: true, code: true } },
        toBranch: { select: { id: true, name: true, code: true } },
        transferredBy: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });

    return NextResponse.json({
      success: true,
      transfers: transfers.map((t) => ({
        id: t.id,
        fromBranchId: t.fromBranchId,
        toBranchId: t.toBranchId,
        fromBranch: t.fromBranch,
        toBranch: t.toBranch,
        items: Array.isArray(t.items) ? t.items : [],
        totalItemsCount: t.totalItemsCount,
        totalValue: Number(t.totalValue),
        notes: t.notes,
        transferredBy: t.transferredBy?.name || 'Staff',
        createdAt: t.createdAt,
      })),
    });
  } catch (err: any) {
    console.error('GET /api/v1/admin/inventory/raw/transfer error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await getRawTransferSession();
    if (!ctx) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!ctx.canTransfer) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Raw stock transfer permission required.' },
        { status: 403 }
      );
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 });
    }

    if (Array.isArray(body.items)) {
      for (const raw of body.items) {
        const q = Number((raw as any)?.qty);
        if (!Number.isFinite(q) || q <= 0) {
          return NextResponse.json(
            { success: false, error: 'Each transfer item must have a positive quantity.' },
            { status: 400 }
          );
        }
      }
    }

    const rawFrom = normalizeInventoryBranchId(body.fromBranchId);
    const rawTo = normalizeInventoryBranchId(body.toBranchId);
    const normalizedItems = normalizeTransferLines(body.items);

    if (normalizedItems.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Select at least 1 inventory item with a positive quantity.' },
        { status: 400 }
      );
    }

    const activeBranches = await prisma.branch.findMany({
      where: { isActive: true },
      select: { id: true, name: true, code: true },
    });

    const fromBranch = rawFrom ? matchBranchFromList(activeBranches, rawFrom) : null;
    const toBranch = rawTo ? matchBranchFromList(activeBranches, rawTo) : null;

    if (rawFrom && !fromBranch) {
      return NextResponse.json(
        { success: false, error: 'Source branch does not exist or is inactive.' },
        { status: 400 }
      );
    }
    if (rawTo && !toBranch) {
      return NextResponse.json(
        { success: false, error: 'Destination branch does not exist or is inactive.' },
        { status: 400 }
      );
    }

    const fromBranchId = fromBranch ? fromBranch.id : null;
    const toBranchId = toBranch ? toBranch.id : null;

    // Branch isolation: non-ADMIN/MANAGER (SALESPERSON, etc.) can only transfer OUT of their own assigned branch
    if (ctx.role !== 'ADMIN' && ctx.role !== 'MANAGER') {
      if (!ctx.branchId) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: No branch assigned to your account.' },
          { status: 403 }
        );
      }
      const staffDbBranch = matchBranchFromList(activeBranches, ctx.branchId);
      const allowedFromId = staffDbBranch?.id || ctx.branchId;
      if (!fromBranchId || fromBranchId !== allowedFromId) {
        return NextResponse.json(
          { success: false, error: 'Forbidden: You can only transfer stock out of your assigned branch.' },
          { status: 403 }
        );
      }
    }

    if (fromBranchId === toBranchId) {
      return NextResponse.json(
        { success: false, error: 'Source and destination locations must be different.' },
        { status: 400 }
      );
    }

    const fromBranchLabel = fromBranch
      ? `${fromBranch.name} (${fromBranch.code})`
      : 'Central Warehouse (Warasiya)';
    const toBranchLabel = toBranch
      ? `${toBranch.name} (${toBranch.code})`
      : 'Central Warehouse (Warasiya)';

    const transfer = await prisma.$transaction(
      (tx) =>
        transferRawItemsBetweenBranches(tx, {
          fromBranchId,
          toBranchId,
          fromBranchLabel,
          toBranchLabel,
          items: normalizedItems,
          notes: body.notes,
          transferredById: ctx.userId || null,
        }),
      { timeout: 30000 }
    );

    return NextResponse.json({
      success: true,
      message: `Transferred ${normalizedItems.length} item(s) from ${fromBranchLabel} to ${toBranchLabel}.`,
      transfer: {
        ...transfer,
        totalValue: Number(transfer.totalValue),
      },
    });
  } catch (err: any) {
    console.error('POST /api/v1/admin/inventory/raw/transfer error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to transfer stock' },
      { status: 400 }
    );
  }
}

