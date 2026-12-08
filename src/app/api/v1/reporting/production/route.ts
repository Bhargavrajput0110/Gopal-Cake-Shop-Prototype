import { NextResponse } from 'next/server'
import { withApiHandler } from '@/lib/withApiHandler'
import { ReportingService } from '@/services/ReportingService'
import { z } from 'zod'

const ReportingQuerySchema = z.object({
  startDate: z.string().datetime(),
  endDate: z.string().datetime(),
  branchId: z.string().optional()
})

export const GET = withApiHandler(async (ctx) => {
  const searchParams = Object.fromEntries(ctx.req.nextUrl.searchParams.entries())
  const query = ReportingQuerySchema.parse(searchParams)

  let targetBranch = query.branchId && query.branchId.toLowerCase() !== 'all' ? query.branchId : null
  if (ctx.appRole !== 'ADMIN') {
    if (!ctx.branchId && !ctx.rawBranchId) {
      return NextResponse.json({ success: false, error: 'Forbidden: No branch assigned' }, { status: 403 })
    }
    targetBranch = ctx.rawBranchId || ctx.branchId
  }

  const parsedStartDate = new Date(query.startDate)
  const parsedEndDate = new Date(query.endDate)
  if (isNaN(parsedStartDate.getTime()) || isNaN(parsedEndDate.getTime())) {
    return NextResponse.json({ success: false, error: 'Invalid startDate or endDate parameter' }, { status: 400 })
  }

  const result = await ReportingService.getProductionMetrics({
    startDate: parsedStartDate,
    endDate: parsedEndDate,
    branchId: targetBranch
  })

  return NextResponse.json({ success: true, data: result })
}, false, 'manage_reports')
