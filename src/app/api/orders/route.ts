import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { CustomerSearchService } from '@/lib/customers/CustomerSearchService';
import { OrderSource, DeliveryType, OrderStatus, OrderItemStatus, OrderType, MediaType } from '@prisma/client';
import { toBranchId, generateSequentialOrderNumber } from '@/lib/branches';

export async function POST(req: Request) {
  try {
    // SECURITY: Legacy /api/orders trusts manually calculated totals and must only be accessible to authenticated staff.
    // Customers must use /api/v1/public/checkout.
    const session = await auth();
    const role = (session?.user as any)?.role?.toUpperCase();
    if (!session?.user || !['ADMIN', 'MANAGER', 'SALESPERSON'].includes(role)) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized. Public orders must go through verified checkout.' },
        { status: 401 }
      );
    }

    const body = await req.json();
    const userBranchId = (session.user as any)?.branchId as string | undefined;
    if (role !== 'ADMIN' && !userBranchId) {
      return NextResponse.json({ success: false, error: 'Forbidden: No branch assigned' }, { status: 403 });
    }
    const targetBranchInput = role === 'ADMIN' ? body.branch : userBranchId;
    
    const customer = await CustomerSearchService.resolveCustomer({
      phone: body.customerPhone,
      name: body.customerName,
    });

    // Determine correct branch ID by mapping frontend legacy IDs to DB codes
    let branchCode = 'KHD'; // Default to Khanderao
    if (targetBranchInput) {
      const b = targetBranchInput.toLowerCase();
      if (b.includes('uma')) branchCode = 'UMA';
      else if (b.includes('elor') || b.includes('ellor')) branchCode = 'ELL';
      else if (b.includes('varas') || b.includes('waras')) branchCode = 'VAR';
      else if (b.includes('khand')) branchCode = 'KHD';
      else branchCode = targetBranchInput; // fallback
    }

    let resolvedBranchId = targetBranchInput || toBranchId(targetBranchInput);
    const branchRecord = await prisma.branch.findFirst({
      where: {
        OR: [
          { id: targetBranchInput },
          { code: branchCode },
          { code: targetBranchInput },
          ...(targetBranchInput ? [] : [{ name: { contains: 'Khanderao' } }])
        ]
      }
    });
    if (branchRecord) {
      resolvedBranchId = branchRecord.id;
    }

    const itemsData = body.items.map((item: any) => {
      let weightNum = 1.0;
      if (typeof item.weight === 'string') {
        const val = parseFloat(item.weight);
        if (!isNaN(val)) weightNum = item.weight.includes('g') && !item.weight.includes('kg') ? val / 1000 : val;
      }

      let referenceMedia: any[] = [];
      if (item.referenceImages && item.referenceImages.length > 0) {
        referenceMedia.push(...item.referenceImages.map((url: string) => ({ type: MediaType.REFERENCE, url })));
      }
      if (item.printImages && item.printImages.length > 0) {
        referenceMedia.push(...item.printImages.map((url: string) => ({ type: MediaType.PRODUCTION, url })));
      }

      return {
        productName: item.name || 'Custom Design Cake',
        price: (body.subtotal / (item.qty || 1)),
        quantity: item.qty || 1,
        weight: weightNum,
        flavor: item.flavour,
        messageOnCake: item.cakeText,
        notes: body.customerInstructions,
        status: body.status === 'QUOTE_DRAFT' ? OrderItemStatus.PENDING : OrderItemStatus.WAITING_FOR_CHEF,
        media: referenceMedia.length > 0 ? { create: referenceMedia } : undefined
      };
    });

    const isQuote = body.status === 'QUOTE_DRAFT';
    const subtotal = Math.max(0, Number(body.subtotal) || 0);
    const deliveryCharge = Math.max(0, Number(body.deliveryCharge) || 0);
    const discount = Math.max(0, Number(body.discount) || 0);
    const grandTotal = Math.max(0, Number(body.grandTotal) || (subtotal + deliveryCharge - discount));

    if (!isQuote && grandTotal <= 0) {
      return NextResponse.json({ success: false, error: "Total amount must be greater than zero for standard orders." }, { status: 400 });
    }

    const orderData = {
        customerId: customer.id,
        branchId: resolvedBranchId,
        source: OrderSource.WEBSITE,
        type: isQuote ? OrderType.QUOTE : OrderType.ORDER,
        status: isQuote ? OrderStatus.QUOTE_DRAFT : (body.status === 'WAITING_FOR_CHEF' ? OrderStatus.WAITING_FOR_CHEF : OrderStatus.NEW),
        deliveryType: body.orderType === 'delivery' ? DeliveryType.DELIVERY : DeliveryType.PICKUP,
        targetDate: new Date(body.timeTarget),
        deliveryAddress: body.delivery?.address || null,
        subtotal: isQuote ? 0 : subtotal,
        deliveryCharge,
        discount,
        totalAmount: isQuote ? 0 : grandTotal,
        internalNotes: body.isSurprise ? 'SURPRISE ORDER' : null,
        items: {
          create: itemsData
        }
      };

    console.log("Attempting to create order with data:", JSON.stringify(orderData, null, 2));

    const order = await prisma.$transaction(async (tx) => {
      const orderNumber = await generateSequentialOrderNumber(tx, resolvedBranchId);
      const createdOrder = await tx.order.create({
        data: {
          ...orderData,
          orderNumber,
        }
      });

      await tx.timeline.create({
        data: {
          orderId: createdOrder.id,
          status: createdOrder.status,
          action: 'ORDER_PLACED',
          nextState: createdOrder.status,
          note: 'Order placed via Website',
          eventType: 'STATE_TRANSITION',
          branchId: resolvedBranchId
        }
      });

      await tx.outbox.create({
        data: {
          eventId: `evt_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          eventType: 'ORDER_CREATED',
          payload: { orderId: createdOrder.id, branchId: resolvedBranchId }
        }
      });

      return createdOrder;
    });

    return NextResponse.json({
      success: true,
      message: "Order placed successfully",
      order: {
        id: order.id
      }
    }, { status: 201 });

  } catch (error) {
    console.error("Custom Order API error:", error);
    return NextResponse.json({ success: false, error: "Invalid request" }, { status: 400 });
  }
}
