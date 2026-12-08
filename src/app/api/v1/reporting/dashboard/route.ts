import { NextResponse } from 'next/server';
import { withApiHandler } from '@/lib/withApiHandler';
import { DashboardKPIService } from '@/services/ReportingService';
import { z } from 'zod';

const DashboardQuerySchema = z.object({
  date: z.string().datetime().optional(),
  branchId: z.string().optional(),
});

export const GET = withApiHandler(async (ctx) => {
  const searchParams = Object.fromEntries(ctx.req.nextUrl.searchParams.entries());
  const query = DashboardQuerySchema.parse(searchParams);

  // RBAC: Non-admins are always strictly scoped to their own assigned branch
  if (ctx.appRole !== 'ADMIN' && !ctx.branchId && !ctx.rawBranchId) {
    return NextResponse.json({ success: false, error: 'Forbidden: No branch assigned' }, { status: 403 });
  }

  const branchId =
    ctx.appRole === 'ADMIN'
      ? (query.branchId && query.branchId.toLowerCase() !== 'all' ? query.branchId : null)
      : (ctx.rawBranchId || ctx.branchId);

  let parsedDate: Date | undefined;
  if (query.date) {
    parsedDate = new Date(query.date);
    if (isNaN(parsedDate.getTime())) {
      return NextResponse.json({ success: false, error: 'Invalid date parameter' }, { status: 400 });
    }
  }

  const kpis = await DashboardKPIService.getKPIs({
    branchId,
    date: parsedDate,
  });

  return NextResponse.json(
    { success: true, data: kpis },
    { headers: { 'Cache-Control': 's-maxage=60, stale-while-revalidate=30' } }
  );
}, false, 'manage_reports');
