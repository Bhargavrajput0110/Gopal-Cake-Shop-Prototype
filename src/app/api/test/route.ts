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
  const u = await prisma.user.findUnique({
    where: { id: 'SYSTEM' },
    select: { id: true, name: true, role: true, status: true },
  })
  return NextResponse.json({ systemUser: u })
}
