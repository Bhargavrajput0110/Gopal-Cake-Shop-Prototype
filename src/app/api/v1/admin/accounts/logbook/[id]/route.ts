import { NextResponse } from 'next/server';
import { withApiHandler } from '@/lib/withApiHandler';
import { prisma } from '@/lib/prisma';
import { PaymentMethod } from '@prisma/client';
import { reversePurchaseItemsFromInventory } from '@/lib/inventory/purchaseBillSync';

export const DELETE = withApiHandler(async (ctx) => {
  const { appRole, params, user } = ctx;
  if (appRole !== 'ADMIN') {
    return NextResponse.json({ error: 'Only admins can reverse logbook entries' }, { status: 403 });
  }

  const { id } = params;
  if (!id) {
    return NextResponse.json({ error: 'Entry ID is required' }, { status: 400 });
  }

  try {
    await prisma.$transaction(async (tx) => {
      const entry = await tx.retailerLedgerEntry.findUnique({
        where: { id },
      });

      if (!entry) {
        throw new Error('Entry not found');
      }

      const reversalRef = `REV-${entry.id}`;
      const existingReversal = await tx.retailerLedgerEntry.findFirst({
        where: { retailerId: entry.retailerId, referenceNo: reversalRef },
        select: { id: true },
      });
      if (existingReversal) {
        throw new Error('ALREADY_REVERSED');
      }

      const retailer = await tx.retailer.findUnique({
        where: { id: entry.retailerId },
      });

      let newBalance = retailer ? Number(retailer.currentBalance) : 0;
      const amt = Number(entry.amount);
      // Reverse: BILLING & ADJUSTMENT added to balance, PAYMENT & RETURN subtracted from balance
      const reverseDelta =
        entry.type === 'BILLING' || entry.type === 'ADJUSTMENT' ? -amt : amt;

      if (retailer) {
        newBalance = Number(retailer.currentBalance) + reverseDelta;
        await tx.retailer.update({
          where: { id: retailer.id },
          data: {
            currentBalance: newBalance,
          },
        });
      }

      if (entry.inventorySynced && entry.purchaseItems) {
        await reversePurchaseItemsFromInventory(tx, entry.purchaseItems);
      }

      // CA Audit Immutability: write an immutable reversing ADJUSTMENT voucher instead of hard-deleting
      await tx.retailerLedgerEntry.create({
        data: {
          retailerId: entry.retailerId,
          date: new Date(),
          type: 'ADJUSTMENT',
          amount: reverseDelta,
          paymentMethod: entry.paymentMethod || PaymentMethod.CASH,
          referenceNo: reversalRef,
          description: `Reversal of ${entry.type} (${entry.referenceNo || entry.id})${entry.description ? ` — ${entry.description}` : ''}`,
          balanceAfter: newBalance,
          createdById: user?.id || null,
          inventoryBranchId: entry.inventoryBranchId,
          inventorySynced: false,
        },
      });
    });
  } catch (err: any) {
    if (err?.message === 'ALREADY_REVERSED') {
      return NextResponse.json({ error: 'This ledger entry has already been reversed.' }, { status: 409 });
    }
    if (err?.message === 'Entry not found') {
      return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
    }
    throw err;
  }

  return NextResponse.json({
    success: true,
    message: 'Reversal voucher recorded and retailer balance restored (immutable audit trail preserved)',
  });
});

export const PATCH = withApiHandler(async (ctx) => {
  const { appRole, params, req, user } = ctx;
  if (!appRole || !['ADMIN', 'MANAGER'].includes(appRole)) {
    return NextResponse.json({ error: 'Only Admin or Manager can edit Khata logbook entries' }, { status: 403 });
  }

  const { id } = params;
  const body = await req.json();

  const existing = await prisma.retailerLedgerEntry.findUnique({ where: { id } });
  if (!existing) {
    return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
  }

  const dataToUpdate: any = {};
  if (body.referenceNo !== undefined) dataToUpdate.referenceNo = body.referenceNo?.trim() || null;
  if (body.description !== undefined) dataToUpdate.description = body.description?.trim() || null;
  if (body.paymentMethod !== undefined) dataToUpdate.paymentMethod = body.paymentMethod as PaymentMethod;

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.retailerLedgerEntry.update({
      where: { id },
      data: dataToUpdate,
    });
    await tx.auditLog.create({
      data: {
        actorId: user?.id || null,
        action: 'UPDATE_KHATA_ENTRY',
        tableName: 'RetailerLedgerEntry',
        recordId: id,
        oldValue: {
          referenceNo: existing.referenceNo,
          description: existing.description,
          paymentMethod: existing.paymentMethod,
        },
        newValue: dataToUpdate,
      },
    });
    return row;
  });

  return NextResponse.json({
    success: true,
    data: updated,
  });
});
