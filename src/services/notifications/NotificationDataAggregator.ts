/**
 * NotificationDataAggregator — V4 Architecture
 *
 * Performs a single, comprehensive database fetch for a given order
 * and returns the canonical OrderNotificationData DTO.
 *
 * Every WhatsApp template consumes fields from this DTO.
 * No template-specific DB queries are permitted outside this aggregator.
 */

import { prisma } from '@/lib/prisma';
import { LoggerService } from '@/services/LoggerService';
import { FinancialService } from '@/services/FinancialService';
import { getBranchPhone, toBranchShortName } from '@/lib/branches';
import { isPieceOrNonWeightItem, formatItemWeight } from '@/lib/itemUtils';

// ─── Canonical DTO ────────────────────────────────────────────────────────────

export interface OrderNotificationData {
  customer: {
    name: string;
    phone: string;
  };
  order: {
    displayId: string;       // orderNumber (human-readable)
    date: string;            // formatted "DD MMM YYYY"
    /**
     * Comma-separated item summary. No newlines (Meta API restriction).
     * e.g. "1x Chocolate Truffle - 1kg, 2x Venom Cake - 2kg"
     */
    items: string;
  };
  customization: {
    messageOnCake: string;             // "None" when empty
    specialInstructions: string;       // "None" when empty
    /**
     * Natural language reference description:
     *   "Design Reference Attached"  — when referenceImages is non-empty
     *   "No Design Reference"        — when empty
     */
    referenceDescription: string;
    media: {
      productImages: string[];         // Product thumbnail URLs from catalog
      referenceImages: string[];       // Customer-uploaded reference/design images
    };
  };
  payment: {
    total: string;                     // Formatted integer string, e.g. "1500"
    amountPaid: string;                // Sum of all SUCCESS payments
    balanceDue: string;                // total - amountPaid
    paymentMethod: string;             // e.g. "RAZORPAY", "CASH"
    /**
     * Single inline string (no newlines — Meta API restriction):
     *   "Paid in Full"           — when balanceDue == 0
     *   "Balance Due: Rs. 1000" — when balanceDue > 0
     */
    paymentSummary: string;
  };
  fulfillment: {
    type: 'DELIVERY' | 'PICKUP';
    deliveryAddress?: string;
    deliveryDateTime?: string;
    estimatedArrival?: string;
    storeName?: string;
    storeAddress?: string;
    pickupDateTime?: string;
  };
  /**
   * Internal metadata used by WhatsAppTemplateService to pick template variant.
   * Never sent to the customer.
   */
  _meta: {
    /** Resolved from referenceImages[0] ?? productImages[0] — undefined if none */
    selectedImageUrl?: string;
    selectedImageType?: 'REFERENCE' | 'PRODUCT';
    /** Branch phone for POS/SALES orders */
    branchPhone?: string;
    /** Branch short name for POS/SALES orders */
    branchShortName?: string;
    /** Owner contact (Rishi Bhai) */
    ownerPhone: string;
    /** Order source — used to decide whether to show contact info */
    orderSource: string;
  };
}

// ─── Aggregator ───────────────────────────────────────────────────────────────

export class NotificationDataAggregator {
  /**
   * Fetch all order data required for WhatsApp notifications in a single query.
   * Returns null if the order or customer is not found.
   */
  static async build(orderId: string): Promise<OrderNotificationData | undefined> {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
        branch: true,
        items: {
          include: {
            product: {
              select: {
                thumbnail: true,
                mediumImage: true,
                categoryId: true,
                category: { select: { slug: true, name: true } },
              },
            },
            media: true,  // OrderItemMedia — includes REFERENCE type images
          },
        },
        ledgerEntries: {
          where: { status: 'SUCCESS' },
        },
        payments: {
          where: { status: 'SUCCESS' },
        },
      },
    });

    if (!order || !order.customer) {
      LoggerService.warn(`[NotificationDataAggregator] Order ${orderId} or customer not found`);
      return undefined;
    }

    // ── Customer ─────────────────────────────────────────────────────────────
    const customer = {
      name: order.customer.name || 'Customer',
      phone: order.customer.phone || '',
    };

    // ── Order display ─────────────────────────────────────────────────────────
    const date = order.createdAt.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    }); // "27 Aug 2026"

    const items = order.items
      .filter((item) => !item.parentItemId) // Exclude internal vendor child items (ACRYLIC, FLORIST, PHOTO)
      .map((item) => {
        const parts: string[] = [`${item.quantity}x ${item.productName}`];
        const isNonWeight = isPieceOrNonWeightItem({
          productName: item.productName,
          variant: item.variant,
          weight: item.weight,
          categoryId: item.product?.categoryId,
          category: item.product?.category,
        });

        if (!isNonWeight) {
          const weightStr = formatItemWeight(item);
          if (weightStr) parts.push(weightStr);
          if (item.flavor && item.flavor !== 'Regular') {
            parts.push(`(${item.flavor})`);
          }
        }

        if (item.variant && !['Piece', 'Unit', '1 Bouquet'].includes(item.variant) && !item.variant.toLowerCase().includes('bouquet')) {
          parts.push(item.variant);
        }
        return parts.join(' - ');
      })
      .join(', ');

    // ── Media ─────────────────────────────────────────────────────────────────
    const referenceImages: string[] = [];
    const secondaryMediaImages: string[] = [];
    const productImages: string[] = [];

    for (const item of order.items) {
      // 1. Custom cake uploaded reference images first (OrderItemMedia type = REFERENCE)
      for (const m of item.media) {
        if (m.type === 'REFERENCE' && m.url) {
          referenceImages.push(m.url);
        } else if (m.url && !secondaryMediaImages.includes(m.url)) {
          // 2. Any other uploaded custom cake media (e.g. PRINT / photo cake image)
          secondaryMediaImages.push(m.url);
        }
      }
      // 3. Design / custom item image or catalog product thumbnail
      const imgUrl = item.designImageUrl || item.image || item.product?.thumbnail || item.product?.mediumImage;
      if (imgUrl && !productImages.includes(imgUrl)) {
        productImages.push(imgUrl);
      }
    }

    const referenceDescription =
      referenceImages.length > 0 ? 'Design Reference Attached' : 'No Design Reference';

    // Priority: custom cake uploaded reference image -> other uploaded cake media -> design/product image -> shop logo fallback
    const rawAppUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://gopalcakeshop.com').replace(/\/+$/, '');
    const defaultBrandImageUrl = `${rawAppUrl}/logo.png`;
    const candidateImageUrl = referenceImages[0] ?? secondaryMediaImages[0] ?? productImages[0] ?? defaultBrandImageUrl;
    const selectedImageUrl = candidateImageUrl.startsWith('/')
      ? `${rawAppUrl}${candidateImageUrl}`
      : candidateImageUrl;
    const selectedImageType = (referenceImages[0] || secondaryMediaImages[0])
      ? 'REFERENCE'
      : 'PRODUCT';

    // ── Payment ───────────────────────────────────────────────────────────────
    const summary = await FinancialService.calculateFinancialSummary(order);
    const totalNum = summary.totalAmount;
    const paidNum = summary.paidAmount;
    const balanceNum = summary.outstandingAmount;

    const total = Math.round(totalNum).toString();
    const amountPaid = Math.round(paidNum).toString();
    const balanceDue = Math.round(balanceNum).toString();
    const paymentMethod =
      order.ledgerEntries[0]?.method?.toString() || order.payments[0]?.method?.toString() || 'CASH';

    const paymentSummary =
      balanceNum === 0
        ? 'Paid in Full'
        : `Balance Due: Rs. ${balanceDue}`;

    // ── Fulfillment ───────────────────────────────────────────────────────────
    const targetDateFormatted = order.targetDate
      ? order.targetDate.toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
          timeZone: 'Asia/Kolkata', // Vercel runs UTC — force IST for customer-facing times
        })
      : 'To be confirmed';

    const fulfillment: OrderNotificationData['fulfillment'] =
      order.deliveryType === 'DELIVERY'
        ? {
            type: 'DELIVERY',
            deliveryAddress: order.deliveryAddress || 'Address not provided',
            deliveryDateTime: targetDateFormatted,
            estimatedArrival: targetDateFormatted,
          }
        : {
            type: 'PICKUP',
            storeName: order.branch.name,
            storeAddress: order.branch.address,
            pickupDateTime: targetDateFormatted,
          };

    // Collect customer special instructions from order.customerNotes and parent item notes (e.g. "Make it dark blue").
    // Child items (parentItemId !== null) are internal vendor components and are excluded.
    const parentItemNotes = order.items
      .filter((i) => !i.parentItemId && i.notes && i.notes.trim())
      .map((i) => i.notes!.trim());

    const combinedNotes: string[] = [];
    if (order.customerNotes && order.customerNotes.trim()) {
      combinedNotes.push(order.customerNotes.trim());
    }
    for (const note of parentItemNotes) {
      if (!combinedNotes.includes(note)) {
        combinedNotes.push(note);
      }
    }

    const allNotes = combinedNotes.join(', ');

    return {
      customer,
      order: {
        displayId: order.orderNumber,
        date,
        items,
      },
      customization: {
        messageOnCake: order.items.map(i => i.messageOnCake).filter(Boolean).join(', ') || 'None',
        specialInstructions: allNotes || 'None',
        referenceDescription,
        media: { productImages, referenceImages },
      },
      payment: {
        total,
        amountPaid,
        balanceDue,
        paymentMethod,
        paymentSummary,
      },
      fulfillment,
      _meta: {
        selectedImageUrl,
        selectedImageType: selectedImageType as 'REFERENCE' | 'PRODUCT' | undefined,
        branchPhone: getBranchPhone(order.branchId),
        branchShortName: toBranchShortName(order.branchId),
        ownerPhone: '+91 97126 32132',
        orderSource: order.source || 'WEBSITE',
      },
    };
  }
}
