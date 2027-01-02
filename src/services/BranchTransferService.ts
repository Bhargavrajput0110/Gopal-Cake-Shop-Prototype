import { PrismaClient, Prisma, TransferStatus, TimelineEventType, OrderStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { toBranchId, BRANCHES } from '@/lib/branches';
import { TimelineService } from './TimelineService';
import { OrderTransitionService } from './OrderTransitionService';
import { outboxProcessor } from './event-bus/OutboxProcessor';
import { registerSubscribers } from './event-bus/EventSubscribers';
import { OrderNotificationService } from './notifications/OrderNotificationService';
import { runAfterResponse } from '@/lib/backgroundTask';

async function resolveDbBranchId(rawBranch: string, tx: any): Promise<string> {
  const canonical = toBranchId(rawBranch);
  const branchObj = BRANCHES.find((b: any) => b.id === canonical);
  const aliases = branchObj
    ? Array.from(new Set([canonical, rawBranch, branchObj.shortName, branchObj.displayName, ...branchObj.aliases]))
    : Array.from(new Set([canonical, rawBranch]));

  const orConditions: any[] = [
    { id: { in: aliases } },
    { code: { in: aliases.map(a => a.toUpperCase()) } },
    { name: { in: aliases } },
    { name: { contains: canonical, mode: 'insensitive' } },
  ];

  // Only match Warasiya spelling variants when the requested branch is actually Warasiya!
  if (canonical === 'varasiya') {
    orConditions.push(
      { name: { contains: 'Warasiya', mode: 'insensitive' } },
      { name: { contains: 'Varasiya', mode: 'insensitive' } },
      { name: { contains: 'Warashiya', mode: 'insensitive' } },
    );
  }

  const found = await tx.branch.findFirst({
    where: { OR: orConditions }
  });
  if (found) return found.id;

  const byId = await tx.branch.findUnique({ where: { id: rawBranch } });
  if (byId) return byId.id;

  const first = await tx.branch.findFirst();
  return first ? first.id : canonical;
}

async function resolveValidUserId(userId: string | undefined | null, tx: any): Promise<string> {
  if (userId) {
    const userExists = await tx.user.findUnique({ where: { id: userId } });
    if (userExists) return userExists.id;
  }
  const staffUser = await tx.user.findFirst({ where: { role: { in: ['ADMIN', 'MANAGER', 'SALESPERSON'] } } });
  if (staffUser) return staffUser.id;
  const anyUser = await tx.user.findFirst();
  return anyUser ? anyUser.id : 'system-user';
}

export class BranchTransferService {
  /**
   * Request a transfer from one branch to another.
   * Can only be performed by the source branch.
   */
  static async requestTransfer(params: {
    orderId: string;
    fromBranchId: string;
    toBranchId: string;
    requestedBy: string;
    reason?: string;
    notes?: string;
    newTargetDate?: Date | string;
    isAdmin?: boolean;
  }) {
    return prisma.$transaction(async (tx) => {
      // Validate order existence
      const order = await tx.order.findUnique({
        where: { id: params.orderId },
        select: { branchId: true, status: true, orderNumber: true, targetDate: true }
      });
      if (!order) throw new Error('Order not found');

      if (!params.isAdmin) {
        if (!params.fromBranchId || toBranchId(order.branchId) !== toBranchId(params.fromBranchId)) {
          throw new Error('FORBIDDEN');
        }
      }

      if (toBranchId(params.fromBranchId || order.branchId) === toBranchId(params.toBranchId)) {
        const err: any = new Error('Source and destination branches must be different');
        err.status = 400;
        err.code = 'VALIDATION_ERROR';
        throw err;
      }

      // Check if there are any active transfers
      const activeTransfer = await tx.branchTransfer.findFirst({
        where: {
          orderId: params.orderId,
          status: { in: ['PENDING', 'IN_TRANSIT'] }
        }
      });
      if (activeTransfer) {
        if (activeTransfer.status === 'PENDING') {
          // Auto-cancel the pending transfer if a new one is requested
          await tx.branchTransfer.update({
            where: { id: activeTransfer.id },
            data: { 
              status: 'REJECTED', 
              notes: activeTransfer.notes ? `${activeTransfer.notes}\n[Auto-cancelled: superseded by new transfer]` : '[Auto-cancelled: superseded by new transfer]'
            }
          });
        } else {
          throw new Error('An active transfer is currently IN_TRANSIT. Wait for the driver to arrive before transferring again.');
        }
      }

      // Resolve valid foreign keys for Branch and User tables in DB
      const canonicalFromBranch = await resolveDbBranchId(params.fromBranchId || order.branchId, tx);
      const canonicalToBranch = await resolveDbBranchId(params.toBranchId, tx);

      const validUserId = await resolveValidUserId(params.requestedBy, tx);

      // Direct instant swap: no Accept/Reject step — immediately active at destination branch & kitchen
      const transfer = await tx.branchTransfer.create({
        data: {
          orderId: params.orderId,
          fromBranchId: canonicalFromBranch,
          toBranchId: canonicalToBranch,
          status: 'ACCEPTED',
          requestedBy: validUserId,
          respondedBy: validUserId,
          transferReason: params.reason,
          notes: params.notes,
        }
      });

      // Prepare order update: immediately move branchId to destination so receiving sales & kitchen see it right away
      const orderUpdateData: any = { branchId: canonicalToBranch };

      // Update Order Target Date if requested and valid
      if (params.newTargetDate) {
        const newDate = new Date(params.newTargetDate);
        if (isNaN(newDate.getTime())) {
          throw new Error('Invalid target date provided.');
        }
        
        // Only update targetDate if date actually changed (difference > 60 seconds)
        if (!order.targetDate || Math.abs(newDate.getTime() - new Date(order.targetDate).getTime()) > 60000) {
          orderUpdateData.targetDate = newDate;
          
          await tx.auditLog.create({
            data: {
              actorId: validUserId,
              action: 'ORDER_TARGET_DATE_UPDATED',
              tableName: 'Order',
              recordId: params.orderId,
              oldValue: { targetDate: order.targetDate },
              newValue: { targetDate: newDate }
            }
          });
        }
      }

      await tx.order.update({
        where: { id: params.orderId },
        data: orderUpdateData,
      });

      await TimelineService.create({
        orderId: params.orderId,
        actorId: validUserId,
        action: `Swapped directly to branch ${canonicalToBranch}`,
        status: order.status,
        nextState: order.status,
        eventType: 'TRANSFER_ACCEPTED',
        branchId: canonicalToBranch,
        reasonCode: params.reason,
        note: params.notes
      }, tx);

      // Create Audit Log
      await tx.auditLog.create({
        data: {
          actorId: validUserId,
          action: 'TRANSFER_REQUESTED',
          tableName: 'BranchTransfer',
          recordId: transfer.id,
          newValue: transfer as any
        }
      });

      return { transfer, orderNumber: order.orderNumber, toBranchId: canonicalToBranch };
    }).then(({ transfer, orderNumber, toBranchId }) => {
      runAfterResponse(
        () =>
          OrderNotificationService.notify({
            action: 'transfer-request',
            orderId: params.orderId,
            orderNumber,
            branchId: toBranchId,
            actorId: params.requestedBy,
          }),
        `transfer-request-${params.orderId}`
      );
      return transfer;
    });
  }

  /**
   * Accept an incoming transfer request.
   * Can only be performed by the target branch.
   */
  static async acceptTransfer(params: {
    transferId: string;
    branchId: string; // The branch accepting it (target)
    respondedBy: string;
    notes?: string;
    role?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const transfer = await tx.branchTransfer.findUnique({ where: { id: params.transferId }, include: { order: true } });
      if (!transfer) throw new Error('Transfer not found');
      const isAdmin = params.role?.toUpperCase() === 'ADMIN';
      if (!isAdmin && toBranchId(transfer.toBranchId) !== toBranchId(params.branchId)) {
        throw new Error('Only the target branch can accept a transfer.');
      }
      if (transfer.status !== 'PENDING') throw new Error(`Cannot accept transfer in status ${transfer.status}`);

      const validUserId = await resolveValidUserId(params.respondedBy, tx);

      const updated = await tx.branchTransfer.update({
        where: { id: params.transferId },
        data: {
          status: 'ACCEPTED',
          respondedBy: validUserId,
          notes: params.notes ? `${transfer.notes || ''}\n[Accept]: ${params.notes}` : transfer.notes
        }
      });

      // Transfer Operational Ownership immediately to target branch (e.g. Uma) so chefs & delivery see it
      await tx.order.update({
        where: { id: transfer.orderId },
        data: {
          branchId: transfer.toBranchId
        }
      });

      await TimelineService.create({
        orderId: transfer.orderId,
        actorId: validUserId,
        action: `Transfer request accepted. Order ownership transferred to ${transfer.toBranchId}`,
        status: transfer.order.status,
        nextState: transfer.order.status,
        eventType: 'TRANSFER_ACCEPTED',
        branchId: transfer.toBranchId,
        note: params.notes
      }, tx);

      return updated;
    });
  }

  /**
   * Reject an incoming transfer request.
   * Can only be performed by the target branch.
   */
  static async rejectTransfer(params: {
    transferId: string;
    branchId: string; // The branch rejecting it (target)
    respondedBy: string;
    notes: string; // Mandatory for rejection
    role?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const transfer = await tx.branchTransfer.findUnique({ where: { id: params.transferId }, include: { order: true } });
      if (!transfer) throw new Error('Transfer not found');
      const isAdmin = params.role?.toUpperCase() === 'ADMIN';
      if (!isAdmin && toBranchId(transfer.toBranchId) !== toBranchId(params.branchId)) {
        throw new Error('Only the target branch can reject a transfer.');
      }
      if (transfer.status !== 'PENDING') throw new Error(`Cannot reject transfer in status ${transfer.status}`);

      const validUserId = await resolveValidUserId(params.respondedBy, tx);

      const updated = await tx.branchTransfer.update({
        where: { id: params.transferId },
        data: {
          status: 'REJECTED',
          respondedBy: validUserId,
          notes: params.notes ? `${transfer.notes || ''}\n[Reject]: ${params.notes}` : transfer.notes
        }
      });

      await TimelineService.create({
        orderId: transfer.orderId,
        actorId: validUserId,
        action: `Transfer request rejected`,
        status: transfer.order.status,
        nextState: transfer.order.status,
        eventType: 'TRANSFER_REJECTED',
        branchId: transfer.toBranchId,
        note: params.notes
      }, tx);

      return updated;
    });
  }

  /**
   * Dispatch the transfer (mark as IN_TRANSIT).
   * Can only be performed by the source branch.
   */
  static async dispatchTransfer(params: {
    transferId: string;
    branchId: string; // Source branch
    dispatchedBy: string;
    transportedBy?: string;
    notes?: string;
    newTargetDate?: Date | string;
    role?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const transfer = await tx.branchTransfer.findUnique({ where: { id: params.transferId }, include: { order: true } });
      if (!transfer) throw new Error('Transfer not found');
      const isAdmin = params.role?.toUpperCase() === 'ADMIN';
      if (!isAdmin && toBranchId(transfer.fromBranchId) !== toBranchId(params.branchId)) {
        throw new Error('Only the source branch can dispatch a transfer.');
      }
      if (transfer.status !== 'ACCEPTED') throw new Error(`Cannot dispatch transfer in status ${transfer.status}. Must be ACCEPTED first.`);

      const validUserId = await resolveValidUserId(params.dispatchedBy, tx);

      const updated = await tx.branchTransfer.update({
        where: { id: params.transferId },
        data: {
          status: 'IN_TRANSIT',
          transportedBy: params.transportedBy,
          notes: params.notes ? `${transfer.notes || ''}\n[Dispatch]: ${params.notes}` : transfer.notes
        }
      });

      await TimelineService.create({
        orderId: transfer.orderId,
        actorId: validUserId,
        action: `Transfer dispatched (In Transit)`,
        status: transfer.order.status,
        nextState: transfer.order.status,
        eventType: 'TRANSFER_DISPATCHED',
        branchId: transfer.fromBranchId,
        note: params.notes
      }, tx);

      return updated;
    });
  }

  /**
   * Receive the transfer (mark as RECEIVED).
   * Can only be performed by the target branch.
   * This is the moment Operational Ownership transfers.
   */
  static async receiveTransfer(params: {
    transferId: string;
    branchId: string; // Target branch
    receivedBy: string;
    notes?: string;
    role?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const transfer = await tx.branchTransfer.findUnique({ where: { id: params.transferId }, include: { order: true } });
      if (!transfer) throw new Error('Transfer not found');
      const isAdmin = params.role?.toUpperCase() === 'ADMIN';
      if (!isAdmin && toBranchId(transfer.toBranchId) !== toBranchId(params.branchId)) {
        throw new Error('Only the target branch can receive a transfer.');
      }
      if (transfer.status !== 'IN_TRANSIT') throw new Error(`Cannot receive transfer in status ${transfer.status}. Must be IN_TRANSIT first.`);

      const validUserId = await resolveValidUserId(params.receivedBy, tx);

      // 1. Update transfer status
      const updated = await tx.branchTransfer.update({
        where: { id: params.transferId },
        data: {
          status: 'RECEIVED',
          receivedAt: new Date(),
          notes: params.notes ? `${transfer.notes || ''}\n[Receive]: ${params.notes}` : transfer.notes
        }
      });

      // 2. Transfer Operational Ownership
      const updatedOrder = await tx.order.update({
        where: { id: transfer.orderId },
        data: {
          branchId: transfer.toBranchId
        }
      });

      // 2b. Cascade Operational Ownership to associated InventoryUnits
      await tx.inventoryUnit.updateMany({
        where: { soldOrderId: transfer.orderId },
        data: { branchId: transfer.toBranchId }
      });

      // 3. Timeline event (which triggers outbox notification)
      await TimelineService.create({
        orderId: transfer.orderId,
        actorId: validUserId,
        action: `Transfer physically received. Ownership updated to ${transfer.toBranchId}`,
        status: updatedOrder.status,
        nextState: updatedOrder.status,
        eventType: 'TRANSFER_RECEIVED',
        branchId: transfer.toBranchId,
        note: params.notes
      }, tx);

      // 4. Audit ownership change
      await tx.auditLog.create({
        data: {
          actorId: validUserId,
          action: 'OWNERSHIP_TRANSFERRED',
          tableName: 'Order',
          recordId: transfer.orderId,
          oldValue: { branchId: transfer.fromBranchId },
          newValue: { branchId: transfer.toBranchId }
        }
      });

      return { updated, orderId: transfer.orderId, orderStatus: updatedOrder.status, orderDeliveryType: updatedOrder.deliveryType };
    }).then(async ({ updated, orderId, orderStatus, orderDeliveryType }) => {
      // 5. If order is READY_FOR_PICKUP and this is a PICKUP order, auto-fire customer WhatsApp notification.
      //    The OrderTransitionService.transitionState('ready') has a special re-notification path:
      //    when action='ready' and currentState=READY_FOR_PICKUP, it skips the status update but
      //    still fires the WhatsApp outbox event — now at the CORRECT final pickup branch.
      if (orderStatus === 'READY_FOR_PICKUP' && (orderDeliveryType?.toUpperCase() === 'PICKUP')) {
        try {
          await OrderTransitionService.transitionState({
            orderId,
            action: 'ready' as any,
            actorId: params.receivedBy,
            appRole: (params.role?.toUpperCase() || 'SALESPERSON') as any,
            branchId: params.branchId,
            note: 'Auto-notification: Cake arrived at final pickup branch via inter-branch transfer. Customer notified for pickup.'
          });
          // Kick off outbox so notification sends in background
          try {
            registerSubscribers();
            outboxProcessor.poll().catch((e: any) => console.error('[BranchTransferService] Background outbox poll failed after transfer receive:', e?.message));
          } catch (e: any) {
            console.error('[BranchTransferService] Outbox trigger failed:', e?.message);
          }
          console.log(`[BranchTransferService] Auto-fired customer WhatsApp for order ${orderId} after transfer received at ${params.branchId}.`);
        } catch (e: any) {
          // Non-fatal — log and continue. Transfer is still marked RECEIVED successfully.
          console.error(`[BranchTransferService] Failed to auto-notify customer after transfer receive for order ${orderId}:`, e?.message);
        }
      }
      return updated;
    });
  }

  /**
   * Report in-transit discrepancy / damage for items transferred between branches.
   * Marks units as DAMAGED with transit handling damage reason and adjusts batch quantities.
   */
  static async reportDiscrepancy(params: {
    transferId: string;
    branchId: string;
    reportedBy: string;
    damagedBarcodes: string[];
    damageReason?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const transfer = await tx.branchTransfer.findUnique({ where: { id: params.transferId } });
      if (!transfer) throw new Error('Transfer not found');

      const validUserId = await resolveValidUserId(params.reportedBy, tx);
      const now = new Date();
      const updatedUnits: any[] = [];

      for (const barcode of params.damagedBarcodes) {
        const clean = barcode.trim().toUpperCase();
        const unit = await tx.inventoryUnit.findUnique({ where: { barcode: clean } });
        if (unit) {
          const updated = await tx.inventoryUnit.update({
            where: { id: unit.id },
            data: {
              status: 'DAMAGED',
              damagedAt: now,
              damageReason: params.damageReason || 'Transit Handling Damage'
            }
          });

          await tx.inventoryBatch.update({
            where: { id: unit.batchId },
            data: {
              damagedQty: { increment: 1 },
              closingQty: { decrement: 1 }
            }
          });

          updatedUnits.push(updated);
        }
      }

      await tx.auditLog.create({
        data: {
          actorId: validUserId,
          action: 'DISCREPANCY_REPORTED',
          tableName: 'BranchTransfer',
          recordId: params.transferId,
          oldValue: { damagedCount: 0 },
          newValue: { damagedCount: updatedUnits.length, barcodes: params.damagedBarcodes }
        }
      });

      return {
        transferId: params.transferId,
        damagedCount: updatedUnits.length,
        units: updatedUnits
      };
    });
  }
}
