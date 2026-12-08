import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';

// ── Shared auth helper ──────────────────────────────────────────────────────
async function getSessionAndPerms() {
  const session = await auth();
  if (!session?.user) return { session: null, role: '', customPerms: {}, allowed: false };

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
    customPerms['inventory_management'] === true ||
    customPerms['inv_brownie_trays'] === true;

  return { session, role, customPerms, allowed };
}

function resolveScopedBranch(
  requestedId: string | null | undefined,
  role: string,
  session: any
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
    if (requestedId && requestedId !== 'ALL' && requestedId !== userBranchId) {
      return {
        branchId: null,
        error: NextResponse.json(
          { success: false, error: 'Forbidden: Cannot access brownie trays outside your assigned branch.' },
          { status: 403 }
        ),
      };
    }
    return { branchId: userBranchId };
  }
  return { branchId: requestedId || null };
}
// ───────────────────────────────────────────────────────────────────────────

// GET: Fetch brownie trays by branch & date filter
export async function GET(req: NextRequest) {
  try {
    const { session, role, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Brownie Tray access not permitted.' }, { status: 403 });

    const { searchParams } = new URL(req.url);
    const rawBranchId = searchParams.get('branchId');
    const status = searchParams.get('status');
    const dateFilter = searchParams.get('dateFilter') || 'ALL';

    // Branch isolation for SALESPERSON and MANAGER
    const scoped = resolveScopedBranch(rawBranchId, role, session);
    if (scoped.error) return scoped.error;
    const branchId = scoped.branchId;

    const where: any = {};
    if (branchId && branchId !== 'ALL') {
      where.branchId = branchId;
    }
    if (status && status !== 'ALL') {
      where.status = status;
    }

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date();
    endOfToday.setHours(23, 59, 59, 999);

    if (dateFilter === 'TODAY') {
      where.createdAt = { gte: startOfToday, lte: endOfToday };
    } else if (dateFilter === 'YESTERDAY') {
      const startOfYesterday = new Date(startOfToday);
      startOfYesterday.setDate(startOfYesterday.getDate() - 1);
      const endOfYesterday = new Date(startOfYesterday);
      endOfYesterday.setHours(23, 59, 59, 999);
      where.createdAt = { gte: startOfYesterday, lte: endOfYesterday };
    } else if (dateFilter === 'LAST_7_DAYS') {
      const sevenDaysAgo = new Date(startOfToday);
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      where.createdAt = { gte: sevenDaysAgo, lte: endOfToday };
    }

    const trays = await prisma.brownieTray.findMany({
      where,
      include: {
        branch: { select: { id: true, name: true, code: true } }
      },
      orderBy: [{ createdAt: 'desc' }]
    });

    const activeTrays = trays.filter(t => t.status === 'CUT_INTO_PIECES' || t.status === 'UNOPENED');
    const totalPiecesAvailable = activeTrays.reduce((sum, t) => sum + Math.max(0, t.totalPieces - t.soldPieces), 0);
    const totalPiecesSold = trays.reduce((sum, t) => sum + t.soldPieces, 0);

    return NextResponse.json({
      success: true,
      trays,
      stats: {
        activeTraysCount: activeTrays.length,
        totalPiecesAvailable,
        totalPiecesSold,
        totalTraysRecorded: trays.length
      }
    });
  } catch (err: any) {
    console.error('GET /api/v1/admin/inventory/brownies error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// POST: Inward tray, Cut tray into pieces, or sell piece
export async function POST(req: NextRequest) {
  try {
    const { session, role, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Brownie Tray access not permitted.' }, { status: 403 });

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 });
    }
    const { action = 'INWARD_TRAY' } = body;

    // 1. INWARD NEW TRAY FROM WARASIYA FACTORY
    if (action === 'INWARD_TRAY') {
      const { branchId: rawBrId, title = 'Walnut Choco Brownie Tray', flavor = 'Walnut Dark Choco', piecePrice = 80, initialPieces = 50, cutNow = true, cutBy, bestBeforeDate, shelfLifeDays = 4 } = body;
      const scoped = resolveScopedBranch(rawBrId, role, session);
      if (scoped.error) return scoped.error;
      const branchId = scoped.branchId;

      if (!branchId || branchId === 'ALL') {
        return NextResponse.json({ success: false, error: 'Please select an outlet branch for this tray' }, { status: 400 });
      }

      const parsedPrice = Number(piecePrice);
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
        return NextResponse.json({ success: false, error: 'piecePrice must be a non-negative number' }, { status: 400 });
      }

      const parsedPieces = Number(initialPieces);
      if (!Number.isFinite(parsedPieces) || !Number.isInteger(parsedPieces) || parsedPieces <= 0) {
        return NextResponse.json({ success: false, error: 'initialPieces must be a positive integer' }, { status: 400 });
      }

      const branch = await prisma.branch.findUnique({ where: { id: branchId } });
      const branchCode = branch?.code || 'BR';
      const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
      const randomSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
      const trayCode = `TRAY-BRW-${branchCode}-${datePart}-${randomSuffix}`;

      let computedBestBefore: Date | null = null;
      if (bestBeforeDate) {
        computedBestBefore = new Date(bestBeforeDate);
        if (Number.isNaN(computedBestBefore.getTime())) {
          return NextResponse.json({ success: false, error: 'Invalid bestBeforeDate format' }, { status: 400 });
        }
      } else if (shelfLifeDays !== undefined && shelfLifeDays !== null && shelfLifeDays !== '') {
        const days = Number(shelfLifeDays);
        if (!Number.isFinite(days) || days < 0) {
          return NextResponse.json({ success: false, error: 'shelfLifeDays must be a non-negative number' }, { status: 400 });
        }
        if (days > 0) {
          computedBestBefore = new Date();
          computedBestBefore.setDate(computedBestBefore.getDate() + days);
          computedBestBefore.setHours(23, 59, 59, 999);
        }
      }

      const tray = await prisma.brownieTray.create({
        data: {
          trayCode,
          title,
          flavor,
          branchId,
          piecePrice: parsedPrice,
          totalPieces: parsedPieces,
          soldPieces: 0,
          status: cutNow ? 'CUT_INTO_PIECES' : 'UNOPENED',
          cutBy: cutNow ? (cutBy || 'Outlet Staff') : null,
          bestBeforeDate: computedBestBefore,
          ...(cutNow ? { cutAt: new Date() } : {})
        },
        include: { branch: true }
      });

      return NextResponse.json({
        success: true,
        message: `Brownie Tray #${tray.trayCode} inwarded (${tray.totalPieces} pieces ready to sell)`,
        tray
      });
    }

    // 2. CUT TRAY
    if (action === 'CUT_TRAY') {
      const { id, pieces = 50, cutBy } = body;
      if (!id) return NextResponse.json({ success: false, error: 'Tray ID required' }, { status: 400 });

      const parsedPieces = Number(pieces);
      if (!Number.isFinite(parsedPieces) || !Number.isInteger(parsedPieces) || parsedPieces <= 0) {
        return NextResponse.json({ success: false, error: 'pieces must be a positive integer' }, { status: 400 });
      }

      const existing = await prisma.brownieTray.findUnique({ where: { id } });
      if (!existing) {
        return NextResponse.json({ success: false, error: 'Brownie tray not found' }, { status: 404 });
      }
      if (role === 'SALESPERSON' || role === 'MANAGER') {
        const userBranchId = (session.user as any)?.branchId;
        if (!userBranchId || existing.branchId !== userBranchId) {
          return NextResponse.json({ success: false, error: 'Forbidden: Tray belongs to a different branch.' }, { status: 403 });
        }
      }

      if (existing.status !== 'UNOPENED') {
        return NextResponse.json(
          { success: false, error: `Conflict: Only UNOPENED trays can be cut (current status: ${existing.status}).` },
          { status: 409 }
        );
      }

      const tray = await prisma.brownieTray.update({
        where: { id },
        data: {
          totalPieces: parsedPieces,
          status: 'CUT_INTO_PIECES',
          cutBy: cutBy || 'Kitchen Staff',
          cutAt: new Date()
        }
      });

      return NextResponse.json({
        success: true,
        message: `Tray cut into ${tray.totalPieces} pieces ready for counter sale`,
        tray
      });
    }

    // 3. SELL PIECE (atomic under advisory lock + optimistic guard)
    if (action === 'SELL_PIECE') {
      const { branchId: rawBrId, trayId, quantity = 1 } = body;
      const scoped = resolveScopedBranch(rawBrId, role, session);
      if (scoped.error) return scoped.error;
      const branchId = scoped.branchId;

      const qtyToSell = Number(quantity);
      if (!Number.isFinite(qtyToSell) || !Number.isInteger(qtyToSell) || qtyToSell <= 0) {
        return NextResponse.json({ success: false, error: 'quantity must be a positive integer' }, { status: 400 });
      }

      const txResult = await prisma.$transaction(async (tx) => {
        let targetBranchId = branchId;
        if (trayId) {
          const pre = await tx.brownieTray.findUnique({
            where: { id: trayId },
            select: { id: true, branchId: true }
          });
          if (!pre) {
            return { status: 404 as const, error: 'Brownie tray not found' };
          }
          if ((role === 'SALESPERSON' || role === 'MANAGER') && branchId && pre.branchId !== branchId) {
            return { status: 403 as const, error: 'Forbidden: Tray belongs to a different branch.' };
          }
          targetBranchId = pre.branchId;
        }

        if (!targetBranchId || targetBranchId === 'ALL') {
          return { status: 400 as const, error: 'branchId or trayId is required' };
        }

        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`brownie:${targetBranchId}`}))`;

        let tray;
        const now = new Date();
        if (trayId) {
          tray = await tx.brownieTray.findUnique({ where: { id: trayId } });
          if (tray && tray.status !== 'CUT_INTO_PIECES') {
            return {
              status: 409 as const,
              error: `Conflict: Tray must be CUT_INTO_PIECES before selling pieces (current status: ${tray.status}).`
            };
          }
        } else {
          const candidateTrays = await tx.brownieTray.findMany({
            where: {
              branchId: targetBranchId,
              status: 'CUT_INTO_PIECES'
            },
            orderBy: { createdAt: 'asc' }
          });
          // Skip expired trays in FIFO lookup so a fresh newer tray can still be sold
          tray = candidateTrays.find(
            (t) => t.soldPieces < t.totalPieces && (!t.bestBeforeDate || new Date(t.bestBeforeDate) >= now)
          );
        }

        if (!tray) {
          return { status: 404 as const, error: 'No active fresh cut brownie tray available at this branch' };
        }

        if ((role === 'SALESPERSON' || role === 'MANAGER') && branchId && tray.branchId !== branchId) {
          return { status: 403 as const, error: 'Forbidden: Tray belongs to a different branch.' };
        }

        if (tray.bestBeforeDate && new Date(tray.bestBeforeDate) < now) {
          return {
            status: 410 as const,
            error: `EXPIRED TRAY: This brownie tray passed its best before date (${new Date(tray.bestBeforeDate).toLocaleDateString()}) and cannot be sold.`
          };
        }

        const remaining = Math.max(0, tray.totalPieces - tray.soldPieces);
        if (qtyToSell > remaining) {
          return {
            status: 400 as const,
            error: `Insufficient brownie pieces: requested ${qtyToSell}, only ${remaining} remaining in tray.`
          };
        }

        const newSold = tray.soldPieces + qtyToSell;
        const isCompleted = newSold >= tray.totalPieces;

        const updateRes = await tx.brownieTray.updateMany({
          where: {
            id: tray.id,
            soldPieces: tray.soldPieces
          },
          data: {
            soldPieces: newSold,
            status: isCompleted ? 'COMPLETED' : 'CUT_INTO_PIECES',
            completedAt: isCompleted ? new Date() : null
          }
        });

        if (updateRes.count === 0) {
          return { status: 409 as const, error: 'Conflict: Brownie tray stock changed concurrently. Please retry.' };
        }

        const updated = await tx.brownieTray.findUnique({ where: { id: tray.id } });
        return { status: 200 as const, tray: updated! };
      });

      if (txResult.status !== 200) {
        return NextResponse.json({ success: false, error: txResult.error }, { status: txResult.status });
      }

      const updated = txResult.tray;
      return NextResponse.json({
        success: true,
        message: `Sold ${qtyToSell} brownie piece(s). Tray remaining: ${Math.max(0, updated.totalPieces - updated.soldPieces)} / ${updated.totalPieces}`,
        tray: updated
      });
    }

    return NextResponse.json({ success: false, error: 'Invalid action' }, { status: 400 });
  } catch (err: any) {
    console.error('POST /api/v1/admin/inventory/brownies error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// PUT: Modify an existing Brownie Tray (requires edit permission)
export async function PUT(req: NextRequest) {
  try {
    const { session, role, customPerms, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Brownie Tray access not permitted.' }, { status: 403 });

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
    const { id, title, flavor, totalPieces, piecePrice, status, bestBeforeDate } = body;

    if (!id) return NextResponse.json({ success: false, error: 'Tray ID required' }, { status: 400 });

    const existing = await prisma.brownieTray.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Brownie tray not found' }, { status: 404 });
    }
    if (role === 'SALESPERSON' || role === 'MANAGER') {
      const userBranchId = (session.user as any)?.branchId;
      if (!userBranchId || existing.branchId !== userBranchId) {
        return NextResponse.json({ success: false, error: 'Forbidden: Cannot modify brownie tray of another branch.' }, { status: 403 });
      }
    }

    const dataToUpdate: any = {};
    if (title !== undefined) dataToUpdate.title = title;
    if (flavor !== undefined) dataToUpdate.flavor = flavor;
    if (totalPieces !== undefined) {
      const tp = Number(totalPieces);
      if (!Number.isFinite(tp) || !Number.isInteger(tp) || tp <= 0) {
        return NextResponse.json({ success: false, error: 'totalPieces must be a positive integer' }, { status: 400 });
      }
      if (tp < existing.soldPieces) {
        return NextResponse.json({ success: false, error: `totalPieces (${tp}) cannot be less than soldPieces (${existing.soldPieces})` }, { status: 400 });
      }
      dataToUpdate.totalPieces = tp;
    }
    if (piecePrice !== undefined) {
      const pp = Number(piecePrice);
      if (!Number.isFinite(pp) || pp < 0) {
        return NextResponse.json({ success: false, error: 'piecePrice cannot be negative' }, { status: 400 });
      }
      dataToUpdate.piecePrice = pp;
    }
    if (status !== undefined) dataToUpdate.status = status;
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

    const updated = await prisma.brownieTray.update({
      where: { id },
      data: dataToUpdate
    });

    return NextResponse.json({ success: true, message: 'Brownie tray updated successfully', tray: updated });
  } catch (err: any) {
    console.error('PUT /api/v1/admin/inventory/brownies error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

// DELETE: Delete a brownie tray (requires edit/delete permission)
export async function DELETE(req: NextRequest) {
  try {
    const { session, role, customPerms, allowed } = await getSessionAndPerms();
    if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!allowed) return NextResponse.json({ success: false, error: 'Forbidden: Brownie Tray access not permitted.' }, { status: 403 });

    const canDelete = role === 'ADMIN' || customPerms['inv_edit_delete'] === true;
    if (!canDelete) {
      return NextResponse.json({ success: false, error: 'Forbidden: Delete permission (inv_edit_delete) required.' }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) return NextResponse.json({ success: false, error: 'Tray ID required' }, { status: 400 });

    const existing = await prisma.brownieTray.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Brownie tray not found' }, { status: 404 });
    }
    if (role === 'SALESPERSON' || role === 'MANAGER') {
      const userBranchId = (session.user as any)?.branchId;
      if (!userBranchId || existing.branchId !== userBranchId) {
        return NextResponse.json({ success: false, error: 'Forbidden: Cannot delete brownie tray of another branch.' }, { status: 403 });
      }
    }

    await prisma.brownieTray.delete({ where: { id } });

    return NextResponse.json({ success: true, message: 'Brownie tray deleted successfully' });
  } catch (err: any) {
    console.error('DELETE /api/v1/admin/inventory/brownies error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
