import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { TimelineEventType, OrderStatus, OrderItemStatus } from '@prisma/client'
import { TimelineService } from '@/services/TimelineService'
import { toBranchId } from '@/lib/branches'

function sanitizeMediaUrls(urls: unknown): string[] {
  if (!Array.isArray(urls)) return [];
  return urls
    .filter((u): u is string => typeof u === 'string')
    .map(u => u.trim())
    .filter(u => u.startsWith('https://') || u.startsWith('http://') || (u.startsWith('/') && !u.startsWith('//')));
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth()
    const role = (session?.user as any)?.role?.toUpperCase()
    if (!session || !session.user || !['ADMIN', 'MANAGER', 'SALESPERSON'].includes(role)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id } = await context.params
    let updates: any
    try {
      updates = await req.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }
    
    const existingOrder = await prisma.order.findUnique({ 
      where: { id },
      include: { customer: true, items: { include: { media: true } } }
    })
    
    if (!existingOrder) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 })
    }

    // Branch isolation: non-Admin staff can only edit orders belonging to their assigned branch
    const userBranchId = (session.user as any)?.branchId as string | undefined
    if (role !== 'ADMIN' && userBranchId && toBranchId(existingOrder.branchId) !== toBranchId(userBranchId)) {
      return NextResponse.json({ error: 'Forbidden: Order belongs to another branch' }, { status: 403 })
    }

    // Allow ADMIN, MANAGER, and SALESPERSON to edit any order (including reverting accidentally completed/delivered orders)
    const ALLOWED_STATUS_VALUES = new Set<string>(Object.values(OrderStatus));
    let requestedNextStatus: OrderStatus | undefined = undefined;
    if (updates.status !== undefined && updates.status !== null && String(updates.status).trim() !== '') {
      const normStatus = String(updates.status).trim().toUpperCase();
      if (!ALLOWED_STATUS_VALUES.has(normStatus)) {
        return NextResponse.json({ error: `Invalid order status: ${updates.status}` }, { status: 400 });
      }
      if (normStatus !== existingOrder.status) {
        requestedNextStatus = normStatus as OrderStatus;
      }
    }

    // Validate & normalize customerPhone if provided
    let normalizedCustomerPhone: string | undefined = undefined;
    if (updates.customerPhone !== undefined) {
      if (typeof updates.customerPhone !== 'string' && typeof updates.customerPhone !== 'number') {
        return NextResponse.json({ error: 'Invalid 10-digit phone number' }, { status: 400 });
      }
      const digits = String(updates.customerPhone).replace(/\D/g, '');
      const normalized = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
      if (!/^\d{10}$/.test(normalized)) {
        return NextResponse.json({ error: 'Invalid 10-digit phone number' }, { status: 400 });
      }
      normalizedCustomerPhone = normalized;
    }

    // Determine what changed for the Audit Log
    const changes: any = {}
    
    if (requestedNextStatus) {
      changes.status = { old: existingOrder.status, new: requestedNextStatus };
    }

    if (updates.customerInstructions !== undefined && updates.customerInstructions !== existingOrder.customerNotes) {
      changes.customerNotes = { old: existingOrder.customerNotes, new: updates.customerInstructions }
    }
    
    if (updates.timeTarget !== undefined && updates.timeTarget !== null) {
      if (new Date(updates.timeTarget).getTime() !== new Date(existingOrder.targetDate).getTime()) {
        changes.targetDate = { old: existingOrder.targetDate, new: new Date(updates.timeTarget) }
      }
    }

    if (updates.deliveryType !== undefined) {
      const nextDeliveryType = String(updates.deliveryType).toUpperCase();
      if ((nextDeliveryType === 'PICKUP' || nextDeliveryType === 'DELIVERY') && nextDeliveryType !== existingOrder.deliveryType) {
        changes.deliveryType = { old: existingOrder.deliveryType, new: nextDeliveryType };
      }
    }

    if (updates.deliveryAddress !== undefined && updates.deliveryAddress !== existingOrder.deliveryAddress) {
      changes.deliveryAddress = { old: existingOrder.deliveryAddress, new: updates.deliveryAddress };
    }

    // Process Customer Details
    if (updates.customerName !== undefined || normalizedCustomerPhone !== undefined) {
      if (existingOrder.customer) {
        let nameChanged = false;
        let phoneChanged = false;
        if (updates.customerName !== undefined && updates.customerName !== existingOrder.customer.name) {
          changes.customerName = { old: existingOrder.customer.name, new: updates.customerName };
          nameChanged = true;
        }
        if (normalizedCustomerPhone !== undefined && normalizedCustomerPhone !== existingOrder.customer.phone) {
          changes.customerPhone = { old: existingOrder.customer.phone, new: normalizedCustomerPhone };
          phoneChanged = true;
        }
        
        if (nameChanged || phoneChanged) {
          const newName = updates.customerName !== undefined ? updates.customerName : existingOrder.customer.name;
          const newPhone = normalizedCustomerPhone !== undefined ? normalizedCustomerPhone : existingOrder.customer.phone;
          
          // Before updating customer, ensure phone doesn't conflict
          if (phoneChanged) {
            const existingCustomerPhone = await prisma.customer.findUnique({ where: { phone: newPhone } });
            if (existingCustomerPhone && existingCustomerPhone.id !== existingOrder.customerId) {
              return NextResponse.json({ error: 'Phone number is already associated with another customer' }, { status: 409 });
            }
          }
          
          await prisma.customer.update({
            where: { id: existingOrder.customerId },
            data: { name: newName, phone: newPhone }
          });
        }
      }
    }

    // Process Items (weight, flavor, messageOnCake, quantity, notes, productName + media)
    if (updates.items && Array.isArray(updates.items)) {
      for (const updatedItem of updates.items) {
        if (!updatedItem.id) continue;
        const existingItem = existingOrder.items.find(i => i.id === updatedItem.id);
        if (existingItem) {
          const itemUpdateData: Record<string, any> = {};

          if (updatedItem.weight !== undefined) {
            const rawW = String(updatedItem.weight).trim().toLowerCase();
            let parsedWeight: number | null = null;
            if (rawW === '' || rawW === '0') {
              parsedWeight = 0;
            } else if (rawW.includes('g') && !rawW.includes('kg')) {
              const g = parseFloat(rawW);
              if (Number.isFinite(g) && g >= 0) parsedWeight = g / 1000;
            } else {
              const kg = parseFloat(rawW);
              if (Number.isFinite(kg) && kg >= 0) parsedWeight = kg;
            }
            if (parsedWeight !== null && parsedWeight !== Number(existingItem.weight || 0)) {
              itemUpdateData.weight = parsedWeight;
              changes[`item_${existingItem.id}_weight`] = { old: existingItem.weight, new: parsedWeight };
            }
          }

          if (updatedItem.flavor !== undefined && updatedItem.flavor !== (existingItem.flavor || '')) {
            itemUpdateData.flavor = updatedItem.flavor || null;
            changes[`item_${existingItem.id}_flavor`] = { old: existingItem.flavor, new: updatedItem.flavor };
          }

          if (updatedItem.messageOnCake !== undefined && updatedItem.messageOnCake !== (existingItem.messageOnCake || '')) {
            itemUpdateData.messageOnCake = updatedItem.messageOnCake || null;
            changes[`item_${existingItem.id}_messageOnCake`] = { old: existingItem.messageOnCake, new: updatedItem.messageOnCake };
          }

          if (updatedItem.notes !== undefined && updatedItem.notes !== (existingItem.notes || '')) {
            itemUpdateData.notes = updatedItem.notes || null;
            changes[`item_${existingItem.id}_notes`] = { old: existingItem.notes, new: updatedItem.notes };
          }

          if (updatedItem.qty !== undefined || updatedItem.quantity !== undefined) {
            const nextQty = Number(updatedItem.qty ?? updatedItem.quantity);
            if (Number.isFinite(nextQty) && nextQty >= 1 && nextQty !== existingItem.quantity) {
              itemUpdateData.quantity = Math.floor(nextQty);
              changes[`item_${existingItem.id}_quantity`] = { old: existingItem.quantity, new: Math.floor(nextQty) };
            }
          }

          if (updatedItem.productName !== undefined || updatedItem.name !== undefined) {
            const nextName = String(updatedItem.productName ?? updatedItem.name).trim();
            if (nextName && nextName !== existingItem.productName) {
              itemUpdateData.productName = nextName;
              changes[`item_${existingItem.id}_productName`] = { old: existingItem.productName, new: nextName };
            }
          }

          if (Object.keys(itemUpdateData).length > 0) {
            await prisma.orderItem.update({
              where: { id: existingItem.id },
              data: itemUpdateData,
            });
          }

          // Check for referenceImages
          const existingRefs = existingItem.media.filter(m => m.type === 'REFERENCE').map(m => m.url);
          const newRefs = sanitizeMediaUrls(updatedItem.referenceImages);
          if (updatedItem.referenceImages !== undefined && JSON.stringify(existingRefs) !== JSON.stringify(newRefs)) {
             changes[`item_${updatedItem.id}_referenceImages`] = { old: existingRefs, new: newRefs };
             await prisma.orderItemMedia.deleteMany({
               where: { orderItemId: existingItem.id, type: 'REFERENCE' }
             });
             if (newRefs.length > 0) {
               await prisma.orderItemMedia.createMany({
                 data: newRefs.map((url: string) => ({
                   orderItemId: existingItem.id,
                   type: 'REFERENCE',
                   url
                 }))
               });
             }
          }
          
          // Check for printImages (Stored as PRODUCTION)
          const existingPrints = existingItem.media.filter(m => m.type === 'PRODUCTION').map(m => m.url);
          const newPrints = sanitizeMediaUrls(updatedItem.printImages);
          if (updatedItem.printImages !== undefined && JSON.stringify(existingPrints) !== JSON.stringify(newPrints)) {
             changes[`item_${updatedItem.id}_printImages`] = { old: existingPrints, new: newPrints };
             await prisma.orderItemMedia.deleteMany({
               where: { orderItemId: existingItem.id, type: 'PRODUCTION' }
             });
             if (newPrints.length > 0) {
               await prisma.orderItemMedia.createMany({
                 data: newPrints.map((url: string) => ({
                   orderItemId: existingItem.id,
                   type: 'PRODUCTION',
                   url
                 }))
               });
             }
          }
        }
      }
    }

    // Only Admin or Manager can modify order financial totals during edit
    // (Salesperson may also set initial quote pricing while order is still in QUOTE_DRAFT or QUOTE_SENT)
    const requestedTotal = updates.totalAmount !== undefined ? updates.totalAmount : updates.grandTotal;
    const requestedSubtotal = updates.subtotal !== undefined ? updates.subtotal : requestedTotal;
    const isQuoteStage = existingOrder.status === 'QUOTE_DRAFT' || existingOrder.status === 'QUOTE_SENT';
    const canEditFinancials = ['ADMIN', 'MANAGER'].includes(role) || (role === 'SALESPERSON' && isQuoteStage);

    if ((requestedTotal !== undefined || requestedSubtotal !== undefined) && !canEditFinancials) {
      return NextResponse.json(
        { error: 'Forbidden: Only Admin or Manager can modify order pricing totals' },
        { status: 403 }
      );
    }

    const newTotal = requestedTotal !== undefined ? Number(requestedTotal) : undefined;
    const newSubtotal = requestedSubtotal !== undefined ? Number(requestedSubtotal) : undefined;

    if ((newTotal !== undefined && (!Number.isFinite(newTotal) || newTotal < 0)) ||
        (newSubtotal !== undefined && (!Number.isFinite(newSubtotal) || newSubtotal < 0))) {
      return NextResponse.json({ error: 'Invalid order total or subtotal' }, { status: 400 });
    }

    const statusSideEffects: Record<string, any> = {};
    if (requestedNextStatus) {
      statusSideEffects.status = requestedNextStatus;
      if (requestedNextStatus === 'WAITING_FOR_CHEF' || requestedNextStatus === 'NEW') {
        statusSideEffects.chefId = null;
        statusSideEffects.driverId = null;
      } else if (requestedNextStatus === 'PENDING_ASSIGNMENT' || requestedNextStatus === 'READY_FOR_PICKUP') {
        statusSideEffects.driverId = null;
      }
    }

    const updatedOrder = await prisma.order.update({
      where: { id },
      data: {
        ...statusSideEffects,
        customerNotes: updates.customerInstructions !== undefined ? updates.customerInstructions : undefined,
        targetDate: updates.timeTarget !== undefined && updates.timeTarget !== null ? new Date(updates.timeTarget) : undefined,
        deliveryType:
          updates.deliveryType && ['PICKUP', 'DELIVERY'].includes(String(updates.deliveryType).toUpperCase())
            ? (String(updates.deliveryType).toUpperCase() as any)
            : undefined,
        deliveryAddress: updates.deliveryAddress !== undefined ? updates.deliveryAddress : undefined,
        subtotal: newSubtotal !== undefined ? newSubtotal : undefined,
        totalAmount: newTotal !== undefined ? newTotal : undefined,
      }
    })

    // Sync main (non-vendor) order item statuses when order stage is manually changed
    if (requestedNextStatus) {
      const itemStatusMap: Partial<Record<OrderStatus, OrderItemStatus>> = {
        NEW: 'PENDING',
        WAITING_FOR_CHEF: 'WAITING_FOR_CHEF',
        CHEF_ACCEPTED: 'CHEF_ACCEPTED',
        MAKING: 'MAKING',
        DECORATING: 'DECORATING',
        READY_FOR_PICKUP: 'READY_FOR_PICKUP',
        PENDING_ASSIGNMENT: 'READY_FOR_PICKUP',
        ASSIGNED_TO_DRIVER: 'READY_FOR_PICKUP',
        PICKED_UP: 'READY_FOR_PICKUP',
        ON_THE_WAY: 'READY_FOR_PICKUP',
        DELIVERED: 'DELIVERED',
        COMPLETED: 'DELIVERED',
        CANCELLED: 'CANCELLED',
      };
      const syncedItemStatus = itemStatusMap[requestedNextStatus];
      if (syncedItemStatus) {
        await prisma.orderItem.updateMany({
          where: { orderId: id, parentItemId: null },
          data: {
            status: syncedItemStatus,
            ...(requestedNextStatus === 'WAITING_FOR_CHEF' || requestedNextStatus === 'NEW'
              ? { assignedChefId: null }
              : {}),
          },
        });
      }
    }

    if (newSubtotal !== undefined) {
      await prisma.orderItem.updateMany({
        where: { orderId: id },
        data: { price: newSubtotal }
      });
    }

    // Create Audit Log
    if (Object.keys(changes).length > 0) {
      await prisma.auditLog.create({
        data: {
          actorId: session.user.id,
          action: 'UPDATE',
          tableName: 'Order',
          recordId: id,
          oldValue: Object.fromEntries(Object.entries(changes).map(([k, v]: any) => [k, v.old])),
          newValue: Object.fromEntries(Object.entries(changes).map(([k, v]: any) => [k, v.new])),
          reason: updates.editReason || 'Salesperson edit'
        }
      })

      // Create Timeline Entry
      await TimelineService.create({
        orderId: id,
        status: existingOrder.status,
        nextState: updatedOrder.status,
        eventType: TimelineEventType.SYSTEM_ACTION,
        action: requestedNextStatus ? 'STATUS_OVERRIDE' : 'ORDER_EDITED',
        note: requestedNextStatus
          ? `Order status changed from ${existingOrder.status} to ${requestedNextStatus} by ${session.user.name}.`
          : `Order details edited by ${session.user.name}.`,
        actorId: session.user.id,
        role: session.user.role,
      })
    }

    return NextResponse.json({ success: true, order: updatedOrder })

  } catch (error: any) {
    console.error('Order Edit Error:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
