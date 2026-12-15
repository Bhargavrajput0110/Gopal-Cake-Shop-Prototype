import { prisma } from '@/lib/prisma';
import { NotificationType, NotificationStatus } from '@prisma/client';
import { OrderNotificationService } from '@/services/notifications/OrderNotificationService';

export class NotificationAdapter {
  static async sendPaymentSuccess(orderId: string, customerId: string) {
    const [customer, order] = await Promise.all([
      prisma.customer.findUnique({ where: { id: customerId } }),
      prisma.order.findUnique({
        where: { id: orderId },
        select: { id: true, orderNumber: true, branchId: true, status: true },
      }),
    ]);

    if (order) {
      const staffAction =
        order.status === 'NEW'
          ? 'order-created'
          : order.status === 'WAITING_FOR_CHEF'
            ? 'approve'
            : 'payment-received';
      await OrderNotificationService.notify({
        action: staffAction,
        orderId: order.id,
        orderNumber: order.orderNumber,
        branchId: order.branchId,
      });
    }

    if (!customer?.phone) return;

    await prisma.notificationLog.create({
      data: {
        orderId,
        recipient: customer.phone,
        channel: NotificationType.WHATSAPP,
        templateName: 'payment_success',
        status: NotificationStatus.PENDING
      }
    });
  }

  static async sendPaymentFailed(orderId: string, customerId: string) {
    const [customer, order] = await Promise.all([
      prisma.customer.findUnique({ where: { id: customerId } }),
      prisma.order.findUnique({
        where: { id: orderId },
        select: { id: true, orderNumber: true, branchId: true },
      }),
    ]);

    if (order) {
      await OrderNotificationService.notify({
        action: 'payment-failed',
        orderId: order.id,
        orderNumber: order.orderNumber,
        branchId: order.branchId,
      });
    }

    if (!customer?.phone) return;

    await prisma.notificationLog.create({
      data: {
        orderId,
        recipient: customer.phone,
        channel: NotificationType.WHATSAPP,
        templateName: 'payment_failed',
        status: NotificationStatus.PENDING
      }
    });
  }

  static async sendRefundProcessed(orderId: string, customerId: string) {
    const customer = await prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer?.phone) return;

    await prisma.notificationLog.create({
      data: {
        orderId,
        recipient: customer.phone,
        channel: NotificationType.WHATSAPP,
        templateName: 'refund_processed',
        status: NotificationStatus.PENDING
      }
    });
  }

  static async notifyBranchManagers(branchId: string, templateName: string, payload: any) {
    // Stub for notifying branch managers. 
    // Usually this would query users for the branch and send them a system notification or email.
    // For now, we will just log it.
    await prisma.notificationLog.create({
      data: {
        orderId: payload.orderId || 'system',
        recipient: `branch-${branchId}-managers`,
        channel: NotificationType.PUSH,
        templateName: templateName,
        status: NotificationStatus.PENDING
      }
    });
  }
}
