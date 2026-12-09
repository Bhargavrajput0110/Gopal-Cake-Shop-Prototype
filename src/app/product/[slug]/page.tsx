import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import ProductDetailClient from "./ProductDetailClient";

export const revalidate = 0;

function slugify(text: string): string {
  return text.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export default async function ProductPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const decoded = decodeURIComponent(slug).trim();

  // Match by exact ID or SKU first, then fall back to slugified product name
  let dbProduct = await prisma.product.findFirst({
    where: {
      isArchived: false,
      OR: [
        { id: decoded },
        { sku: decoded },
      ],
    },
    include: { category: true },
  });

  if (!dbProduct) {
    const allActive = await prisma.product.findMany({
      where: { isArchived: false },
      include: { category: true },
    });
    const targetSlug = slugify(decoded);
    dbProduct = allActive.find((p) => slugify(p.name) === targetSlug) || null;
  }

  if (!dbProduct) {
    notFound();
  }

  const images = Array.from(
    new Set(
      [dbProduct.largeImage, dbProduct.mediumImage, dbProduct.thumbnail, dbProduct.webpImage]
        .filter((u): u is string => Boolean(u && u.trim()))
    )
  );

  const normalizedProduct = {
    productId: dbProduct.id,
    name: dbProduct.name,
    slug: dbProduct.id,
    price: Number(dbProduct.basePrice || 0),
    categoryId: dbProduct.category?.name || dbProduct.category?.slug || "Signature Cake",
    images,
    status: dbProduct.availableForSale ? "ACTIVE" : "UNAVAILABLE",
    description: dbProduct.description || undefined,
  };

  return <ProductDetailClient product={normalizedProduct} />;
}
