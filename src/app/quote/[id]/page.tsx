import React from 'react';
import { prisma } from '@/lib/prisma';
import { notFound } from 'next/navigation';
import QuoteCheckoutClient from './QuoteCheckoutClient';
import { BranchService } from '@/services/BranchService';
import { SettingsService } from '@/services/SettingsService';

export const dynamic = 'force-dynamic';

export default async function QuotePage({ params }: { params: any }) {
  const { id } = await params; // orderNumber

  const order = await prisma.order.findFirst({
    where: {
      OR: [
        { orderNumber: id },
        { id: id }
      ]
    },
    include: {
      items: {
        include: { media: true }
      },
      customer: true
    }
  });

  if (!order || order.status === 'CANCELLED') {
    notFound();
  }

  // Determine if it's already paid by checking verified ledger payments
  const successfulPayments = await prisma.ledgerEntry.findMany({
    where: {
      orderId: order.id,
      type: 'PAYMENT',
      status: 'SUCCESS'
    }
  });
  const totalPaid = successfulPayments.reduce((acc, p) => acc + Number(p.amount), 0);
  const totalAmount = Number(order.totalAmount);
  const isPaid = (totalPaid >= totalAmount && totalAmount > 0) || order.status === 'COMPLETED';

  // Format data for the client component
  const isWalkInCustomer =
    !order.customer?.phone ||
    order.customer.phone === '9999999999' ||
    order.customer.name === 'Walk-in Customer';

  const [branches, defaultDeliveryStr] = await Promise.all([
    BranchService.listBranches(false),
    SettingsService.getSettingValueByKey('DELIVERY_CHARGE', '100'),
  ]);
  const defaultDeliveryCharge = Math.max(0, Number(defaultDeliveryStr) || 100);

  const quoteData = {
    orderNumber: order.orderNumber,
    branchId: order.branchId,
    branches: branches.map((b) => ({
      id: b.id,
      name: b.name,
      address: b.address,
    })),
    customerName: isWalkInCustomer ? '' : (order.customer?.name || 'Customer'),
    customerPhone: isWalkInCustomer ? '' : (order.customer?.phone || ''),
    isWalkInCustomer,
    totalAmount: Number(order.totalAmount),
    deliveryCharge: Number(order.deliveryCharge),
    defaultDeliveryCharge,
    deliveryDistanceKm: order.deliveryDistanceKm ? Number(order.deliveryDistanceKm) : 0,
    deliveryLatitude: order.deliveryLatitude ?? null,
    deliveryLongitude: order.deliveryLongitude ?? null,
    discount: Number(order.discount),
    subtotal: Number(order.subtotal),
    deliveryType: order.deliveryType,
    deliveryAddress: order.deliveryAddress || '',
    isPaid,
    items: order.items.map(item => ({
      id: item.id,
      name: item.designName || item.productName,
      price: Number(item.price),
      quantity: item.quantity,
      weight: item.weight,
      flavor: item.flavor,
      messageOnCake: item.messageOnCake,
      referenceImages: item.media?.map(m => m.url) || [],
      designImage: item.designImageUrl || item.image
    }))
  };

  return (
    <div className="min-h-screen bg-[#FDF7F0] font-sans selection:bg-[#8B1A4A] selection:text-white">
      <div className="max-w-2xl mx-auto p-4 sm:p-6 lg:p-8 pt-12">
        <header className="text-center mb-10">
          <h1 className="text-4xl font-black text-[#8B1A4A] font-serif tracking-tight mb-2">Gopal Cake Shop</h1>
          <p className="text-sm font-bold text-gray-500 tracking-[0.2em] uppercase">Custom Order Quote</p>
        </header>

        <QuoteCheckoutClient quote={quoteData} />
      </div>
    </div>
  );
}
