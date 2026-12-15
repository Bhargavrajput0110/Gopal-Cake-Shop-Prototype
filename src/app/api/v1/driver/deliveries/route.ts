import { NextResponse } from 'next/server'
import { prisma as db } from '@/lib/prisma'
import { withApiHandler } from '@/lib/withApiHandler'
import { FinancialService } from '@/services/FinancialService'
import { toBranchShortName, toBranchId, BRANCHES, getBranchFilterValues } from '@/lib/branches'
import { getISTDayBounds } from '@/lib/formatTime'

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export const GET = withApiHandler(async (ctx) => {
  const { appRole, user } = ctx
  const hasDeliveryScope = !!(user as any).deliveryScope;
  if (appRole !== 'DELIVERY' && appRole !== 'ADMIN' && appRole !== 'MANAGER' && !hasDeliveryScope) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const driverId = appRole === 'DELIVERY' ? user.id : ctx.req.nextUrl.searchParams.get('driverId')

  if (appRole === 'DELIVERY' && !driverId) {
    return NextResponse.json({ error: 'driverId required' }, { status: 400 })
  }

  const dateParam = ctx.req.nextUrl.searchParams.get('date') // e.g., "YYYY-MM-DD"
  const todayKey = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const isViewingToday = !dateParam || dateParam === todayKey
  const { start: targetDateStart, end: targetDateEnd } = getISTDayBounds(dateParam || undefined)
  // When viewing Today, also surface unfinished active/ready orders from the past 48h and upcoming
  // so midnight rollover or early-prepared orders never vanish from a driver's dashboard.
  const activeWindowStart = new Date(targetDateStart.getTime() - 48 * 60 * 60 * 1000)
  const ACTIVE_UNFINISHED_STATUSES = [
    'NEW',
    'WAITING_FOR_CHEF',
    'CHEF_ACCEPTED',
    'MAKING',
    'DECORATING',
    'READY_FOR_PICKUP',
    'PENDING_ASSIGNMENT',
    'ASSIGNED_TO_DRIVER',
    'PICKED_UP',
    'ON_THE_WAY',
    'OUT_FOR_DELIVERY',
    'FAILED_DELIVERY',
  ] as any[]

  let branchFilter: any = {};
  let allowedBranchValues: string[] | null = null;
  if (appRole === 'DELIVERY' || appRole === 'SALESPERSON') {
    const scope = (user as any).deliveryScope || null;
    const driverBranch = ctx.rawBranchId || ctx.branchId || (user as any).branchId || null;
    if (scope === 'GLOBAL' || scope === 'ALL_BRANCHES' || (!scope && !driverBranch)) {
      branchFilter = {};
      allowedBranchValues = null;
    } else if (scope === 'UMA_PLUS_ASSIGNED') {
      allowedBranchValues = getBranchFilterValues('uma');
      branchFilter = { branchId: { in: allowedBranchValues } };
    } else if (scope === 'UMA_WARASHIYA_PLUS_ASSIGNED') {
      allowedBranchValues = Array.from(new Set([...getBranchFilterValues('uma'), ...getBranchFilterValues('varasiya')]));
      branchFilter = { branchId: { in: allowedBranchValues } };
    } else if (scope === 'WARASHIYA_PLUS_ASSIGNED' || scope === 'WARASHIYA') {
      allowedBranchValues = getBranchFilterValues('varasiya');
      branchFilter = { branchId: { in: allowedBranchValues } };
    } else if (scope && scope.includes(',')) {
      allowedBranchValues = Array.from(new Set(scope.split(',').flatMap((s: string) => getBranchFilterValues(s.trim())).filter(Boolean)));
      branchFilter = { branchId: { in: allowedBranchValues } };
    } else if (scope && scope !== 'BRANCH_ONLY') {
      allowedBranchValues = getBranchFilterValues(scope);
      branchFilter = { branchId: { in: allowedBranchValues } };
    } else if (driverBranch) {
      allowedBranchValues = getBranchFilterValues(driverBranch);
      branchFilter = { branchId: { in: allowedBranchValues } };
    } else {
      allowedBranchValues = ['no-access'];
      branchFilter = { branchId: 'no-access' }; // fallback
    }
  }

  const assignedToDriverMatch: any = driverId
    ? {
        OR: [
          { driverId },
          { deliveryAssignments: { some: { deliveryPersonId: driverId, status: 'ACTIVE' } } }
        ]
      }
    : { driverId: { not: null } };

  const transferBranchFilter: any = allowedBranchValues
    ? {
        OR: [
          { fromBranchId: { in: allowedBranchValues } },
          { toBranchId: { in: allowedBranchValues } },
          ...(driverId ? [{ order: { driverId } }] : []),
        ]
      }
    : {};

  const [orders, activeTransfers, vendorReadyOrders] = await Promise.all([
    db.order.findMany({
      where: {
        deliveryType: 'DELIVERY',
        OR: [
          // 1. Open pool orders ready for delivery (for selected date, or any recent/upcoming ready order when viewing Today)
          {
            status: { in: ['READY_FOR_PICKUP', 'PENDING_ASSIGNMENT', 'FAILED_DELIVERY'] },
            driverId: null,
            ...(isViewingToday
              ? { targetDate: { gte: activeWindowStart } }
              : { targetDate: { gte: targetDateStart, lte: targetDateEnd } }),
            ...branchFilter,
          },
          // 2. Active unfinished orders assigned to this driver (always visible on Today regardless of midnight rollover)
          ...(isViewingToday
            ? [{
                ...assignedToDriverMatch,
                status: { in: ACTIVE_UNFINISHED_STATUSES },
              }]
            : []),
          // 3. Any orders assigned to this driver for the selected date (including DELIVERED/COMPLETED history)
          {
            ...assignedToDriverMatch,
            targetDate: { gte: targetDateStart, lte: targetDateEnd },
          },
          // 4. Orders with ready vendor items for this branch
          {
            items: { some: { status: { in: ['READY_FOR_PICKUP', 'DELIVERED'] }, assignedVendorId: { not: null } } },
            driverId: null,
            targetDate: { gte: targetDateStart, lte: targetDateEnd },
            ...branchFilter,
          }
        ]
      },
      include: {
        customer: true,
        branch: { select: { name: true, address: true } },
        items: {
          include: { 
            childItems: {
              include: { assignedVendor: { select: { name: true } } }
            },
            assignedVendor: { select: { name: true } }
          }
        },
        ledgerEntries: true
      },
      orderBy: { targetDate: 'asc' }
    }),
    db.branchTransfer.findMany({
      where: { 
        status: { in: ['ACCEPTED', 'IN_TRANSIT'] },
        ...transferBranchFilter,
        order: isViewingToday
          ? { targetDate: { gte: activeWindowStart } }
          : { targetDate: { gte: targetDateStart, lte: targetDateEnd } }
      },
      include: {
        order: {
          include: {
            customer: true,
            items: true
          }
        }
      }
    }),
    // Also fetch STORE PICKUP / any order that has vendor items ready (acrylic, floral, photo)
    db.order.findMany({
      where: {
        targetDate: isViewingToday
          ? { gte: activeWindowStart, lte: targetDateEnd }
          : { gte: targetDateStart, lte: targetDateEnd },
        items: {
          some: {
            parentItemId: { not: null },
            status: { in: ['READY_FOR_PICKUP', 'DELIVERED'] },
            assignedVendorId: { not: null }
          }
        },
        ...branchFilter
      },
      include: {
        customer: true,
        branch: { select: { name: true, address: true } },
        items: {
          include: {
            childItems: {
              include: { assignedVendor: { select: { name: true } } }
            },
            assignedVendor: { select: { name: true } }
          }
        },
        ledgerEntries: true
      },
      orderBy: { targetDate: 'asc' }
    })
  ])

  // Merge orders + vendorReadyOrders (de-duplicate by ID)
  const allOrdersMap = new Map();
  [...orders, ...vendorReadyOrders].forEach(o => allOrdersMap.set(o.id, o));
  const allOrders = Array.from(allOrdersMap.values());

  const payload: any[] = [];

  // Keep only the latest active transfer per order to prevent duplicate driver tasks if chained
  const latestTransfersMap = new Map();
  activeTransfers.forEach(t => {
    const existing = latestTransfersMap.get(t.orderId);
    if (!existing || new Date(t.createdAt) > new Date(existing.createdAt)) {
      latestTransfersMap.set(t.orderId, t);
    }
  });
  const uniqueTransfers = Array.from(latestTransfersMap.values());

  // 1. Process Inter-Branch Transfers for Drivers
  uniqueTransfers.forEach((transfer: any) => {
    const order = transfer.order;
    if (!order) return;

    // Only show in driver pool when cake is actually ready (or already in transit/assigned) — not while chef is still making it
    const TRANSFER_READY_STATUSES = ['READY_FOR_PICKUP', 'PENDING_ASSIGNMENT', 'ASSIGNED_TO_DRIVER', 'PICKED_UP', 'ON_THE_WAY', 'OUT_FOR_DELIVERY'];
    if (!TRANSFER_READY_STATUSES.includes(order.status)) return;

    if (driverId && order.driverId && order.driverId !== driverId) return;

    const fromBranchName = toBranchShortName(transfer.fromBranchId);
    const toBranchName = toBranchShortName(transfer.toBranchId);
    const customerTarget = new Date(order.targetDate);

    // For store-pickup orders, driver must arrive 1.5hrs early so the counter is stocked in time.
    // For delivery orders, the driver should arrive as close to customerTarget as possible.
    const isPickupOrder = order.deliveryType === 'PICKUP';
    const internalDeadline = isPickupOrder
      ? new Date(customerTarget.getTime() - 90 * 60 * 1000)
      : customerTarget;

    const formattedDeadline = internalDeadline.toLocaleTimeString('en-IN', { 
      hour: 'numeric', 
      minute: '2-digit', 
      hour12: true, 
      timeZone: 'Asia/Kolkata' 
    });
    const formattedCustomerPickupTime = customerTarget.toLocaleTimeString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    });
    const notePrefix = isPickupOrder
      ? `INTER-BRANCH TRANSFER (STORE PICKUP): Deliver to ${toBranchName} by ${formattedDeadline} (1.5 hrs before customer pickup at ${formattedCustomerPickupTime}).`
      : `INTER-BRANCH TRANSFER (HOME DELIVERY): Move order to ${toBranchName} for final delivery by ${formattedDeadline}.`;

    const fromBranchIdCanonical = toBranchId(transfer.fromBranchId);
    const toBranchIdCanonical = toBranchId(transfer.toBranchId);
    const fromBranchFullAddress = BRANCHES.find(b => b.id === fromBranchIdCanonical)?.address || fromBranchName;
    const toBranchFullAddress = BRANCHES.find(b => b.id === toBranchIdCanonical)?.address || toBranchName;

    payload.push({
      id: `transfer-${transfer.id}`,
      taskType: 'BRANCH_TRANSFER',
      orderNumber: order.orderNumber,
      status: transfer.status === 'IN_TRANSIT' ? 'OUT_FOR_DELIVERY' : 'READY_FOR_PICKUP',
      deliveryType: 'BRANCH_TRANSFER',
      targetDate: customerTarget.toISOString(),
      customerTargetDate: customerTarget.toISOString(),
      createdAt: transfer.createdAt,
      notes: notePrefix + ' ₹0 extra charged to customer.',
      assignedDriverId: order.driverId,
      timeTarget: customerTarget.toISOString(),
      totalAmount: 0,
      paidAmount: 0,
      extraFeeToCustomer: 0,
      formattedAddress: toBranchFullAddress,
      pickupLocation: fromBranchFullAddress,
      dropoffLocation: toBranchFullAddress,
      customerName: `${toBranchName} Counter`,
      customerPhone: order.customer?.phone || "",
      items: order.items.map((item: any) => ({
        id: item.id,
        productName: item.productName || item.name || 'Cake',
        quantity: item.quantity,
        flavor: item.flavor || null,
        boxCount: item.boxCount || 1,
        status: item.status
      }))
    });
  });

  allOrders.forEach((rawOrder) => {
    const order = rawOrder as any;
    // 2. Process Vendor Pickups (from child items)
    order.items.forEach((parentItem: any) => {
      parentItem.childItems.forEach((childItem: any) => {
        if (childItem.assignedVendorId && (childItem.status === 'READY_FOR_PICKUP' || childItem.status === 'DELIVERED')) {
          // If a specific driver is requested but this order is not assigned to them and is not in pool, skip
          if (driverId && order.driverId && order.driverId !== driverId) return;

          payload.push({
            id: `vendor-${childItem.id}`,
            taskType: 'VENDOR_PICKUP',
            orderNumber: order.orderNumber,
            status: childItem.status === 'DELIVERED' ? 'DELIVERED' : 'READY_FOR_PICKUP',
            deliveryType: 'VENDOR_TRANSFER',
            targetDate: order.targetDate,
            createdAt: childItem.createdAt,
            notes: childItem.notes || null,
            assignedDriverId: order.driverId,
            timeTarget: order.targetDate,
            pickedUpAt: childItem.status === 'DELIVERED' ? new Date() : null,
            deliveredAt: childItem.status === 'DELIVERED' ? new Date() : null,
            totalAmount: 0,
            paidAmount: 0,
            formattedAddress: order.branch.address, // We deliver to the branch
            pickupLocation: childItem.assignedVendor?.name || "Vendor",
            dropoffLocation: order.branch.name,
            vendorName: childItem.assignedVendor?.name || "Vendor",
            customerName: order.branch.name, // The branch is the "customer" for this pickup
            customerPhone: "",
            items: [{
              id: childItem.id,
              productName: childItem.productName,
              quantity: childItem.quantity,
              notes: childItem.notes,
              status: childItem.status,
              boxCount: 1
            }]
          });
        }
      });
    });

    // 3. Process Customer Delivery
    if (order.deliveryType === 'DELIVERY' && ['NEW', 'WAITING_FOR_CHEF', 'CHEF_ACCEPTED', 'MAKING', 'DECORATING', 'PENDING_ASSIGNMENT', 'READY_FOR_PICKUP', 'ASSIGNED_TO_DRIVER', 'PICKED_UP', 'ON_THE_WAY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED_DELIVERY'].includes(order.status)) {
      if (driverId && order.driverId && order.driverId !== driverId) return;

      payload.push(async () => {
        const summary = await FinancialService.calculateFinancialSummary(order);
        return {
          id: `delivery-${order.id}`,
          taskType: 'CUSTOMER_DELIVERY',
          orderNumber: order.orderNumber,
          status: order.status,
          deliveryType: order.deliveryType,
          targetDate: order.targetDate,
          createdAt: order.createdAt,
          notes: order.internalNotes || null,
          assignedDriverId: order.driverId,
          timeTarget: order.targetDate,
          pickedUpAt: null,
          deliveredAt: null,
          totalAmount: summary.totalAmount,
          paidAmount: summary.paidAmount,
          pendingBalance: summary.outstandingAmount,
          financialStatus: summary.paymentStatus,
          pickupLocation: order.branch?.name ? `${order.branch.name} Kitchen` : 'Main Kitchen / Store',
          dropoffLocation: order.deliveryAddress || order.customer?.address || 'Customer Delivery Address',
          formattedAddress: order.deliveryAddress || order.customer?.address || null,
          distanceKm: order.deliveryDistanceKm || null,
          extraFeeToCustomer: 0, // ₹0 extra charged to customer for transfers
          googleMapsUrl: (order.deliveryLatitude && order.deliveryLongitude) ? `https://www.google.com/maps/dir/?api=1&destination=${order.deliveryLatitude},${order.deliveryLongitude}` : null,
          customerName: order.customer.name,
          customerPhone: order.customer.phone,
          items: order.items.filter((i: any) => !i.parentItemId).map((item: any) => ({
            id: item.id,
            productName: item.productName,
            quantity: item.quantity,
            flavor: item.flavor || null,
            boxCount: item.boxCount,
            status: item.status,
            childItems: item.childItems.map((c: any) => ({
              id: c.id,
              productName: c.productName,
              status: c.status,
              assignedVendorId: c.assignedVendorId
            }))
          }))
        };
      });
    }
  });

  const resolvedPayload = await Promise.all(payload.map(p => typeof p === 'function' ? p() : Promise.resolve(p)));

  // Sort payload by targetDate
  resolvedPayload.sort((a, b) => new Date(a.targetDate).getTime() - new Date(b.targetDate).getTime());

  console.log(`[API /driver/deliveries] driverId=${driverId} branchFilter=${JSON.stringify(branchFilter)} orders.length=${orders.length} resolvedPayload.length=${resolvedPayload.length}`);
  if (orders.length > 0) {
    console.log(`[API /driver/deliveries] First order status=${orders[0].status} assignedDriverId=${orders[0].driverId}`);
  }

  return NextResponse.json({ success: true, data: resolvedPayload })
})
