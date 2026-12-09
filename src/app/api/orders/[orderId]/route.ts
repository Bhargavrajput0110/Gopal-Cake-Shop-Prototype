import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/auth';
import { isPieceOrNonWeightItem, formatItemWeight } from '@/lib/itemUtils';
import { toBranchId } from '@/lib/branches';

export async function GET(req: Request, { params }: { params: Promise<{ orderId: string }> | { orderId: string } }) {
  try {
    const resolvedParams = await params;
    const { orderId } = resolvedParams;
    const session = await auth().catch(() => null);
    const role = (session?.user as any)?.role?.toUpperCase();
    const userBranchId = (session?.user as any)?.branchId as string | undefined;
    const isStaff = Boolean(session?.user && ['ADMIN', 'MANAGER', 'SALESPERSON', 'CHEF', 'DELIVERY'].includes(role));

    // Unauthenticated callers may ONLY look up by unguessable trackingId (prevents sequential orderNumber enumeration)
    const order = await prisma.order.findFirst({
      where: isStaff
        ? { OR: [{ id: orderId }, { orderNumber: orderId }, { trackingId: orderId }] }
        : { trackingId: orderId },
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

    if (!order) {
      return NextResponse.json({ success: false, error: "Order not found" }, { status: 404 });
    }

    if (isStaff && role !== 'ADMIN') {
      if (role === 'DELIVERY') {
        const isAssignedDriver = Boolean(session?.user?.id && order.driverId === session.user.id);
        const isSameBranch = Boolean(userBranchId && toBranchId(order.branchId) === toBranchId(userBranchId));
        if (!isAssignedDriver && !isSameBranch) {
          return NextResponse.json({ success: false, error: "Forbidden: Order is not assigned to you" }, { status: 403 });
        }
      } else if (!userBranchId || toBranchId(order.branchId) !== toBranchId(userBranchId)) {
        return NextResponse.json({ success: false, error: "Forbidden: Order belongs to another branch" }, { status: 403 });
      }
    }

    // Only count verified SUCCESS payments toward advancePaid / pendingBalance
    const successfulPaid = order.payments
      .filter(p => p.status === 'SUCCESS')
      .reduce((acc, p) => acc + Number(p.amount), 0);

    // Format the response to match what the frontend expects
    const formattedOrder = {
      id: order.id,
      orderNumber: order.orderNumber,
      orderType: order.deliveryType.toLowerCase(),
      status: order.status,
      customerName: order.customer?.name || "Walk-in",
      customerPhone: isStaff
        ? (order.customer?.phone || "")
        : (order.customer?.phone ? `******${order.customer.phone.slice(-4)}` : ""),
      branch: order.branch?.name || "Main Branch",
      delivery: order.deliveryAddress ? { address: order.deliveryAddress } : undefined,
      items: order.items.map(item => ({
        name: item.productName || item.designName || "Custom Item",
        qty: item.quantity,
        price: Number(item.price || 0),
        weight: formatItemWeight(item) || "",
        flavour: isPieceOrNonWeightItem(item) ? "" : (item.flavor || "")
      })),
      subtotal: Number(order.subtotal),
      discount: Number(order.discount),
      tax: 0,
      deliveryCharge: Number(order.deliveryCharge),
      grandTotal: Number(order.totalAmount),
      advancePaid: successfulPaid,
      pendingBalance: Math.max(0, Number(order.totalAmount) - successfulPaid),
      priorityLevel: order.isPriority ? "high" : "normal",
      isSurprise: false,
      timeTarget: order.targetDate.toISOString(),
      createdAt: order.createdAt.toISOString(),
      timeline: order.timeline.map(t => ({
        event: t.action,
        actor: t.systemGenerated ? "System" : (t.actorId ? "Staff" : "Customer"),
        timestamp: t.createdAt.toISOString()
      }))
    };

    return NextResponse.json({
      success: true,
      message: "Order fetched successfully",
      order: formattedOrder
    }, { status: 200 });

  } catch (error) {
    console.error("Order fetch API error:", error);
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
