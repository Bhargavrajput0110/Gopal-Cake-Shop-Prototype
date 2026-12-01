import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { auth } from '@/auth';

export async function POST(req: Request) {
  try {
    let authenticatedUserId: string | null = null;
    const session = await auth().catch(() => null);
    if (session?.user?.id) {
      authenticatedUserId = session.user.id;
    } else {
      const authHeader = req.headers.get('authorization');
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
      if (token) {
        const { data: authData } = await supabaseAdmin.auth.getUser(token);
        if (authData?.user?.id) {
          authenticatedUserId = authData.user.id;
        }
      }
    }

    if (!authenticatedUserId) {
      return NextResponse.json({ error: 'Please sign in to submit a review' }, { status: 401 });
    }

    const { orderId, productId, rating, comment } = await req.json();

    if (!productId || rating === undefined) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const ratingNum = Number(rating);
    if (!Number.isFinite(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      return NextResponse.json({ error: 'Rating must be a number between 1 and 5' }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
      .from('Review')
      .insert({
        orderId,
        productId,
        customerId: authenticatedUserId,
        rating: ratingNum,
        comment: typeof comment === 'string' ? comment.slice(0, 1000) : comment,
        approved: false
      })
      .select()
      .single();

    if (error) throw error;

    return NextResponse.json(data, { status: 201 });
  } catch (error: any) {
    console.error('Reviews POST error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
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

    let query = supabaseAdmin
      .from('Review')
      .select('*, users(name), products(name)');

    if (!moderation) {
      query = query.eq('approved', true);
    }

    if (productId) {
      query = query.eq('productId', productId);
    }

    const { data, error } = await query;

    if (error) throw error;

    const reviews = (data || []).map((r: any) => ({
      ...r,
      reviewerName: r.users?.name || 'Anonymous',
      productName: r.products?.name || 'Unknown Product'
    }));

    return NextResponse.json(reviews, { status: 200 });
  } catch (error: any) {
    console.error('Reviews GET error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
