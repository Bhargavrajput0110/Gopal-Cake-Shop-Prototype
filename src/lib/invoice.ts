import { jsPDF } from 'jspdf';

export interface InvoiceItem {
  name: string;
  qty: number;
  weight?: string;
  flavor?: string;
  price: number;
  mrp?: number;
  discount?: number;
}

export interface InvoiceData {
  orderId: string;
  customerName: string;
  customerPhone?: string;
  deliveryType?: 'DELIVERY' | 'PICKUP' | string;
  deliveryAddress?: string;
  orderSource?: string;
  placedBy?: string;
  items: InvoiceItem[];
  subtotal: number;
  deliveryCharge?: number;
  discount?: number;
  grandTotal: number;
  advancePaid?: number;
  balanceDue?: number;
  gstin?: string;
  createdAt?: string;
  branchName?: string;
  status?: string;
  logoDataUrl?: string;
}

let cachedLogoDataUrl: string | null = null;

/**
 * Fetches `/logo.png` in the browser and caches it as a base64 PNG data URL
 * for embedding as a watermark on generated PDF invoices.
 */
export async function loadInvoiceLogoDataUrl(): Promise<string | undefined> {
  if (cachedLogoDataUrl) return cachedLogoDataUrl;
  if (typeof window === 'undefined') return undefined;
  try {
    const res = await fetch('/logo.png');
    if (!res.ok) return undefined;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read logo'));
      reader.readAsDataURL(blob);
    });
    if (dataUrl.startsWith('data:image/')) {
      cachedLogoDataUrl = dataUrl;
      return dataUrl;
    }
  } catch {
    // Non-fatal: invoice still generates cleanly without watermark if logo fetch fails
  }
  return undefined;
}

function drawLogoWatermark(doc: jsPDF, logoDataUrl?: string) {
  if (!logoDataUrl) return;
  try {
    const GState = (doc as any).GState;
    if (GState && typeof doc.setGState === 'function') {
      doc.saveGraphicsState();
      doc.setGState(new GState({ opacity: 0.09 }));
      // Centered watermark on A4 (210 x 297 mm)
      doc.addImage(logoDataUrl, 'PNG', 55, 98, 100, 100, undefined, 'FAST');
      doc.restoreGraphicsState();
    } else {
      doc.addImage(logoDataUrl, 'PNG', 55, 98, 100, 100, undefined, 'FAST');
    }
  } catch {
    // Ignore watermark rendering errors
  }
}

function formatPlacedBy(data: InvoiceData): string {
  if (data.placedBy && data.placedBy.trim()) return data.placedBy.trim();
  const src = (data.orderSource || '').toUpperCase().trim();
  if (!src) return 'Customer (Online)';
  if (src === 'WEBSITE') return 'Customer (Online)';
  if (src === 'POS') return 'Staff (POS)';
  if (src === 'ADMIN') return 'Staff (Admin)';
  if (src === 'SALES') return 'Staff (Sales)';
  return `Staff (${src})`;
}

function formatPhone(phone?: string): string | null {
  if (!phone || !phone.trim()) return null;
  const cleaned = phone.trim();
  if (cleaned.startsWith('+')) return cleaned;
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length === 10) return `+91 ${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+91 ${digits.slice(2)}`;
  return cleaned;
}

export async function generateInvoicePDFWithWatermark(data: InvoiceData): Promise<jsPDF> {
  const logoDataUrl = data.logoDataUrl || (await loadInvoiceLogoDataUrl());
  return generateInvoicePDF({ ...data, logoDataUrl });
}

export function generateInvoicePDF(data: InvoiceData): jsPDF {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  // Subtle centered logo watermark behind all invoice content
  drawLogoWatermark(doc, data.logoDataUrl);

  // Top Accent Header Line (Gold & Dark Brown)
  doc.setFillColor(62, 39, 35); // #3E2723
  doc.rect(0, 0, 210, 6, 'F');
  doc.setFillColor(197, 160, 89); // #C5A059
  doc.rect(0, 6, 210, 1.5, 'F');

  // Gopal Cake Shop branding
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(62, 39, 35); // Theme color (#3E2723)
  doc.text('GOPAL CAKE SHOP', 20, 24);

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(197, 160, 89); // Theme accent (#C5A059)
  doc.text('CRAFTING SWEET MOMENTS SINCE 1990', 20, 29);

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 100, 100);
  doc.text(`${data.branchName || 'Uma Char Rasta Branch'} • Vadodara, Gujarat`, 20, 34);
  doc.text(
    data.gstin
      ? `Ph: +91 97126 32132 | GSTIN: ${data.gstin}`
      : 'Ph: +91 97126 32132 | gopalcakeshop.com',
    20,
    39
  );

  // Title Box
  doc.setFontSize(16);
  doc.setFont('Helvetica', 'bold');
  doc.setTextColor(62, 39, 35);
  doc.text(data.gstin ? 'TAX INVOICE' : 'ORDER RECEIPT', 145, 24);

  doc.setFontSize(9);
  doc.setFont('Helvetica', 'normal');
  doc.setTextColor(120, 120, 120);
  doc.text('Original for Recipient', 145, 29);

  // Horizontal Divider Line
  doc.setDrawColor(220, 210, 195);
  doc.setLineWidth(0.4);
  doc.line(20, 44, 190, 44);

  // Invoice & Customer Details Block
  doc.setFontSize(9.5);
  doc.setFont('Helvetica', 'bold');
  doc.setTextColor(62, 39, 35);
  doc.text('INVOICE DETAILS', 20, 51);
  doc.text('CUSTOMER / BILL TO', 120, 51);

  doc.setFontSize(9);
  doc.setFont('Helvetica', 'normal');
  doc.setTextColor(70, 70, 70);

  const dateText = data.createdAt
    ? new Date(data.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

  doc.text(`Order No:  ${data.orderId}`, 20, 57);
  doc.text(`Date:         ${dateText}`, 20, 62);
  doc.text(`Status:      ${(data.status || 'CONFIRMED').replace(/_/g, ' ')}`, 20, 67);
  doc.text(`Placed By: ${formatPlacedBy(data)}`, 20, 72);

  // Customer Details (Right Column)
  let rightY = 57;
  doc.setFont('Helvetica', 'bold');
  doc.text(data.customerName || 'Valued Customer', 120, rightY);
  doc.setFont('Helvetica', 'normal');

  const formattedPhone = formatPhone(data.customerPhone);
  if (formattedPhone) {
    rightY += 5;
    doc.text(`Phone: ${formattedPhone}`, 120, rightY);
  }

  const normalizedType = (data.deliveryType || '').toUpperCase();
  const isDelivery =
    normalizedType === 'DELIVERY' ||
    (normalizedType !== 'PICKUP' && Boolean(data.deliveryCharge && data.deliveryCharge > 0));

  rightY += 5;
  doc.text(`Type: ${isDelivery ? 'Home Delivery' : 'Store Pickup'}`, 120, rightY);

  const trimmedAddr = (data.deliveryAddress || '').trim();
  const isPlaceholderPickupAddr = /^store pickup/i.test(trimmedAddr);
  if (isDelivery && trimmedAddr && !isPlaceholderPickupAddr) {
    rightY += 5;
    const splitAddr = doc.splitTextToSize(`Address: ${trimmedAddr}`, 70);
    doc.text(splitAddr, 120, rightY);
    rightY += (splitAddr.length - 1) * 4.5;
  }

  // Items Header Table (dynamically positioned below details so long addresses never overlap)
  const hasMrpPricing = data.items.some((it) => (it.mrp !== undefined && it.mrp > 0) || (it.discount !== undefined && it.discount > 0));
  let y = Math.max(82, rightY + 8);
  doc.setFillColor(62, 39, 35);
  doc.rect(20, y, 170, 8, 'F');
  
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255);
  if (hasMrpPricing) {
    doc.text('ITEM DESCRIPTION', 23, y + 5.5);
    doc.text('QTY', 102, y + 5.5);
    doc.text('MRP', 115, y + 5.5);
    doc.text('SELLING', 134, y + 5.5);
    doc.text('DISC', 155, y + 5.5);
    doc.text('TOTAL', 174, y + 5.5);
  } else {
    doc.text('ITEM DESCRIPTION', 24, y + 5.5);
    doc.text('FLAVOR', 85, y + 5.5);
    doc.text('WEIGHT', 115, y + 5.5);
    doc.text('QTY', 140, y + 5.5);
    doc.text('PRICE', 155, y + 5.5);
    doc.text('TOTAL', 175, y + 5.5);
  }

  y += 8;

  // Item List
  doc.setFont('Helvetica', 'normal');
  doc.setTextColor(50, 50, 50);

  let computedTotalMrp = 0;
  let computedItemDiscount = 0;

  data.items.forEach((item, index) => {
    y += 8;
    // Check page overflow
    if (y > 260) {
      doc.addPage();
      drawLogoWatermark(doc, data.logoDataUrl);
      y = 20;
    }

    // Alternating Row Background
    if (index % 2 === 0) {
      doc.setFillColor(252, 250, 246);
      doc.rect(20, y - 5.5, 170, 7.5, 'F');
    }

    const itemTotal = item.price * item.qty;
    const itemMrp = item.mrp && item.mrp > 0 ? item.mrp : item.price;
    const itemDiscPerUnit = item.discount && item.discount > 0
      ? item.discount
      : (itemMrp > item.price ? Number((itemMrp - item.price).toFixed(2)) : 0);
    const lineDisc = itemDiscPerUnit * item.qty;
    computedTotalMrp += itemMrp * item.qty;
    computedItemDiscount += lineDisc;

    if (hasMrpPricing) {
      doc.text(item.name.substring(0, 42), 23, y);
      doc.text(item.qty.toString(), 102, y);
      doc.text(`Rs.${itemMrp.toFixed(0)}`, 115, y);
      doc.text(`Rs.${item.price.toFixed(0)}`, 134, y);
      if (lineDisc > 0) {
        doc.setTextColor(21, 128, 61);
        doc.text(`-Rs.${lineDisc.toFixed(0)}`, 155, y);
        doc.setTextColor(50, 50, 50);
      } else {
        doc.text('-', 155, y);
      }
      doc.text(`Rs.${itemTotal.toFixed(0)}`, 174, y);
    } else {
      doc.text(item.name.substring(0, 30), 24, y);
      doc.text(item.flavor || '-', 85, y);
      doc.text(item.weight || '-', 115, y);
      doc.text(item.qty.toString(), 140, y);
      doc.text(`Rs.${item.price.toFixed(2)}`, 153, y);
      doc.text(`Rs.${itemTotal.toFixed(2)}`, 173, y);
    }
  });

  // Divider
  y += 6;
  doc.setDrawColor(200, 190, 175);
  doc.line(20, y, 190, y);

  // Summary Table (Right Aligned)
  y += 8;
  doc.setFontSize(9.5);
  doc.setFont('Helvetica', 'normal');
  doc.setTextColor(80, 80, 80);

  if (hasMrpPricing && computedItemDiscount > 0) {
    doc.text('Total MRP:', 130, y);
    doc.text(`Rs.${computedTotalMrp.toFixed(2)}`, 173, y);
    y += 6;
  }

  doc.text(hasMrpPricing && computedItemDiscount > 0 ? 'Selling Total:' : 'Subtotal:', 130, y);
  doc.text(`Rs.${data.subtotal.toFixed(2)}`, 173, y);

  if (data.deliveryCharge && data.deliveryCharge > 0) {
    y += 6;
    doc.text('Delivery Fee:', 130, y);
    doc.text(`Rs.${data.deliveryCharge.toFixed(2)}`, 173, y);
  }

  if (data.discount && data.discount > 0) {
    y += 6;
    doc.setTextColor(34, 139, 34); // Green
    doc.text('Discount:', 130, y);
    doc.text(`- Rs.${data.discount.toFixed(2)}`, 173, y);
    doc.setTextColor(80, 80, 80);
  }

  // Grand Total Box
  if (y > 235) {
    doc.addPage();
    drawLogoWatermark(doc, data.logoDataUrl);
    y = 25;
  }
  y += 8;
  doc.setFillColor(247, 241, 230);
  doc.rect(125, y - 5, 65, 9, 'F');
  doc.setDrawColor(197, 160, 89);
  doc.rect(125, y - 5, 65, 9, 'D');

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(62, 39, 35);
  doc.text('Grand Total:', 128, y + 1);
  doc.text(`Rs.${data.grandTotal.toFixed(2)}`, 170, y + 1);

  if (data.advancePaid !== undefined && data.advancePaid > 0) {
    y += 9;
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(21, 128, 61);
    doc.text(data.balanceDue && data.balanceDue > 0 ? 'Advance Paid:' : 'Paid in Full:', 128, y);
    doc.text(`Rs.${data.advancePaid.toFixed(2)}`, 168, y);
  }
  if (data.balanceDue !== undefined && data.balanceDue > 0) {
    y += 6.5;
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(180, 83, 9);
    doc.text('Balance Due:', 128, y);
    doc.text(`Rs.${data.balanceDue.toFixed(2)}`, 168, y);
  }

  // Footer & Terms
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(62, 39, 35);
  doc.text('Thank you for choosing Gopal Cake Shop!', 20, 272);

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(130, 130, 130);
  doc.text('For queries or support, reach us at contact@gopalcakeshop.com or visit www.gopalcakeshop.com', 20, 277);
  doc.text('This is a computer generated invoice and does not require a physical signature.', 20, 282);

  // Bottom Gold Bar
  doc.setFillColor(197, 160, 89);
  doc.rect(0, 292, 210, 5, 'F');

  return doc;
}
