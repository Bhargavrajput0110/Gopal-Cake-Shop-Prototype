import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { supabaseAdmin } from '@/lib/supabase';
import { auth } from '@/auth';

export async function POST(req: Request) {
  try {
    let authenticatedUser: { id: string; email?: string | null; phone?: string | null; role?: string | null } | null = null;
    const session = await auth().catch(() => null);
    if (session?.user?.id) {
      authenticatedUser = {
        id: session.user.id,
        email: session.user.email || null,
        phone: (session.user as any).phone || null,
        role: (session.user as any).role || null,
      };
    } else {
      const authHeader = req.headers.get('authorization');
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
      if (token) {
        const { data: authData } = await supabaseAdmin.auth.getUser(token);
        if (authData?.user?.id) {
          authenticatedUser = {
            id: authData.user.id,
            email: authData.user.email || null,
            phone: authData.user.phone || authData.user.user_metadata?.phone || null,
            role: null,
          };
        }
      }
    }

    if (!authenticatedUser) {
      return NextResponse.json({ error: 'Please sign in to submit a review' }, { status: 401 });
    }

    const { orderId, rating, comment } = await req.json();

    if (!orderId || rating === undefined) {
      return NextResponse.json({ error: 'Missing required fields (orderId and rating)' }, { status: 400 });
    }

    const ratingNum = Math.round(Number(rating));
    if (!Number.isFinite(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      return NextResponse.json({ error: 'Rating must be a number between 1 and 5' }, { status: 400 });
    }

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { customer: true },
    });

    if (!order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    const roleUpper = authenticatedUser.role?.toUpperCase();
    const isStaff = Boolean(roleUpper && ['ADMIN', 'MANAGER', 'SALESPERSON'].includes(roleUpper));
    if (!isStaff) {
      const callerPhone = (authenticatedUser.phone || '').replace(/\D/g, '').slice(-10);
      const orderPhone = (order.customer?.phone || '').replace(/\D/g, '').slice(-10);
      const emailMatches = Boolean(authenticatedUser.email && order.customer?.email && authenticatedUser.email === order.customer.email);
      const phoneMatches = Boolean(callerPhone && orderPhone && callerPhone === orderPhone);
      if (!emailMatches && !phoneMatches && order.customerId !== authenticatedUser.id) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      }
    }

    const cleanFeedback = typeof comment === 'string' ? comment.trim().slice(0, 1000) : null;
    const data = await prisma.review.upsert({
      where: { orderId },
      create: {
        orderId,
        customerId: order.customerId,
        rating: ratingNum,
        feedback: cleanFeedback,
        status: 'PENDING',
      },
      update: {
        rating: ratingNum,
        feedback: cleanFeedback,
        status: 'PENDING',
      },
    });

    return NextResponse.json(data, { status: 201 });
  } catch (error: any) {
    console.error('Reviews POST error:', error);
    return NextResponse.json({ error: error.message || 'Failed to save review' }, { status: 400 });
  }
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const productId = searchParams.get('productId');
    const moderation = searchParams.get('moderation') === 'true';

    if (moderation) {
      const session = await auth();
      const role = (session?.user as any)?.role?.toUpperCase();
      if (!session?.user || !['ADMIN', 'MANAGER'].includes(role)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
    }

    const where: any = moderation ? {} : { status: 'APPROVED' };
    if (productId) {
      where.order = { items: { some: { productId } } };
    }

    const data = await prisma.review.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        customer: { select: { name: true } },
        order: {
          select: {
            items: { select: { productName: true }, take: 2 },
          },
        },
      },
    });

    const reviews = data.map((r) => {
      const items = r.order?.items || [];
      const productName = items.length > 0
        ? items[0].productName + (items.length > 1 ? ' + more' : '')
        : 'Unknown Product';
      return {
        id: r.id,
        orderId: r.orderId,
        rating: r.rating,
        comment: r.feedback || undefined,
        status: r.status,
        reviewerName: r.customer?.name || 'Anonymous',
        productName,
        createdAt: r.createdAt,
      };
    });

    return NextResponse.json(reviews, { status: 200 });
  } catch (error: any) {
    console.error('Reviews GET error:', error);
    return NextResponse.json({ error: error.message || 'Failed to load reviews' }, { status: 500 });
  }
}
