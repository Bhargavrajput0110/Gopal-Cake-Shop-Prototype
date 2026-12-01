import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';

export function invalidateProductsCache() {
  (globalThis as typeof globalThis & { productsCache?: unknown }).productsCache = null;
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const category = searchParams.get('category');
    const all = searchParams.get('all') === 'true';

    let includeInactive = false;
    if (all) {
      const session = await auth().catch(() => null);
      const role = (session?.user as any)?.role?.toUpperCase();
      includeInactive = Boolean(session?.user && ['ADMIN', 'MANAGER'].includes(role));
    }

    const where: any = includeInactive
      ? {}
      : { availableForSale: true, isArchived: false };
    if (category) {
      where.categoryId = category;
    }

    const products = await prisma.product.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: { category: { select: { name: true, slug: true } } },
    });

    const mapped = products.map((p) => ({
      ...p,
      productId: p.id,
      basePrice: Number(p.basePrice),
      status: p.availableForSale && !p.isArchived ? 'active' : 'inactive',
    }));

    return NextResponse.json(mapped);
  } catch (error: any) {
    console.error('Products GET error:', error);
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await auth();
    const role = (session?.user as any)?.role?.toUpperCase();
    if (!session?.user || !['ADMIN', 'MANAGER'].includes(role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const body = await req.json();
    const data = await prisma.product.create({
      data: {
        name: String(body.name || '').trim(),
        description: body.description || null,
        basePrice: Number(body.basePrice || body.price || 0),
        availableForSale: body.availableForSale ?? (body.status ? body.status === 'active' : true),
        thumbnail: body.thumbnail || null,
        categoryId: body.categoryId || null,
      },
    });

    invalidateProductsCache();

    return NextResponse.json({ ...data, productId: data.id, basePrice: Number(data.basePrice) }, { status: 201 });
  } catch (error: any) {
    console.error('Products POST error:', error);
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

