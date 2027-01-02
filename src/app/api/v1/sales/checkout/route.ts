import { NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { StorefrontEngine, CheckoutContext, CheckoutPayload } from '@/lib/orders/StorefrontEngine'
import { CustomerSearchService } from '@/lib/customers/CustomerSearchService'
import { OrderSource, PaymentMethod, PaymentType, DeliveryType, Prisma } from '@prisma/client'
import { isUniversalSalesUser } from '@/lib/staffUtils'

const SalesCheckoutSchema = z.object({
  idempotencyKey: z.string().min(1, 'Idempotency key is required'),
  customer: z.object({
    phone: z.string().min(10, 'Valid phone number is required'),
    name: z.string().optional(),
    email: z.string().email().optional().or(z.literal('')),
  }),
  items: z.array(z.object({
    productId: z.string(),
    quantity: z.number().int().min(1),
    weight: z.number().default(1),
    flavor: z.string().optional(),
    messageOnCake: z.string().optional()
  })).min(1, 'Cart is empty'),
  paymentMethod: z.nativeEnum(PaymentMethod),
  paymentType: z.nativeEnum(PaymentType),
  branchId: z.string(),
  deliveryType: z.nativeEnum(DeliveryType),
  deliveryDate: z.string(),
  deliveryAddress: z.string().optional(),
  couponCode: z.string().optional(),
  internalNotes: z.string().optional(),
  referenceImages: z.array(z.string()).optional(), // Cloudinary URLs uploaded via Sales Dashboard
})

export async function POST(req: Request) {
  try {
    const session = await auth()
    const role = ((session?.user as any)?.role || '').toUpperCase()
    if (!session || !session.user || !['SALESPERSON', 'ADMIN', 'MANAGER'].includes(role)) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }

    let body: any
    try {
      body = await req.json()
    } catch {
      return NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 })
    }

    const data = SalesCheckoutSchema.parse(body)

    if (Number.isNaN(new Date(data.deliveryDate).getTime())) {
      return NextResponse.json({ success: false, error: 'Invalid deliveryDate format' }, { status: 400 })
    }

    const isUniversal = isUniversalSalesUser({
      role,
      customPermissions: (session.user as any)?.customPermissions,
    })
    let userBranchId = (session.user as any)?.branchId as string | null | undefined
    if (!isUniversal && !userBranchId && session.user.id) {
      const dbUser = await prisma.user.findUnique({
        where: { id: session.user.id },
        select: { branchId: true },
      })
      userBranchId = dbUser?.branchId
    }
    if (!isUniversal && !userBranchId) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: No branch is assigned to your account.' },
        { status: 403 }
      )
    }
    const effectiveBranchId = isUniversal
      ? (data.branchId || userBranchId || 'uma')
      : userBranchId!

    // 1. Resolve Customer
    const customer = await CustomerSearchService.resolveCustomer({
      phone: data.customer.phone,
      name: data.customer.name,
      email: data.customer.email
    })

    // 2. Build Payload
    const payload: CheckoutPayload = {
      customerId: customer.id,
      branchId: effectiveBranchId,
      items: data.items,
      deliveryType: data.deliveryType,
      targetDate: data.deliveryDate,
      deliveryAddress: data.deliveryAddress,
      paymentMethod: data.paymentMethod,
      paymentType: data.paymentType,
      couponCode: data.couponCode,
      internalNotes: data.internalNotes,
      idempotencyKey: data.idempotencyKey
    }

    // 3. Define Context (Sales)
    const context: CheckoutContext = {
      source: OrderSource.SALES,
      createdById: session.user.id,
      canOverridePrice: false, // Sales cannot override standard pricing
      canOverrideDelivery: false,
      canAssignPriority: false
    }

    // 4. Process Checkout
    const order = await StorefrontEngine.processCheckout(context, payload)

    return NextResponse.json({ 
      success: true, 
      orderId: order.id,
      orderNumber: order.orderNumber
    })
  } catch (error: any) {
    console.error('Sales Checkout Error:', error)

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: 'Validation failed', details: error.issues },
        { status: 400 }
      )
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') {
        return NextResponse.json({ success: false, error: 'Duplicate order or resource conflict.' }, { status: 409 })
      }
      if (error.code === 'P2003') {
        return NextResponse.json({ success: false, error: 'Invalid reference data provided.' }, { status: 400 })
      }
      if (error.code === 'P2025') {
        return NextResponse.json({ success: false, error: 'Referenced record not found.' }, { status: 404 })
      }
      if (error.code === 'P2024' || error.code === 'P2028' || error.code === 'P2034') {
        return NextResponse.json({ success: false, error: 'Service temporarily busy. Please retry.' }, { status: 503 })
      }
      return NextResponse.json({ success: false, error: 'Database error while processing checkout.' }, { status: 500 })
    }

    if (error instanceof Prisma.PrismaClientValidationError) {
      return NextResponse.json({ success: false, error: 'Invalid checkout request data.' }, { status: 400 })
    }

    if (error?.name?.startsWith('Prisma')) {
      return NextResponse.json({ success: false, error: 'Service temporarily unavailable.' }, { status: 503 })
    }

    const msg = typeof error?.message === 'string' ? error.message : 'Checkout failed'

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
      /cannot be ordered|invalid |inactive|not available|coupon|not accepting orders|at least one item|minimum order value|maximum usage limit|expired|exceeds 20km|promo codes/i.test(
        msg
      )
    ) {
      return NextResponse.json({ success: false, error: msg }, { status: 400 })
    }

    return NextResponse.json({ success: false, error: 'Internal server error while processing checkout.' }, { status: 500 })
  }
}
