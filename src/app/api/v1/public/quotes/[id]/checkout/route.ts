import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { DeliveryType, OrderStatus } from '@prisma/client';
import { CustomerSearchService } from '@/lib/customers/CustomerSearchService';
import { StorefrontEngine } from '@/lib/orders/StorefrontEngine';
import { DistanceFactory } from '@/services/distance/DistanceFactory';
import { SettingsService } from '@/services/SettingsService';
import { computeBranchRoadDistanceKm } from '@/lib/branches';

export async function POST(
  req: Request,
  { params }: { params: any }
) {
  try {
    const { id: orderNumber } = await params;
    const body = await req.json();
    const {
      deliveryType: requestedDeliveryType,
      branchId: requestedBranchId,
      deliveryAddress,
      deliveryDistanceKm: clientDistanceKm,
      deliveryLatitude,
      deliveryLongitude,
      customerName,
      customerPhone,
    } = body;

    // 1. Fetch the quote
    let order = await prisma.order.findUnique({
      where: { orderNumber },
      include: { items: true, branch: true, customer: true }
    });

    if (!order || order.status === OrderStatus.CANCELLED) {
      return NextResponse.json({ error: 'Quote not found or has been cancelled' }, { status: 404 });
    }

    if (order.type !== 'QUOTE' || !['QUOTE_SENT', 'QUOTE_DRAFT'].includes(order.status)) {
      return NextResponse.json({ error: 'This endpoint can only finalize pending quotes' }, { status: 400 });
    }

    // Determine actual payable amount
    const successfulPayments = await prisma.ledgerEntry.findMany({
      where: {
        orderId: order.id,
        type: 'PAYMENT',
        status: 'SUCCESS'
      }
    });
    const totalPaid = successfulPayments.reduce((acc, p) => acc + Number(p.amount), 0);
    const totalAmount = Number(order.totalAmount);
    const payableAmount = Math.max(0, totalAmount - totalPaid);

    if (totalAmount <= 0 || payableAmount <= 0) {
      return NextResponse.json(
        { error: totalAmount <= 0 ? 'Quote price is not finalized yet' : 'Order has already been paid in full' },
        { status: 400 }
      );
    }

    // 2. Update fulfillment choice (PICKUP vs DELIVERY), branch, address, delivery fee, and walk-in customer details
    const orderUpdateData: Record<string, any> = {};
    const targetDeliveryType: DeliveryType =
      requestedDeliveryType === 'DELIVERY'
        ? DeliveryType.DELIVERY
        : requestedDeliveryType === 'PICKUP'
          ? DeliveryType.PICKUP
          : order.deliveryType;

    let finalDeliveryCharge = Number(order.deliveryCharge || 0);

    if (totalPaid <= 0 && ['QUOTE_SENT', 'QUOTE_DRAFT'].includes(order.status)) {
      orderUpdateData.deliveryType = targetDeliveryType;

      if (targetDeliveryType === 'PICKUP') {
        finalDeliveryCharge = 0;
        orderUpdateData.deliveryCharge = 0;
        orderUpdateData.deliveryDistanceKm = null;
        orderUpdateData.isFarDistance = false;
        orderUpdateData.deliveryLatitude = null;
        orderUpdateData.deliveryLongitude = null;
        orderUpdateData.deliveryAddress = null;

        if (requestedBranchId && typeof requestedBranchId === 'string' && requestedBranchId !== order.branchId) {
          const validBranch = await prisma.branch.findUnique({
            where: { id: requestedBranchId },
            select: { id: true, isActive: true },
          });
          if (validBranch && validBranch.isActive) {
            orderUpdateData.branchId = validBranch.id;
          }
        }
      } else {
        const cleanAddress = typeof deliveryAddress === 'string' ? deliveryAddress.trim().slice(0, 500) : (order.deliveryAddress || '');
        if (!cleanAddress) {
          return NextResponse.json({ error: 'Please enter a delivery address.' }, { status: 400 });
        }
        orderUpdateData.deliveryAddress = cleanAddress;

        // Authoritative server-side distance & delivery fee calculation
        let serverDistanceKm: number | undefined = undefined;
        const dispatchBranch = (await prisma.branch.findUnique({ where: { id: 'uma' } })) || order.branch;
        if (dispatchBranch?.address) {
          try {
            const distanceProvider = DistanceFactory.getProvider();
            const distanceResult = await distanceProvider.calculateDistance(dispatchBranch.address, cleanAddress);
            serverDistanceKm = distanceResult.distanceKm;
          } catch {
            // Fall back to coordinates or default delivery fee setting
          }
        }
        if (
          serverDistanceKm === undefined &&
          typeof deliveryLatitude === 'number' &&
          typeof deliveryLongitude === 'number'
        ) {
          serverDistanceKm = computeBranchRoadDistanceKm(dispatchBranch?.id || 'uma', deliveryLatitude, deliveryLongitude);
        }

        const effectiveDistanceKm =
          serverDistanceKm !== undefined
            ? (typeof clientDistanceKm === 'number' && clientDistanceKm > 0 ? Math.max(clientDistanceKm, serverDistanceKm) : serverDistanceKm)
            : (typeof clientDistanceKm === 'number' && clientDistanceKm > 0 ? clientDistanceKm : undefined);

        if (effectiveDistanceKm !== undefined) {
          if (effectiveDistanceKm > 20) {
            return NextResponse.json(
              { error: `Delivery distance (${effectiveDistanceKm.toFixed(1)} km) exceeds 20 km. Please select Store Pickup or contact Owner Rishi Bhai at +91 97126 32132.` },
              { status: 400 }
            );
          }
          finalDeliveryCharge = StorefrontEngine.calculateDistanceBasedDeliveryCharge(effectiveDistanceKm);
          orderUpdateData.deliveryDistanceKm = effectiveDistanceKm;
          orderUpdateData.isFarDistance = false;
        } else {
          const defaultDeliveryStr = await SettingsService.getSettingValueByKey('DELIVERY_CHARGE', '100');
          finalDeliveryCharge = Math.max(0, Number(defaultDeliveryStr) || 100);
        }

        if (typeof deliveryLatitude === 'number' && typeof deliveryLongitude === 'number') {
          orderUpdateData.deliveryLatitude = deliveryLatitude;
          orderUpdateData.deliveryLongitude = deliveryLongitude;
        }
        orderUpdateData.deliveryCharge = finalDeliveryCharge;
      }

      const recomputedTotal = Math.max(0, Number(order.subtotal) + finalDeliveryCharge - Number(order.discount || 0));
      orderUpdateData.totalAmount = recomputedTotal;
    }

    const isCurrentlyWalkIn =
      !order.customer?.phone ||
      order.customer.phone === '9999999999' ||
      order.customer.name === 'Walk-in Customer';
    if (isCurrentlyWalkIn && customerName && customerPhone) {
      const cleanPhone = String(customerPhone).replace(/\D/g, '').slice(-10);
      const cleanName = String(customerName).trim().slice(0, 100);
      if (cleanPhone.length === 10 && cleanPhone !== '9999999999' && cleanName.length >= 2) {
        const resolvedCustomer = await CustomerSearchService.resolveCustomer({
          phone: cleanPhone,
          name: cleanName,
        });
        orderUpdateData.customerId = resolvedCustomer.id;
      }
    }

    if (Object.keys(orderUpdateData).length > 0) {
      order = await prisma.order.update({
        where: { id: order.id },
        data: orderUpdateData,
        include: { items: true, branch: true, customer: true },
      });
    }

    const updatedTotalAmount = Number(order.totalAmount);
    const updatedPayableAmount = Math.max(0, updatedTotalAmount - totalPaid);
    if (updatedTotalAmount <= 0 || updatedPayableAmount <= 0) {
      return NextResponse.json(
        { error: updatedTotalAmount <= 0 ? 'Quote price is not finalized yet' : 'Order has already been paid in full' },
        { status: 400 }
      );
    }

    // 3. Generate Razorpay Payment Link
    const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    if (!keyId || !keySecret) {
      return NextResponse.json({ error: 'Razorpay keys not configured.' }, { status: 500 });
    }

    const reqUrl = new URL(req.url);
    const baseUrl = `${reqUrl.protocol}//${reqUrl.host}`;
    
    // We pass trackingId as quote order ID
    const callbackUrl = `${baseUrl}/api/v1/payments/payment-link-callback?trackingId=${order.orderNumber}&orderId=${order.id}`;
    
    const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    
    const response = await fetch('https://api.razorpay.com/v1/payment_links', {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${authHeader}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: Math.round(updatedPayableAmount * 100), // paise
        currency: 'INR',
        accept_partial: false,
        description: `Custom Quote #${order.orderNumber} - Gopal Cake Shop`,
        customer: {
          name: order.customer?.name || 'Customer',
          contact: order.customer?.phone ? `+91${order.customer.phone.replace(/^\+91/, '')}` : undefined,
          email: order.customer?.email || undefined,
        },
        notify: {
          sms: !!order.customer?.phone,
          email: !!order.customer?.email,
        },
        reminder_enable: false,
        callback_url: callbackUrl,
        callback_method: 'get',
        notes: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          trackingId: order.orderNumber,
        },
      }),
    });

    if (!response.ok) {
      const errData = await response.json();
      console.error('[QuoteCheckout] Razorpay error:', errData);
      return NextResponse.json(
        { error: errData?.error?.description || 'Failed to create payment link' },
        { status: 500 }
      );
    }

    const paymentLink = await response.json();

    // 4. Save Pending Payment Record
    const existingPending = await prisma.payment.findFirst({
      where: { orderId: order.id, status: 'PENDING' }
    });

    if (existingPending) {
      await prisma.payment.update({
        where: { id: existingPending.id },
        data: {
          amount: order.totalAmount,
          method: 'RAZORPAY',
          type: 'FULL',
          provider: 'RAZORPAY',
          gatewayOrderId: paymentLink.id,
          metadata: { paymentLinkId: paymentLink.id, paymentLinkUrl: paymentLink.short_url },
        }
      });
    } else {
      await prisma.payment.create({
        data: {
          orderId: order.id,
          amount: order.totalAmount,
          method: 'RAZORPAY',
          type: 'FULL',
          status: 'PENDING',
          provider: 'RAZORPAY',
          gatewayOrderId: paymentLink.id,
          metadata: { paymentLinkId: paymentLink.id, paymentLinkUrl: paymentLink.short_url },
        },
      });
    }

    return NextResponse.json({ success: true, paymentUrl: paymentLink.short_url, orderNumber: order.orderNumber });
  } catch (err: any) {
    console.error('Quote Checkout Error:', err);
    return NextResponse.json({ error: err.message || 'Internal Server Error' }, { status: 500 });
  }
}
