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

  const users = await prisma.user.findMany({
    select: { id: true, name: true, branchId: true, role: true }
  })
  const notifs = await prisma.inAppNotification.findMany({
    take: 100,
    orderBy: { createdAt: 'desc' }
  })

  return NextResponse.json({ users, notifs, totalNotifs: notifs.length })
}
