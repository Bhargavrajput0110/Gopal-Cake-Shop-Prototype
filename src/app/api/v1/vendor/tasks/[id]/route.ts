import { NextResponse } from 'next/server';
import { withApiHandler, HandlerContext } from '@/lib/withApiHandler';
import { prisma } from '@/lib/prisma';
import { OrderItemStatus } from '@prisma/client';
import { TimelineService } from '@/services/TimelineService';
import { toBranchId } from '@/lib/branches';
import { runAfterResponse } from '@/lib/backgroundTask';

export const PATCH = withApiHandler(async (ctx: HandlerContext) => {
  const { appRole, user, params } = ctx;
  const isStaff = appRole ? ['ADMIN', 'MANAGER', 'SALESPERSON'].includes(appRole) : false;
  if (!appRole || (!appRole.startsWith('VENDOR_') && !isStaff)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await ctx.req.json();
  const { action, mediaUrl } = body;

  let safeMediaUrl: string | undefined = undefined;
  if (typeof mediaUrl === 'string' && mediaUrl.trim()) {
    const trimmedUrl = mediaUrl.trim();
    if (!trimmedUrl.startsWith('https://') && !trimmedUrl.startsWith('http://') && !(trimmedUrl.startsWith('/') && !trimmedUrl.startsWith('//'))) {
      return NextResponse.json({ error: 'Invalid mediaUrl scheme' }, { status: 400 });
    }
    safeMediaUrl = trimmedUrl;
  }

  let nextStatus = 'accepted';
  let orderItemStatus: OrderItemStatus = 'CHEF_ACCEPTED';
  let timelineAction = 'VENDOR_ACCEPTED';
  let timelineNote = 'Vendor accepted task.';

  if (action === 'ACCEPTED') {
    nextStatus = 'accepted';
    orderItemStatus = 'CHEF_ACCEPTED';
    timelineAction = 'VENDOR_ACCEPTED';
    timelineNote = 'Vendor accepted task.';
  } else if (action === 'MAKING') {
    nextStatus = 'in_production';
    orderItemStatus = 'MAKING';
    timelineAction = 'VENDOR_PREPARING';
    timelineNote = 'Vendor started production.';
  } else if (action === 'READY_FOR_PICKUP') {
    nextStatus = 'ready';
    orderItemStatus = 'READY_FOR_PICKUP';
    timelineAction = 'VENDOR_READY';
    timelineNote = safeMediaUrl
      ? `Vendor marked item ready and uploaded deliverables. URL: ${safeMediaUrl}`
      : `Vendor marked item ready for pickup.`;
  } else {
    return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  }

  // 1. Try finding in OrderItem first
  const item = await prisma.orderItem.findUnique({
    where: { id: params.id },
    include: { order: { include: { branch: true } } }
  });

  if (item) {
    if (isStaff && appRole !== 'ADMIN') {
      if (!ctx.branchId || toBranchId(item.order.branchId) !== toBranchId(ctx.branchId)) {
        return NextResponse.json({ error: 'Forbidden: Order belongs to another branch' }, { status: 403 });
      }
    }

    if (!isStaff) {
      if (!item.parentItemId && !item.assignedVendorId) {
        return NextResponse.json({ error: 'Forbidden: Main cake items cannot be claimed by vendors' }, { status: 403 });
      }
      if (item.assignedVendorId && item.assignedVendorId !== user.id) {
        return NextResponse.json({ error: 'Forbidden: Task assigned to another vendor' }, { status: 403 });
      }
      if (!item.assignedVendorId) {
        const lowerName = (item.productName || '').toLowerCase();
        const roleTag = appRole.replace('VENDOR_', '').toLowerCase();
        const matchesRole =
          (roleTag === 'florist' && (lowerName.includes('flor') || lowerName.includes('flower') || lowerName.includes('rose') || lowerName.includes('bouquet'))) ||
          (roleTag === 'photo' && lowerName.includes('photo')) ||
          (roleTag === 'acrylic' && (lowerName.includes('acrylic') || lowerName.includes('topper')));
        if (!matchesRole) {
          return NextResponse.json({ error: 'Forbidden: Item does not match vendor specialty' }, { status: 403 });
        }
      }
    }

    // Idempotency guard: if this vendor (or staff) already transitioned this item to the target state, return 200 cleanly
    if (item.status === orderItemStatus && (isStaff || !item.assignedVendorId || item.assignedVendorId === user.id)) {
      return NextResponse.json({ success: true, idempotent: true, data: item });
    }

    const allowedItemSources: Record<string, OrderItemStatus[]> = {
      ACCEPTED: ['PENDING', 'WAITING_FOR_CHEF'],
      MAKING: ['CHEF_ACCEPTED'],
      READY_FOR_PICKUP: ['CHEF_ACCEPTED', 'MAKING', 'DECORATING', 'QC_PENDING', 'QC_PASSED'],
    };
    const allowedFrom = allowedItemSources[action] || [];
    if (!allowedFrom.includes(item.status)) {
      return NextResponse.json(
        { error: `Invalid state transition: cannot perform ${action} from status ${item.status}` },
        { status: 409 }
      );
    }

    const updated = await prisma.$transaction(async (tx) => {
      const updateResult = await tx.orderItem.updateMany({
        where: {
          id: params.id,
          status: item.status,
          ...(isStaff ? {} : { OR: [{ assignedVendorId: null }, { assignedVendorId: user.id }] })
        },
        data: {
          status: orderItemStatus,
          ...(!isStaff && !item.assignedVendorId ? { assignedVendorId: user.id } : {})
        }
      });

      if (updateResult.count === 0) {
        return null;
      }

      const u = await tx.orderItem.findUnique({ where: { id: params.id } });

      // Keep matching VendorTask rows in sync with OrderItem updates so Chef "Mark Ready" is never deadlocked
      const inferredVendorRole = appRole.startsWith('VENDOR_')
        ? appRole
        : ((item.productName || '').toLowerCase().includes('florist') || (item.productName || '').toLowerCase().includes('flower') || (item.productName || '').toLowerCase().includes('bouquet')
            ? 'VENDOR_FLORIST'
            : (item.productName || '').toLowerCase().includes('photo') || (item.productName || '').toLowerCase().includes('print')
            ? 'VENDOR_PHOTO'
            : (item.productName || '').toLowerCase().includes('acrylic') || (item.productName || '').toLowerCase().includes('topper')
            ? 'VENDOR_ACRYLIC'
            : null);
      const shortVendorType = inferredVendorRole ? inferredVendorRole.replace('VENDOR_', '').toLowerCase() : null;
      const vendorTypeVariants = inferredVendorRole
        ? [inferredVendorRole, shortVendorType!, inferredVendorRole.replace('VENDOR_', '')]
        : [];

      const vendorTaskOr: any[] = [];
      if (!isStaff) {
        vendorTaskOr.push({ vendorId: user.id });
      } else if (item.assignedVendorId) {
        vendorTaskOr.push({ vendorId: item.assignedVendorId });
      }
      if (vendorTypeVariants.length > 0) {
        vendorTaskOr.push({ vendorType: { in: vendorTypeVariants } });
      }

      if (vendorTaskOr.length > 0) {
        await tx.vendorTask.updateMany({
          where: {
            orderId: item.orderId,
            OR: vendorTaskOr,
          },
          data: {
            status: nextStatus,
            ...(!isStaff ? { vendorId: user.id } : {}),
          },
        });
      }

      // Persist uploaded finished deliverable proof photo into OrderItemMedia so chefs & drivers can view it
      if (safeMediaUrl) {
        await tx.orderItemMedia.create({
          data: {
            orderItemId: item.id,
            type: 'PRODUCTION',
            url: safeMediaUrl,
          },
        });
      }

      await TimelineService.create({
        orderId: item.orderId,
        orderItemId: item.id,
        action: timelineAction,
        note: timelineNote,
        actorId: user.id,
        role: appRole || user.role,
        status: item.order.status,
        nextState: item.order.status
      }, tx as any);

      return u;
    });

    if (!updated) {
      return NextResponse.json(
        { error: 'Conflict: Task was already claimed or updated by another user' },
        { status: 409 }
      );
    }

    // When vendor marks READY_FOR_PICKUP, notify delivery staff in the background so vendor UI responds instantly
    if (action === 'READY_FOR_PICKUP') {
      runAfterResponse(async () => {
        try {
          const { toBranchId } = await import('@/lib/branches');
          const targetCanonBranch = item.order.branchId ? toBranchId(item.order.branchId) : null;
          const allDrivers = await prisma.user.findMany({
            where: { role: 'DELIVERY', status: 'ACTIVE' },
            select: { id: true, branchId: true, deliveryScope: true },
          });
          const deliveryUsers = allDrivers.filter((d) => {
            if (!targetCanonBranch) return true;
            const scope = (d.deliveryScope || '').trim();
            const scopeUpper = scope.toUpperCase();
            if (scopeUpper === 'ALL_BRANCHES' || scopeUpper === 'GLOBAL' || (!d.branchId && !scope)) return true;
            if (scope.includes(',')) {
              return scope.split(',').some((s) => s.trim() && toBranchId(s.trim()) === targetCanonBranch);
            }
            if (scope && toBranchId(scope) === targetCanonBranch) return true;
            return Boolean(d.branchId && toBranchId(d.branchId) === targetCanonBranch);
          });
          if (deliveryUsers.length > 0) {
            const branchName = item.order.branch?.name || 'the branch';
            const productName = item.productName || 'vendor item';
            const { PushNotificationService } = await import('@/services/notifications/PushNotificationService');
            await PushNotificationService.sendToUsers(
              deliveryUsers.map(d => d.id),
              {
                title: `📦 Vendor Pickup Ready!`,
                body: `${user.name || 'A vendor'} has ${productName} ready for pickup → deliver to ${branchName}. Check Driver Dashboard.`,
                url: '/driver',
                tag: `vendor-pickup-${item.id}`,
              }
            );

            await Promise.allSettled(
              deliveryUsers.map((driver) =>
                prisma.inAppNotification.create({
                  data: {
                    eventId: `vendor-ready-${item.id}-${driver.id}`,
                    userId: driver.id,
                    title: `📦 Vendor Ready for Pickup`,
                    message: `${user.name || 'Vendor'} has "${productName}" ready. Collect and deliver to ${branchName}.`,
                    priority: 'HIGH',
                    linkUrl: '/driver',
                  }
                })
              )
            );
          }
        } catch (notifErr) {
          console.warn('[vendor-task-ready] Push to drivers failed (non-fatal):', notifErr);
        }
      }, 'vendor-item-ready-notify-drivers');
    }

    return NextResponse.json({ success: true, data: updated });
  }

  // 2. If not found in OrderItem, try VendorTask table
  const vendorTask = await prisma.vendorTask.findUnique({
    where: { id: params.id },
    include: { order: { include: { branch: true } } }
  });

  if (vendorTask) {
    if (isStaff && appRole !== 'ADMIN') {
      if (!ctx.branchId || toBranchId(vendorTask.order.branchId) !== toBranchId(ctx.branchId)) {
        return NextResponse.json({ error: 'Forbidden: Order belongs to another branch' }, { status: 403 });
      }
    }
    if (!isStaff && vendorTask.vendorId && vendorTask.vendorId !== user.id) {
      return NextResponse.json({ error: 'Forbidden: Task assigned to another vendor' }, { status: 403 });
    }
    if (!isStaff && !vendorTask.vendorId && vendorTask.vendorType) {
      const normVt = vendorTask.vendorType.trim().toUpperCase();
      const expectedRole = normVt.startsWith('VENDOR_') ? normVt : `VENDOR_${normVt}`;
      if (expectedRole !== appRole) {
        return NextResponse.json({ error: 'Forbidden: Task belongs to a different vendor type' }, { status: 403 });
      }
    }

    const currentTaskStatus = (vendorTask.status || '').toUpperCase();
    // Idempotency guard: if this vendor (or staff) already moved the task to the target state, return 200 cleanly
    const targetUpper = nextStatus.toUpperCase();
    const isAlreadyInTarget =
      currentTaskStatus === targetUpper ||
      (action === 'MAKING' && ['IN_PRODUCTION', 'IN_PROGRESS', 'MAKING'].includes(currentTaskStatus)) ||
      (action === 'READY_FOR_PICKUP' && ['READY', 'READY_FOR_PICKUP', 'COMPLETED', 'DELIVERED'].includes(currentTaskStatus));
    if (isAlreadyInTarget && (isStaff || !vendorTask.vendorId || vendorTask.vendorId === user.id)) {
      return NextResponse.json({ success: true, idempotent: true, data: vendorTask });
    }

    const allowedVendorTaskSources: Record<string, string[]> = {
      ACCEPTED: ['PENDING', 'ASSIGNED'],
      MAKING: ['ACCEPTED'],
      READY_FOR_PICKUP: ['ACCEPTED', 'IN_PRODUCTION', 'IN_PROGRESS', 'MAKING'],
    };
    const allowedFrom = allowedVendorTaskSources[action] || [];
    if (!allowedFrom.includes(currentTaskStatus)) {
      return NextResponse.json(
        { error: `Invalid state transition: cannot perform ${action} from status ${vendorTask.status}` },
        { status: 409 }
      );
    }

    const updatedTask = await prisma.$transaction(async (tx) => {
      const existingNotes =
        vendorTask.notes && typeof vendorTask.notes === 'object' && !Array.isArray(vendorTask.notes)
          ? (vendorTask.notes as Record<string, any>)
          : {};
      const nextNotes = safeMediaUrl
        ? { ...existingNotes, proofMediaUrl: safeMediaUrl }
        : undefined;

      const updateResult = await tx.vendorTask.updateMany({
        where: {
          id: params.id,
          status: vendorTask.status,
          ...(isStaff ? {} : { OR: [{ vendorId: null }, { vendorId: user.id }] })
        },
        data: {
          status: nextStatus,
          vendorId: vendorTask.vendorId || user.id,
          ...(nextNotes ? { notes: nextNotes as any } : {}),
        }
      });

      if (updateResult.count === 0) {
        return null;
      }

      const vt = await tx.vendorTask.findUnique({ where: { id: params.id } });

      await TimelineService.create({
        orderId: vendorTask.orderId,
        action: timelineAction,
        note: timelineNote,
        actorId: user.id,
        role: appRole || user.role,
        status: vendorTask.order.status,
        nextState: vendorTask.order.status
      }, tx as any);

      return vt;
    });

    if (!updatedTask) {
      return NextResponse.json(
        { error: 'Conflict: Task was already claimed or updated by another user' },
        { status: 409 }
      );
    }

    // Notify drivers in the background when VendorTask is marked ready so vendor UI responds instantly
    if (action === 'READY_FOR_PICKUP') {
      runAfterResponse(async () => {
        try {
          const { toBranchId } = await import('@/lib/branches');
          const targetCanonBranch = vendorTask.order.branchId ? toBranchId(vendorTask.order.branchId) : null;
          const allDrivers = await prisma.user.findMany({
            where: { role: 'DELIVERY', status: 'ACTIVE' },
            select: { id: true, branchId: true, deliveryScope: true },
          });
          const deliveryUsers = allDrivers.filter((d) => {
            if (!targetCanonBranch) return true;
            const scope = (d.deliveryScope || '').trim();
            const scopeUpper = scope.toUpperCase();
            if (scopeUpper === 'ALL_BRANCHES' || scopeUpper === 'GLOBAL' || (!d.branchId && !scope)) return true;
            if (scope.includes(',')) {
              return scope.split(',').some((s) => s.trim() && toBranchId(s.trim()) === targetCanonBranch);
            }
            if (scope && toBranchId(scope) === targetCanonBranch) return true;
            return Boolean(d.branchId && toBranchId(d.branchId) === targetCanonBranch);
          });
          if (deliveryUsers.length > 0) {
            const branchName = vendorTask.order.branch?.name || 'the branch';
            const { PushNotificationService } = await import('@/services/notifications/PushNotificationService');
            await PushNotificationService.sendToUsers(
              deliveryUsers.map(d => d.id),
              {
                title: `📦 Vendor Pickup Ready!`,
                body: `${user.name || 'A vendor'} is ready. Collect from vendor → deliver to ${branchName}. Check Driver Dashboard.`,
                url: '/driver',
                tag: `vendor-pickup-vt-${vendorTask.id}`,
              }
            );
            await Promise.allSettled(
              deliveryUsers.map((driver) =>
                prisma.inAppNotification.create({
                  data: {
                    eventId: `vendor-pickup-vt-${vendorTask.id}-${driver.id}`,
                    userId: driver.id,
                    title: `📦 Vendor Ready for Pickup`,
                    message: `${user.name || 'Vendor'} has "${vendorTask.vendorType || 'vendor item'}" ready. Collect and deliver to ${branchName}.`,
                    priority: 'HIGH',
                    linkUrl: '/driver',
                  }
                })
              )
            );
          }
        } catch (notifErr) {
          console.warn('[vendor-task-ready] Push to drivers failed (non-fatal):', notifErr);
        }
      }, 'vendor-item-ready-notify-drivers');
    }

    return NextResponse.json({ success: true, data: updatedTask });
  }

  return NextResponse.json({ error: 'Task not found' }, { status: 404 });
});
