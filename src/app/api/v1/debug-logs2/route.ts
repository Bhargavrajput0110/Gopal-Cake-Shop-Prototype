export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { auth } from '@/auth'

export async function GET() {
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'Not Found' }, { status: 404 })
  }
  const session = await auth()
  const role = (session?.user as any)?.role?.toUpperCase()
  if (!session?.user || role !== 'ADMIN') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const o = await prisma.order.findUnique({
      where: { id: 'cmtmj659f002a4gu3m0oaoks6' },
      select: { deliveryType: true }
    })
    return NextResponse.json({ order: o })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
