import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withApiHandler, HandlerContext } from '@/lib/withApiHandler'
import { StorefrontEngine, CheckoutContext, CheckoutPayload } from '@/lib/orders/StorefrontEngine'
import { CustomerSearchService } from '@/lib/customers/CustomerSearchService'
import { OrderNotificationService } from '@/services/notifications/OrderNotificationService'
import { OrderSource, PaymentMethod, PaymentType, DeliveryType, Prisma } from '@prisma/client'

const VALID_WEBSITE_WEIGHTS = new Set([
  0, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10
])

const CheckoutSchema = z.object({
  idempotencyKey: z.string().min(1, 'Idempotency key is required'),
  customer: z.object({
    name: z.string().trim().min(1, 'Name is required'),
    phone: z.string().trim().min(10, 'Valid phone number is required'),
    email: z.string().trim().email().optional().or(z.literal('')),
  }),
  address: z.object({
    house: z.string(),
    street: z.string(),
    area: z.string(),
    city: z.string(),
    pin: z.string(),
    landmark: z.string().optional(),
  }),
  items: z.array(z.object({
    productId: z.string(),
    quantity: z.number().int().min(1).max(100),
    weight: z.number().default(1).refine((w) => VALID_WEBSITE_WEIGHTS.has(w), {
      message: 'Weight must be a valid bakery tier (0.25 kg to 10 kg)'
    }),
    flavor: z.string().optional(),
    messageOnCake: z.string().optional(),
    notes: z.string().optional(),
    shape: z.string().optional(),
    isCustomizable: z.boolean().optional(),
    isPhotoCake: z.boolean().optional(),
    printImage: z.string().optional(),
    referenceImages: z.array(z.string()).optional(),
    isCustom: z.boolean().optional(),
    price: z.number().optional(),
  })).min(1, 'Cart is empty'),
  paymentMethod: z.nativeEnum(PaymentMethod).optional(),
  paymentType: z.nativeEnum(PaymentType).optional(),
  deliveryType: z.nativeEnum(DeliveryType),
  branchId: z.string(),
  deliveryDate: z.string(),
  couponCode: z.string().optional(),
  isFarDistance: z.boolean().optional(),
  deliveryDistanceKm: z.number().min(0).max(100).optional(),
  deliveryLatitude: z.number().min(-90).max(90).optional(),
  deliveryLongitude: z.number().min(-180).max(180).optional(),
  type: z.enum(['ORDER', 'QUOTE']).optional().default('ORDER'),
})

const handler = async (ctx: HandlerContext) => {
  let body: any
  try {
    body = await ctx.req.json()
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 })
  }
  const data = CheckoutSchema.parse(body)

  if (Number.isNaN(new Date(data.deliveryDate).getTime())) {
    return NextResponse.json({ success: false, error: 'Invalid deliveryDate format' }, { status: 400 })
  }

  // MANDATORY: Website orders (non-quotes) MUST be paid via Razorpay.
  // Reject if someone tries to bypass payment by sending no paymentMethod.
  if (data.type !== 'QUOTE' && data.paymentMethod !== PaymentMethod.RAZORPAY) {
    return NextResponse.json(
      { success: false, error: 'Online orders require advance payment via Razorpay. Please complete payment to place your order.' },
      { status: 400 }
    )
  }

  // 1. Resolve Customer via CustomerSearchService
  const customer = await CustomerSearchService.resolveCustomer({
    phone: data.customer.phone,
    name: data.customer.name,
    email: data.customer.email
  })

  const formattedAddress =
    data.deliveryType === DeliveryType.PICKUP
      ? undefined
      : `${data.address.house}, ${data.address.street}, ${data.address.area}, ${data.address.city}, ${data.address.pin} ${data.address.landmark ? `(Near ${data.address.landmark})` : ''}`.trim()

  // 2. Build Payload
  const payload: CheckoutPayload = {
    customerId: customer.id,
    branchId: data.branchId,
    items: data.items.map(item => ({
      productId: item.productId,
      quantity: item.quantity,
      weight: item.weight,
      flavor: item.flavor,
      messageOnCake: item.messageOnCake,
      notes: item.notes,
      shape: item.shape,
      referenceImages: item.referenceImages,
      printImage: item.printImage,
      // SECURITY: Public website orders must never override catalog prices
      overridePrice: data.type === 'QUOTE' ? 0 : undefined,
    })),
    deliveryType: data.deliveryType,
    targetDate: data.deliveryDate,
    deliveryAddress: formattedAddress,
    couponCode: data.couponCode,
    paymentMethod: data.paymentMethod || PaymentMethod.RAZORPAY,
    paymentType: data.paymentType || PaymentType.FULL,
    idempotencyKey: data.idempotencyKey,
    isFarDistance: data.isFarDistance,
    deliveryDistanceKm: data.deliveryDistanceKm,
    deliveryLatitude: data.deliveryLatitude,
    deliveryLongitude: data.deliveryLongitude,
    type: data.type
  }

  // 3. Create context and run Engine
  const context: CheckoutContext = {
    source: OrderSource.WEBSITE,
    canOverridePrice: false, // SECURITY: Strictly reject client-supplied price overrides for public storefront
    canOverrideDelivery: false,
    canAssignPriority: false
  }

  // 4. Process Checkout
  let order
  try {
    order = await StorefrontEngine.processCheckout(context, payload)
  } catch (err: any) {
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === 'P2002') {
        return NextResponse.json({ success: false, error: 'Duplicate order or resource conflict. Please retry.' }, { status: 409 })
      }
      throw err
    }

    const msg = typeof err?.message === 'string' ? err.message : 'Checkout failed'

    if (/^forbidden/i.test(msg)) {
      return NextResponse.json({ success: false, error: msg }, { status: 403 })
    }

    if (
      /double scan|already sold|duplicate barcode|concurrency_error|insufficient .*stock|insufficient brownie|insufficient hot bakes|cannot sell (expired|damaged)/i.test(
        msg
      )
    ) {
      return NextResponse.json({ success: false, error: msg }, { status: 409 })
    }

    if (
      /cannot be ordered directly online|invalid cake weight|not available|invalid price|invalid quantity|exceeds 20km|coupon|promo codes|not accepting orders|at least one item|branch is invalid|minimum order value|maximum usage limit|expired|inactive|not active yet|not valid for the selected branch|is not configured/i.test(
        msg
      )
    ) {
      return NextResponse.json({ success: false, error: msg }, { status: 400 })
    }

    throw err
  }

  if (data.type === 'QUOTE') {
    await OrderNotificationService.notify({
      action: 'quote-requested',
      orderId: order.id,
      orderNumber: order.orderNumber,
      branchId: order.branchId,
    })
  }

  return NextResponse.json({
    success: true,
    trackingId: order.trackingId,
    orderId: order.id,
    orderNumber: order.orderNumber,
    subtotal: Number(order.subtotal),
    deliveryCharge: Number(order.deliveryCharge),
    discount: Number(order.discount),
    totalAmount: Number(order.totalAmount),
  })
}

export const POST = withApiHandler(handler, true)
