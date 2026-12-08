import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { TimelineEventType } from '@prisma/client'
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

    const lockedStatuses = ['CHEF_ACCEPTED','MAKING','DECORATING','READY_FOR_PICKUP','PENDING_ASSIGNMENT','ASSIGNED_TO_DRIVER','PICKED_UP','ON_THE_WAY','DELIVERED','COMPLETED','CANCELLED'];
    if (lockedStatuses.includes(existingOrder.status)) {
      return NextResponse.json({ error: 'Order is locked and cannot be edited. A chef has already accepted it.' }, { status: 400 })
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
    
    if (updates.customerInstructions !== undefined && updates.customerInstructions !== existingOrder.customerNotes) {
      changes.customerNotes = { old: existingOrder.customerNotes, new: updates.customerInstructions }
    }
    
    if (updates.timeTarget !== undefined && updates.timeTarget !== null) {
      if (new Date(updates.timeTarget).getTime() !== new Date(existingOrder.targetDate).getTime()) {
        changes.targetDate = { old: existingOrder.targetDate, new: new Date(updates.timeTarget) }
      }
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

    // Process Items Media
    if (updates.items && Array.isArray(updates.items)) {
      for (const updatedItem of updates.items) {
        if (!updatedItem.id) continue;
        const existingItem = existingOrder.items.find(i => i.id === updatedItem.id);
        if (existingItem) {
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

    const updatedOrder = await prisma.order.update({
      where: { id },
      data: {
        customerNotes: updates.customerInstructions !== undefined ? updates.customerInstructions : undefined,
        targetDate: updates.timeTarget !== undefined && updates.timeTarget !== null ? new Date(updates.timeTarget) : undefined,
        subtotal: newSubtotal !== undefined ? newSubtotal : undefined,
        totalAmount: newTotal !== undefined ? newTotal : undefined,
      }
    })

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
        status: updatedOrder.status,
        nextState: updatedOrder.status,
        eventType: TimelineEventType.SYSTEM_ACTION,
        action: 'ORDER_EDITED',
        note: `Order details edited by ${session.user.name}.`,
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
