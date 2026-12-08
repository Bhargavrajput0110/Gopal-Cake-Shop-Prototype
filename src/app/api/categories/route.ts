import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { CatalogService, hasUnsafeHtmlTags, isSafeCategoryImageUrl } from '@/services/CatalogService';

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error && typeof (error as any).message === 'string') {
    return (error as any).message;
  }
  return 'Unexpected server error';
}

export async function GET() {
  try {
    const globalRef = globalThis as typeof globalThis & {
      categoriesCache?: unknown;
    };
    if (!globalRef.categoriesCache) {
      const categories = await CatalogService.listCategories();
      globalRef.categoriesCache = categories.map((c) => ({
        ...c,
        categoryId: c.slug,
        status: c.isActive ? 'active' : 'archived',
      }));
    }
    return NextResponse.json(globalRef.categoriesCache);
  } catch (error: unknown) {
    console.error('Categories GET error:', error);
    return NextResponse.json({ error: getErrorMessage(error) }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const session = await auth();
    const role = (session?.user as any)?.role?.toUpperCase();
    if (!session?.user || !['ADMIN', 'MANAGER'].includes(role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name || hasUnsafeHtmlTags(name)) {
      return NextResponse.json({ error: 'Invalid category name' }, { status: 400 });
    }

    const imageUrl = body?.imageUrl !== undefined && body?.imageUrl !== null ? String(body.imageUrl).trim() : null;
    if (!isSafeCategoryImageUrl(imageUrl)) {
      return NextResponse.json({ error: 'Invalid or unsafe image URL' }, { status: 400 });
    }

    const slug =
      (typeof body?.slug === 'string' && body.slug.trim()) ||
      (typeof body?.categoryId === 'string' && body.categoryId.trim()) ||
      name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    const category = await CatalogService.createCategory({
      name,
      slug,
      description: typeof body?.description === 'string' ? body.description : undefined,
      imageUrl: imageUrl || null,
      displayOrder: typeof body?.displayOrder === 'number' && Number.isFinite(body.displayOrder) ? body.displayOrder : 0,
      isActive: body?.status !== 'archived' && body?.status !== 'inactive' && body?.isActive !== false,
    });

    // Invalidate categories cache
    (globalThis as typeof globalThis & { categoriesCache?: unknown }).categoriesCache = null;

    return NextResponse.json(
      {
        ...category,
        categoryId: category.slug,
        status: category.isActive ? 'active' : 'archived',
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error('Categories POST error:', error);
    const status = error?.code === 'P2002' ? 409 : (typeof error?.status === 'number' ? error.status : 400);
    return NextResponse.json({ error: getErrorMessage(error) }, { status });
  }
}
