import { NextResponse } from 'next/server';
import { withApiHandler } from '@/lib/withApiHandler';
import { prisma } from '@/lib/prisma';
import { z } from 'zod';

const ALLOWED_INGREDIENT_STATUSES = [
  'PENDING',
  'IN_PROGRESS',
  'FULFILLED',
  'RESOLVED',
  'DELIVERED',
  'CANCELLED',
] as const;

const safeTextSchema = z
  .string()
  .trim()
  .min(1, 'Field cannot be empty')
  .max(200, 'Field is too long')
  .refine((val) => !/[<>]/.test(val), 'HTML tags or angle brackets are not allowed');

const IngredientRequestSchema = z.object({
  itemCode: safeTextSchema,
  itemName: safeTextSchema,
  qty: z.number().finite().positive('Quantity must be greater than 0').optional(),
  unit: z
    .string()
    .trim()
    .max(50)
    .refine((val) => !/[<>]/.test(val), 'HTML tags or angle brackets are not allowed')
    .optional(),
  note: z
    .string()
    .trim()
    .max(200)
    .refine((val) => !/[<>]/.test(val), 'HTML tags or angle brackets are not allowed')
    .optional(),
});

const IngredientRequestUpdateSchema = z.object({
  requestId: z.string().trim().min(1),
  status: z
    .string()
    .trim()
    .transform((s) => s.toUpperCase())
    .pipe(z.enum(ALLOWED_INGREDIENT_STATUSES)),
});

export const GET = withApiHandler(async ({ req, params, appRole }) => {
  const { id: orderId } = params;

  if (!appRole || !['ADMIN', 'MANAGER', 'CHEF', 'KITCHEN', 'SALESPERSON', 'VENDOR_FLORIST', 'VENDOR_PHOTO', 'VENDOR_ACRYLIC'].includes(appRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const requests = await prisma.ingredientRequest.findMany({
    where: { orderId },
    include: { requestedBy: { select: { name: true } } }
  });

  return NextResponse.json({ success: true, data: requests });
});

export const POST = withApiHandler(async ({ req, params, appRole, user }) => {
  const { id: orderId } = params;

  if (!appRole || !['ADMIN', 'MANAGER', 'CHEF', 'KITCHEN'].includes(appRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return NextResponse.json({ error: 'Order not found' }, { status: 404 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const payload = IngredientRequestSchema.safeParse(body);
  if (!payload.success) return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });

  const itemLabel = payload.data.note
    ? `${payload.data.itemName} — ${payload.data.note}`
    : payload.data.itemName;

  const request = await prisma.ingredientRequest.create({
    data: {
      orderId,
      itemCode: payload.data.itemCode,
      itemName: itemLabel,
      qty: payload.data.qty,
      unit: payload.data.unit,
      requestedById: user.id,
      status: 'PENDING'
    }
  });

  return NextResponse.json({ success: true, data: request });
});

export const PATCH = withApiHandler(async ({ req, params, appRole }) => {
  const { id: orderId } = params;

  if (!appRole || !['ADMIN', 'MANAGER', 'CHEF', 'KITCHEN', 'SALESPERSON', 'VENDOR_FLORIST', 'VENDOR_PHOTO', 'VENDOR_ACRYLIC'].includes(appRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const payload = IngredientRequestUpdateSchema.safeParse(body);
  if (!payload.success) return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });

  const existingReq = await prisma.ingredientRequest.findUnique({ where: { id: payload.data.requestId } });
  if (!existingReq || existingReq.orderId !== orderId) {
    return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  }

  const request = await prisma.ingredientRequest.update({
    where: { id: payload.data.requestId },
    data: { status: payload.data.status }
  });

  return NextResponse.json({ success: true, data: request });
});
