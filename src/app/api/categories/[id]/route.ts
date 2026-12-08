import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { CatalogService, hasUnsafeHtmlTags, isSafeCategoryImageUrl } from '@/services/CatalogService';

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const category = await prisma.category.findFirst({
      where: {
        OR: [{ id }, { slug: id }],
      },
    });

    if (!category) {
      return NextResponse.json({ error: 'Category not found' }, { status: 404 });
    }

    return NextResponse.json({
      ...category,
      categoryId: category.slug,
      status: category.isActive ? 'active' : 'archived',
    });
  } catch (error: any) {
    console.error('Category GET error:', error);
    return NextResponse.json({ error: error?.message || 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    const role = (session?.user as any)?.role?.toUpperCase();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!['ADMIN', 'MANAGER'].includes(role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { id } = await params;
    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    if (body?.name !== undefined && (typeof body.name !== 'string' || !body.name.trim() || hasUnsafeHtmlTags(body.name))) {
      return NextResponse.json({ error: 'Invalid category name' }, { status: 400 });
    }
    if (body?.imageUrl !== undefined && !isSafeCategoryImageUrl(body.imageUrl)) {
      return NextResponse.json({ error: 'Invalid or unsafe image URL' }, { status: 400 });
    }

    const updatePayload: any = {};
    if (body?.name !== undefined) updatePayload.name = body.name.trim();
    if (body?.slug !== undefined) updatePayload.slug = String(body.slug).trim();
    if (body?.description !== undefined) updatePayload.description = body.description;
    if (body?.imageUrl !== undefined) updatePayload.imageUrl = body.imageUrl ? String(body.imageUrl).trim() : null;
    if (body?.displayOrder !== undefined && Number.isFinite(Number(body.displayOrder))) {
      updatePayload.displayOrder = Number(body.displayOrder);
    }
    if (body?.status !== undefined) {
      updatePayload.isActive = body.status !== 'archived' && body.status !== 'inactive';
    } else if (body?.isActive !== undefined) {
      updatePayload.isActive = Boolean(body.isActive);
    }
    if (body?.currentUpdatedAt) {
      updatePayload.currentUpdatedAt = new Date(body.currentUpdatedAt);
    }

    const updated = await CatalogService.updateCategory(id, updatePayload);

    return NextResponse.json({
      ...updated,
      categoryId: updated.slug,
      status: updated.isActive ? 'active' : 'archived',
    });
  } catch (error: any) {
    console.error('Category PATCH error:', error);
    if (error?.code === 'NOT_FOUND' || error?.status === 404) {
      return NextResponse.json({ error: 'Category not found' }, { status: 404 });
    }
    if (error?.code === 'CONCURRENCY_CONFLICT') {
      return NextResponse.json({ error: 'Category was modified concurrently', code: 'CONCURRENCY_CONFLICT' }, { status: 409 });
    }
    const status = error?.code === 'P2002' ? 409 : (typeof error?.status === 'number' ? error.status : 400);
    return NextResponse.json({ error: error?.message || 'Failed to update category' }, { status });
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    const role = (session?.user as any)?.role?.toUpperCase();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!['ADMIN', 'MANAGER'].includes(role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { id } = await params;
    await CatalogService.deleteCategory(id);

    return NextResponse.json({ message: 'Category deleted successfully' });
  } catch (error: any) {
    console.error('Category DELETE error:', error);
    if (error?.code === 'NOT_FOUND' || error?.status === 404) {
      return NextResponse.json({ error: 'Category not found' }, { status: 404 });
    }
    if (error?.code === 'CATEGORY_HAS_PRODUCTS') {
      return NextResponse.json(
        { error: 'Cannot delete category with linked products', code: 'CATEGORY_HAS_PRODUCTS' },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: error?.message || 'Failed to delete category' }, { status: 500 });
  }
}
