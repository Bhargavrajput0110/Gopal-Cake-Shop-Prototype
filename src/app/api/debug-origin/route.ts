import { NextResponse, type NextRequest } from 'next/server';
import { auth } from '@/auth';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'Not Found' }, { status: 404 });
  }
  const session = await auth();
  const role = (session?.user as any)?.role?.toUpperCase();
  if (!session?.user || role !== 'ADMIN') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json({
    origin: req.nextUrl.origin,
    host: req.headers.get('host'),
    NODE_ENV: process.env.NODE_ENV,
  });
}
