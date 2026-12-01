import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const data = await prisma.product.findFirst({
      where: { id, isArchived: false },
    });

    if (!data) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }
    return NextResponse.json({
      ...data,
      productId: data.id,
      basePrice: Number(data.basePrice),
      status: data.availableForSale ? 'active' : 'inactive',
    });
  } catch (error: any) {
    console.error('Product GET error:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    const role = (session?.user as any)?.role?.toUpperCase();
    if (!session?.user || !['ADMIN', 'MANAGER'].includes(role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const body = await req.json();
    const updateData: any = {};
    if (body.name !== undefined) updateData.name = body.name;
    if (body.description !== undefined) updateData.description = body.description;
    if (body.basePrice !== undefined) updateData.basePrice = Number(body.basePrice);
    if (body.availableForSale !== undefined) updateData.availableForSale = Boolean(body.availableForSale);
    if (body.isArchived !== undefined) updateData.isArchived = Boolean(body.isArchived);
    if (body.thumbnail !== undefined) updateData.thumbnail = body.thumbnail;
    if (body.categoryId !== undefined) updateData.categoryId = body.categoryId;

    const data = await prisma.product.update({
      where: { id },
      data: updateData,
    });
    return NextResponse.json({ ...data, productId: data.id, basePrice: Number(data.basePrice) });
  } catch (error: any) {
    console.error('Product PATCH error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    const role = (session?.user as any)?.role?.toUpperCase();
    if (!session?.user || !['ADMIN', 'MANAGER'].includes(role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const data = await prisma.product.update({
      where: { id },
      data: { isArchived: true, availableForSale: false },
    });
    return NextResponse.json({ success: true, product: data });
  } catch (error: any) {
    console.error('Product DELETE error:', error);
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}
