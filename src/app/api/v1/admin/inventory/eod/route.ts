import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { executeEodClosing } from '@/lib/inventory/eod-audit';

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }

    const role = (session.user as any)?.role?.toUpperCase();
    const rawPerms = (session.user as any)?.customPermissions;
    let customPerms: Record<string, boolean> = {};
    if (rawPerms) {
      try {
        customPerms = typeof rawPerms === 'string' ? JSON.parse(rawPerms) : rawPerms;
      } catch (e) {}
    }

    const canRunEOD = role === 'ADMIN' || 
      role === 'MANAGER' || 
      customPerms['inventory_management'] === true || 
      customPerms['inv_eod_closing'] === true;
    if (!canRunEOD) {
      return NextResponse.json({ 
        success: false, 
        error: "Forbidden: You do not have permission to run the End-of-Day store closing wizard." 
      }, { status: 403 });
    }
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ success: false, error: "Invalid JSON request body" }, { status: 400 });
    }
    let { 
      branchId, 
      dispositions = [], 
      cashReconciliation, 
      closingNotes,
      date
    } = body;

    if (date !== undefined && date !== null && date !== '') {
      const parsedDate = new Date(date);
      if (Number.isNaN(parsedDate.getTime())) {
        return NextResponse.json({ success: false, error: "Invalid date format" }, { status: 400 });
      }
    }

    if (dispositions !== undefined && !Array.isArray(dispositions)) {
      return NextResponse.json({ success: false, error: "dispositions must be an array" }, { status: 400 });
    }

    if (cashReconciliation !== undefined && cashReconciliation !== null) {
      if (typeof cashReconciliation !== 'object') {
        return NextResponse.json({ success: false, error: "cashReconciliation must be an object" }, { status: 400 });
      }
      if (
        cashReconciliation.physicalCash !== undefined &&
        (!Number.isFinite(Number(cashReconciliation.physicalCash)) || Number(cashReconciliation.physicalCash) < 0)
      ) {
        return NextResponse.json({ success: false, error: "physicalCash must be a non-negative number" }, { status: 400 });
      }
      if (
        cashReconciliation.systemCash !== undefined &&
        (!Number.isFinite(Number(cashReconciliation.systemCash)) || Number(cashReconciliation.systemCash) < 0)
      ) {
        return NextResponse.json({ success: false, error: "systemCash must be a non-negative number" }, { status: 400 });
      }
    }

    // Branch Isolation: lock SALESPERSON to their assigned branch; ADMIN & Inventory Manager (MANAGER) can close any branch
    if (role === 'SALESPERSON') {
      const userBranchId = (session.user as any)?.branchId;
      if (!userBranchId) {
        return NextResponse.json({ success: false, error: "Forbidden: No branch is assigned to your account." }, { status: 403 });
      }
      if (branchId && branchId !== 'ALL' && branchId !== userBranchId) {
        return NextResponse.json({ success: false, error: "Forbidden: Cannot run End-of-Day closing for another branch." }, { status: 403 });
      }
      branchId = userBranchId;
    }

    if (!branchId || branchId === 'ALL') {
      return NextResponse.json({ success: false, error: "A valid branchId is required" }, { status: 400 });
    }

    const userId = session?.user?.id || undefined;

    // Delegate execution to domain lifecycle function
    const result = await executeEodClosing({
      branchId,
      dispositions,
      cashReconciliation,
      closingNotes,
      actorId: userId,
      date
    }, prisma);

    return NextResponse.json({
      success: true,
      message: "End-of-Day closing and register reconciliation completed successfully.",
      summary: result
    });
  } catch (error: any) {
    console.error("POST /api/v1/admin/inventory/eod error:", error);
    const status =
      error?.status === 409 ? 409 :
      error?.status === 400 ? 400 :
      error?.code === 'P2002' ? 409 :
      error?.code === 'P2003' ? 400 :
      500;
    const message = error?.code === 'P2003' ? 'Invalid branchId provided' : error.message;
    return NextResponse.json({ success: false, error: message }, { status });
  }
}
