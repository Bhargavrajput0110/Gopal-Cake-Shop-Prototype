/**
 * NotificationService — V4 Architecture
 *
 * Entry point called by EventSubscribers when a TIMELINE_CREATED outbox event fires.
 * Reads the NotificationMatrix for the triggering action, then dispatches each rule.
 *
 * For WHATSAPP channel: builds the canonical OrderNotificationData DTO via
 * NotificationDataAggregator before calling NotificationDispatcher.
 *
 * The existing EventSubscribers → NotificationService.handleTimelineEvent() call
 * chain is preserved — only the internals of this service have changed.
 */

import { prisma } from '@/lib/prisma';
import { toBranchId } from '@/lib/branches';
import { LoggerService } from '@/services/LoggerService';
import { NotificationMatrix } from './NotificationMatrix';
import { NotificationDispatcher } from './NotificationDispatcher';
import { NotificationDataAggregator } from './NotificationDataAggregator';

export class NotificationService {
  /**
   * Main entry point for TIMELINE_CREATED events from the Outbox.
   * Called by EventSubscribers with the full timeline payload.
   *
   * The `eventId` comes from the Outbox row — it is the Timeline.id,
   * guaranteeing deterministic idempotency keys.
   */
  static async handleTimelineEvent(payload: any, eventId: string) {
    const { action, orderId, actorId, branchId, nextState } = payload;

    let effectiveAction = action;
    if (action === 'DRIVER_UPDATE' || action === 'DRIVER_STATUS_UPDATE') {
      if (nextState === 'ON_THE_WAY' || nextState === 'OUT_FOR_DELIVERY') {
        effectiveAction = 'on-the-way';
      } else if (nextState === 'DELIVERED') {
        effectiveAction = 'deliver';
      } else if (nextState === 'FAILED_DELIVERY') {
        effectiveAction = 'fail-delivery';
      }
    }

    const rules = NotificationMatrix[effectiveAction] || NotificationMatrix[action];
    if (!rules || rules.length === 0) {
      LoggerService.info(`[NotificationService] No rules for action: ${action} (effective: ${effectiveAction})`);
      return;
    }

    // Determine if any rule needs WhatsApp (requires full DTO build)
    const hasWhatsAppRule = rules.some((r) => r.channel === 'WHATSAPP');

    // Build canonical DTO once — only if WhatsApp is needed
    let orderData: import('./NotificationDataAggregator').OrderNotificationData | undefined;
    if (hasWhatsAppRule && orderId) {
      const built = await NotificationDataAggregator.build(orderId);
      orderData = built ?? undefined;
      if (!orderData) {
        LoggerService.warn(`[NotificationService] Could not build notification data for order ${orderId}. Skipping WhatsApp.`);
        // Still proceed with IN_APP rules
      }
    }

    // Ensure we have the orderNumber to avoid displaying raw CUIDs in push notifications
    let finalOrderNumber = payload.orderNumber;
    if (!finalOrderNumber && orderId) {
      const dbOrderQuick = await prisma.order.findUnique({
        where: { id: orderId },
        select: { orderNumber: true }
      });
      if (dbOrderQuick) finalOrderNumber = dbOrderQuick.orderNumber;
    }

    // Guard: skip WhatsApp entirely if DTO build failed
    let effectiveRules = orderData
      ? rules
      : rules.filter((r) => r.channel !== 'WHATSAPP');

    // Suppress customer WhatsApp notification for PICKUP orders if produced at Factory (Uma) or in Inter-Branch Transfer
    const isReadyAction =
      (typeof action === 'string' && action.toLowerCase().includes('ready')) ||
      (typeof effectiveAction === 'string' && effectiveAction.toLowerCase().includes('ready')) ||
      nextState === 'READY_FOR_PICKUP';

    if (isReadyAction && orderId) {
      const dbOrder = await prisma.order.findUnique({
        where: { id: orderId },
        select: { id: true, orderNumber: true, branchId: true, deliveryType: true }
      });

      if (dbOrder && (dbOrder.deliveryType?.toUpperCase() === 'PICKUP')) {
        const canonicalBranch = toBranchId(dbOrder.branchId);

        const activeTransfer = await prisma.branchTransfer.findFirst({
          where: {
            OR: [
              { orderId: dbOrder.id },
              { orderId: dbOrder.orderNumber }
            ],
            status: { in: ['PENDING', 'ACCEPTED', 'IN_TRANSIT'] }
          }
        });

        // Do not suppress if this is an explicit store notification / re-notification
        const note = payload.note || '';
        const isExplicitStoreNotification = note.includes('Salesperson confirmed') || note.includes('arrived at final pickup branch');

        if (activeTransfer && !isExplicitStoreNotification) {
          LoggerService.info(`[NotificationService] Suppressing customer WhatsApp for order ${orderId} — activeTransfer: ${activeTransfer.id}`);
          effectiveRules = effectiveRules.filter((r) => !(r.recipientRole === 'CUSTOMER' && r.channel === 'WHATSAPP'));
        }
      }
    }

    // Suppress customer WhatsApp notification if order is only Instant Counter Bakes / small counter snacks
    if (orderId && effectiveRules.some((r) => r.recipientRole === 'CUSTOMER' && r.channel === 'WHATSAPP')) {
      const orderItems = await prisma.orderItem.findMany({
        where: { orderId },
        select: { productName: true, notes: true, product: { select: { categoryId: true, category: { select: { slug: true } } } } }
      });
      if (orderItems.length > 0) {
        const isCounterSnackOnly = orderItems.every(i => {
          const name = (i.productName || '').toLowerCase();
          const notes = (i.notes || '').toLowerCase();
          const catSlug = (i.product?.category?.slug || '').toLowerCase();
          return (
            i.product?.categoryId === 'cmuts899k0000ygu3pigymkyy' ||
            catSlug === 'hot-bakes' ||
            notes.includes('[hot_bake:') ||
            notes.includes('[brownie_tray_piece]') ||
            name.includes('puff') ||
            name.includes('pattie') ||
            name.includes('hot bake') ||
            name.includes('garlic bread') ||
            name.includes('brownie slice') ||
            name.includes('croissant') ||
            name.includes('ladi pav') ||
            name.includes('pastry')
          );
        });
        if (isCounterSnackOnly) {
          LoggerService.info(`[NotificationService] Suppressing customer WhatsApp for counter Instant Bake / snack order ${orderId}`);
          effectiveRules = effectiveRules.filter((r) => !(r.recipientRole === 'CUSTOMER' && r.channel === 'WHATSAPP'));
        }
      }
    }

    const errors: Error[] = [];

    for (const rule of effectiveRules) {
      try {
        let recipientId: string | undefined;
        let recipientPhone: string | undefined;
        const msg = `Order ${finalOrderNumber || orderId}: ${rule.templateName}`;

        if (rule.recipientRole === 'CUSTOMER' && orderData) {
          recipientPhone = orderData.customer.phone;
        }

        if (rule.recipientRole === 'DRIVER_ASSIGNEE') {
          // Driver ID is stored on the order after assignment
          if (payload.driverId) {
            recipientId = payload.driverId;
          } else {
            continue; // No driver to notify
          }
        }

        await NotificationDispatcher.dispatch({
          eventId,
          orderId,
          channel: rule.channel,
          recipientRole: rule.recipientRole,
          recipientId,
          recipientPhone,
          templateName: rule.templateName,
          message: msg,
          branchId: branchId || payload.branchId,
          orderData: rule.channel === 'WHATSAPP' ? orderData : undefined,
          eventTimestamp: payload.createdAt ? new Date(payload.createdAt) : new Date(),
        });
      } catch (err: any) {
        errors.push(err);
      }
    }

    if (errors.length > 0) {
      // Throw so OutboxProcessor marks this event as FAILED and retries
      throw new Error(
        `[NotificationService] Failed to dispatch some rules for event ${eventId}: ${errors.map((e) => e.message).join(', ')}`
      );
    }
  }
}
