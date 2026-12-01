import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { toBranchId } from '@/lib/branches';
import { auth } from '@/auth';

const STAFF_ROLES = ['ADMIN', 'MANAGER', 'SALESPERSON', 'CHEF', 'KITCHEN', 'DELIVERY'];
const ALLOWED_CHANNELS = new Set(['all', 'kitchen', 'sales', 'delivery']);

export async function GET(request: Request) {
  const session = await auth();
  const userRole = (session?.user as any)?.role?.toUpperCase();
  if (!session?.user || !STAFF_ROLES.includes(userRole)) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const branch = searchParams.get('branch');
  const rawChannel = searchParams.get('channel') || 'all';
  const channel = ALLOWED_CHANNELS.has(rawChannel) ? rawChannel : 'all';

  try {
    let query = supabaseAdmin
      .from('messages')
      .select('*')
      .order('createdAt', { ascending: false })
      .limit(50);

    if (branch) {
      // Support both canonical IDs and display names
      query = query.eq('targetBranch', toBranchId(branch));
    }
    if (channel && channel !== 'all') {
      query = query.or(`targetRole.eq.${channel},targetRole.is.null`);
    }

    const { data, error } = await query;
    if (error) {
      // Table might not exist yet — return empty gracefully
      if (error.code === '42P01' || error.message?.includes('does not exist')) {
        return NextResponse.json({ success: true, messages: [] });
      }
      throw error;
    }

    return NextResponse.json({ success: true, messages: (data || []).reverse() });
  } catch (error: any) {
    console.error('Messages GET error:', error);
    // Return empty list rather than crashing the page
    return NextResponse.json({ success: true, messages: [] });
  }
}

export async function POST(request: Request) {
  try {
    const session = await auth();
    const userRole = (session?.user as any)?.role?.toUpperCase();
    if (!session?.user || !STAFF_ROLES.includes(userRole)) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { branch, text, channel } = body;

    if (!text || typeof text !== 'string' || !text.trim()) {
      return NextResponse.json({ success: false, error: 'Message text is required' }, { status: 400 });
    }

    // Bind sender identity to the authenticated session instead of trusting client fields
    const senderId = (session.user as any).id;
    const senderName = session.user.name || 'Staff';
    const roleMap: Record<string, string> = {
      ADMIN: 'admin',
      MANAGER: 'manager',
      SALESPERSON: 'sales',
      CHEF: 'chef',
      KITCHEN: 'chef',
      DELIVERY: 'driver',
    };
    const senderRole = roleMap[userRole] || 'sales';
    const safeChannel = ALLOWED_CHANNELS.has(channel) ? channel : 'all';

    // Always store using canonical branch ID
    const canonicalBranch = branch ? toBranchId(branch) : 'khanderao';

    const payload = {
      senderId,
      senderName,
      senderRole,
      content: text.trim().slice(0, 2000),  // DB column is `content`
      targetBranch: canonicalBranch,
      targetRole: (safeChannel && safeChannel !== 'all') ? safeChannel : null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const { data, error } = await supabaseAdmin
      .from('messages')
      .insert(payload)
      .select()
      .single();

    if (error) {
      // Table might not exist yet — handle gracefully
      if (error.code === '42P01' || error.message?.includes('does not exist')) {
        return NextResponse.json({ success: true, message: { ...payload, id: 'temp-' + Date.now() } }, { status: 201 });
      }
      throw error;
    }
    return NextResponse.json({ success: true, message: data }, { status: 201 });
  } catch (error: any) {
    console.error('Messages POST error:', error);
    return NextResponse.json({ success: false, error: error.message }, { status: 400 });
  }
}
