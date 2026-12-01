import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';

export async function PATCH(req: Request) {
  try {
    const session = await auth();
    const role = (session?.user as any)?.role?.toUpperCase();
    if (!session?.user || !['ADMIN', 'MANAGER'].includes(role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { reviewId, approved } = await req.json();

    if (!reviewId || approved === undefined) {
      return NextResponse.json({ error: 'reviewId and approved status are required' }, { status: 400 });
    }

    const data = await prisma.review.update({
      where: { id: reviewId },
      data: { status: Boolean(approved) ? 'APPROVED' : 'HIDDEN' },
    });

    return NextResponse.json(data, { status: 200 });
  } catch (error: any) {
    console.error('Reviews moderate PATCH error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}
