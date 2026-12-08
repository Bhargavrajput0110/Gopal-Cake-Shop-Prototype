import { NextRequest, NextResponse } from 'next/server'
import { withApiHandler } from '@/lib/withApiHandler'
import { prisma as db } from '@/lib/prisma'
import { getBranchFilterValues } from '@/lib/branches'

export const GET = withApiHandler(async (ctx) => {
  const { searchParams } = new URL(ctx.req.url)
  
  const rawBranchParam = searchParams.get('branchId')
  let branchId: string | null = null
  if (ctx.appRole !== 'ADMIN') {
    if (!ctx.branchId && !ctx.rawBranchId) {
      return NextResponse.json({ success: false, error: 'Forbidden: No branch assigned' }, { status: 403 })
    }
    branchId = ctx.rawBranchId || ctx.branchId
  } else {
    branchId = rawBranchParam && rawBranchParam.toLowerCase() !== 'all' ? rawBranchParam : null
  }

  const startDate = searchParams.get('startDate')
  const endDate = searchParams.get('endDate')
  const type = searchParams.get('type') // PAYMENT, REFUND, ADJUSTMENT, WAIVER, WRITE_OFF
  
  const where: any = {}
  
  if (branchId) {
    where.branchId = { in: getBranchFilterValues(branchId) }
  }
  
  if (type) {
    where.type = type
  }
  
  if (startDate || endDate) {
    where.createdAt = {}
    if (startDate) {
      const parsedStart = new Date(startDate)
      if (isNaN(parsedStart.getTime())) {
        return NextResponse.json({ success: false, error: 'Invalid startDate parameter' }, { status: 400 })
      }
      where.createdAt.gte = parsedStart
    }
    if (endDate) {
      const parsedEnd = new Date(endDate)
      if (isNaN(parsedEnd.getTime())) {
        return NextResponse.json({ success: false, error: 'Invalid endDate parameter' }, { status: 400 })
      }
      where.createdAt.lte = parsedEnd
    }
  }

  const ledgerEntries = await db.ledgerEntry.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      actor: {
        select: { id: true, name: true, email: true, role: true }
      },
      order: {
        select: { orderNumber: true, status: true, customer: { select: { name: true } } }
      }
    }
  })

  // Calculate aggregates
  const totalIn = ledgerEntries
    .filter(le => le.type === 'PAYMENT' && le.status === 'SUCCESS')
    .reduce((sum, le) => sum + Number(le.amount), 0)
    
  const totalOut = ledgerEntries
    .filter(le => le.type === 'REFUND' && le.status === 'SUCCESS')
    .reduce((sum, le) => sum + Number(le.amount), 0)

  return NextResponse.json({
    success: true,
    data: ledgerEntries,
    summary: {
      totalIn,
      totalOut,
      net: totalIn - totalOut
    }
  })
}, false, 'manage_reports') // Requires manage_reports permission
