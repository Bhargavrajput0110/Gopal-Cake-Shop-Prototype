import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { supabaseAdmin } from '@/lib/supabase';
import { auth } from '@/auth';

export async function POST(req: Request) {
  try {
    let authenticatedUserId: string | null = null;
    let authenticatedEmail: string | null = null;

    const session = await auth().catch(() => null);
    if (session?.user?.id) {
      authenticatedUserId = session.user.id;
      authenticatedEmail = session.user.email || null;
    } else {
      const authHeader = req.headers.get('authorization');
      const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
      if (token) {
        const { data: authData } = await supabaseAdmin.auth.getUser(token);
        if (authData?.user) {
          authenticatedUserId = authData.user.id;
          authenticatedEmail = authData.user.email || null;
        }
      }
    }

    if (!authenticatedUserId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { subscription } = await req.json();

    if (!subscription || !subscription.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      return NextResponse.json({ error: 'Invalid subscription object' }, { status: 400 });
    }

    const dbUser = await prisma.user.findFirst({
      where: authenticatedEmail
        ? { OR: [{ id: authenticatedUserId }, { email: authenticatedEmail }] }
        : { id: authenticatedUserId },
      select: { id: true },
    });

    if (!dbUser) {
      return NextResponse.json(
        { success: false, message: 'Push alerts are only enabled for registered staff accounts.' },
        { status: 200 }
      );
    }

    const saved = await prisma.pushSubscription.upsert({
      where: { endpoint: subscription.endpoint },
      create: {
        userId: dbUser.id,
        endpoint: subscription.endpoint,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
      },
      update: {
        userId: dbUser.id,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        updatedAt: new Date(),
      },
    });

    return NextResponse.json(saved, { status: 201 });
  } catch (error: any) {
    console.error('Notifications subscribe POST error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}
