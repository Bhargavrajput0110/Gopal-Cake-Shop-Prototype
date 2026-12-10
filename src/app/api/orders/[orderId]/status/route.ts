import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { isPieceOrNonWeightItem, formatItemWeight } from '@/lib/itemUtils';
import { PaymentMethod, PaymentType, PaymentStatus, OrderStatus } from '@prisma/client';
import { toBranchId } from '@/lib/branches';

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ orderId: string }> | { orderId: string } }
) {
  try {
    // SECURITY: Direct order status & payment overrides require an authenticated staff session.
    const session = await auth();
    const role = (session?.user as any)?.role?.toUpperCase();
    const userBranchId = (session?.user as any)?.branchId as string | undefined;
    // Direct legacy status overrides restricted to ADMIN / MANAGER only (CHEF/DELIVERY/SALESPERSON must use /api/v1/orders/[id]/actions/[action])
    if (!session?.user || !['ADMIN', 'MANAGER'].includes(role)) {
      return NextResponse.json({ success: false, error: 'Forbidden: Use v1 order action endpoints.' }, { status: 403 });
    }

    const resolvedParams = await params;
    const { orderId } = resolvedParams;

    const body = await req.json();
    const { status, actorName, advancePaid } = body;

    if (advancePaid !== undefined && advancePaid !== null && !['ADMIN', 'MANAGER', 'SALESPERSON'].includes(role)) {
      return NextResponse.json(
        { success: false, error: 'Only Admin, Manager, or Salesperson can record manual payments.' },
        { status: 403 }
      );
    }

    // Find the order
    const order = await prisma.order.findFirst({
      where: {
        OR: [
          { id: orderId },
          { orderNumber: orderId }
        ]
      },
      include: {
        payments: true,
      }
    });

    if (!order) {
      return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
    }

    if (role !== 'ADMIN') {
      if (!userBranchId || toBranchId(order.branchId) !== toBranchId(userBranchId)) {
        return NextResponse.json({ success: false, error: 'Forbidden: Order belongs to another branch' }, { status: 403 });
      }
    }

    const orderTotal = Number(order.totalAmount);
    const minAdvance = Math.ceil(orderTotal * 0.50);

    // Validate status enum against OrderStatus
    const validStatuses = new Set(Object.values(OrderStatus));
    const nextStatus = (status as OrderStatus) || OrderStatus.WAITING_FOR_CHEF;
    if (!validStatuses.has(nextStatus)) {
      return NextResponse.json({ success: false, error: `Invalid order status: ${status}` }, { status: 400 });
    }

    // Prevent non-ADMIN from reopening or modifying terminal states
    const terminalStates: OrderStatus[] = [OrderStatus.CANCELLED, OrderStatus.COMPLETED, OrderStatus.DELIVERED];
    if (terminalStates.includes(order.status) && role !== 'ADMIN') {
      return NextResponse.json(
        { success: false, error: `Cannot modify an order already in ${order.status} status.` },
        { status: 409 }
      );
    }

    // Validate 50% minimum advance requirement & positive bounds on customer orders, preventing duplicate overpayment
    const alreadyPaid = (order.payments || [])
      .filter((p) => p.status === PaymentStatus.SUCCESS)
      .reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const remainingCollectible = Math.max(0, orderTotal - alreadyPaid);

    let validatedAdvance: number | null = null;
    if (advancePaid !== undefined && advancePaid !== null) {
      const advanceNum = Number(advancePaid);
      if (remainingCollectible <= 0.01) {
        return NextResponse.json({
          success: false,
          error: 'This order is already fully paid.'
        }, { status: 409 });
      }
      if (!Number.isFinite(advanceNum) || advanceNum <= 0 || advanceNum > remainingCollectible + 1) {
        return NextResponse.json({
          success: false,
          error: `Payment must be a valid positive amount up to remaining balance ₹${remainingCollectible.toFixed(2)}.`
        }, { status: 400 });
      }
      if (orderTotal > 0 && (alreadyPaid + advanceNum) < minAdvance - 1) {
        return NextResponse.json({
          success: false,
          error: `Minimum 50% advance payment (₹${minAdvance}) is required to confirm this order.`
        }, { status: 400 });
      }
      validatedAdvance = advanceNum;
    }

    // Execute payment + ledger + conditional status update + timeline atomically
    const updatedOrder = await prisma.$transaction(async (tx) => {
      const claimed = await tx.order.updateMany({
        where: { id: order.id, status: order.status },
        data: { status: nextStatus }
      });
      if (claimed.count === 0) {
        throw new Error('CONCURRENCY_ERROR');
      }

      if (validatedAdvance !== null) {
        await tx.payment.create({
          data: {
            orderId: order.id,
            amount: validatedAdvance,
            method: PaymentMethod.MANUAL,
            type: validatedAdvance < orderTotal - 0.01 ? PaymentType.ADVANCE : PaymentType.FULL,
            status: PaymentStatus.SUCCESS,
            provider: 'MANUAL',
            verifiedAt: new Date()
          }
        });
        await tx.ledgerEntry.create({
          data: {
            orderId: order.id,
            type: 'PAYMENT',
            amount: validatedAdvance,
            method: PaymentMethod.MANUAL,
            status: PaymentStatus.SUCCESS,
            actorId: session?.user?.id || null,
            branchId: order.branchId,
            notes: `Manual advance recorded via status update by ${role}`
          }
        });
      }

      await tx.timeline.create({
        data: {
          orderId: order.id,
          actorId: session?.user?.id || null,
          status: nextStatus,
          previousState: order.status,
          nextState: nextStatus,
          action: validatedAdvance
            ? `Manual advance payment of ₹${validatedAdvance} recorded`
            : `Order updated by ${actorName || session?.user?.name || role}`,
          role: role || 'ADMIN',
          systemGenerated: false
        }
      });

      return tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: {
          customer: true,
          branch: true,
          items: true,
          payments: true,
          timeline: {
            orderBy: { createdAt: 'desc' }
          }
        }
      });
    });

    // Format updated order matching order details page expectation
    const formattedOrder = {
      id: updatedOrder.id,
      orderNumber: updatedOrder.orderNumber,
      orderType: updatedOrder.deliveryType.toLowerCase(),
      status: updatedOrder.status,
      customerName: updatedOrder.customer?.name || "Walk-in",
      customerPhone: updatedOrder.customer?.phone || "",
      branch: updatedOrder.branch?.name || "Main Branch",
      items: updatedOrder.items.map(item => ({
        name: item.productName || item.designName || "Custom Item",
        qty: item.quantity,
        weight: formatItemWeight(item) || "",
        flavour: isPieceOrNonWeightItem(item) ? "" : (item.flavor || "")
      })),
      subtotal: Number(updatedOrder.subtotal),
      discount: Number(updatedOrder.discount),
      tax: 0,
      deliveryCharge: Number(updatedOrder.deliveryCharge),
      grandTotal: Number(updatedOrder.totalAmount),
      advancePaid: updatedOrder.payments.filter(p => p.status === PaymentStatus.SUCCESS).reduce((acc, p) => acc + Number(p.amount), 0),
      pendingBalance: Number(updatedOrder.totalAmount) - updatedOrder.payments.filter(p => p.status === PaymentStatus.SUCCESS).reduce((acc, p) => acc + Number(p.amount), 0),
      priorityLevel: updatedOrder.isPriority ? "high" : "normal",
      isSurprise: false,
      timeTarget: updatedOrder.targetDate.toISOString(),
      createdAt: updatedOrder.createdAt.toISOString(),
      timeline: updatedOrder.timeline.map(t => ({
        event: t.action,
        actor: t.systemGenerated ? "System" : (t.actorId ? "Staff" : "Customer"),
        timestamp: t.createdAt.toISOString()
      }))
    };

    return NextResponse.json({
      success: true,
      message: "Order advance payment recorded and moved to kitchen queue successfully",
      order: formattedOrder
    }, { status: 200 });

  } catch (error: any) {
    if (error?.message === 'CONCURRENCY_ERROR') {
      return NextResponse.json({
        success: false,
        error: "Order was updated concurrently. Please refresh and try again."
      }, { status: 409 });
    }
    console.error("Order status update API error:", error);
    return NextResponse.json({
      success: false,
      error: "Internal server error"
    }, { status: 500 });
  }
}

