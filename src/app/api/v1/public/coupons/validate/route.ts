import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { SettingsService } from '@/services/SettingsService';
import { toBranchId } from '@/lib/branches';

/**
 * GET /api/v1/public/coupons/validate
 * Returns whether customer promo codes are enabled in store settings.
 */
export async function GET() {
  try {
    const val = await SettingsService.getSettingValueByKey('couponEnabled', 'true');
    const enabled = String(val).toLowerCase() !== 'false';
    return NextResponse.json({ success: true, enabled }, { status: 200 });
  } catch (error) {
    console.error('GET /api/v1/public/coupons/validate error:', error);
    return NextResponse.json({ success: true, enabled: true }, { status: 200 });
  }
}

/**
 * POST /api/v1/public/coupons/validate
 * Validates a promo/discount code for customer checkout and previews the exact server discount.
 * Mirrors StorefrontEngine coupon rules so preview and order creation stay 100% aligned.
 */
export async function POST(req: NextRequest) {
  try {
    const couponEnabledVal = await SettingsService.getSettingValueByKey('couponEnabled', 'true');
    if (String(couponEnabledVal).toLowerCase() === 'false') {
      return NextResponse.json(
        { success: false, valid: false, error: 'Promo codes are currently disabled.' },
        { status: 400 }
      );
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, valid: false, error: 'Invalid JSON request body.' },
        { status: 400 }
      );
    }

    const rawCode = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!rawCode) {
      return NextResponse.json(
        { success: false, valid: false, error: 'Please enter a promo code.' },
        { status: 400 }
      );
    }

    const subtotal = Number(body?.subtotal ?? 0);
    if (!Number.isFinite(subtotal) || subtotal < 0) {
      return NextResponse.json(
        { success: false, valid: false, error: 'Invalid cart subtotal.' },
        { status: 400 }
      );
    }

    const branchId = typeof body?.branchId === 'string' && body.branchId.trim() ? body.branchId.trim() : null;
    const normalizedCode = rawCode.toUpperCase();

    const coupon = await prisma.coupon.findFirst({
      where: { code: { equals: normalizedCode, mode: 'insensitive' } },
    });

    if (!coupon || !coupon.isActive) {
      return NextResponse.json(
        { success: false, valid: false, error: 'Invalid or inactive promo code.' },
        { status: 400 }
      );
    }

    const now = new Date();
    if (coupon.validFrom && now < new Date(coupon.validFrom)) {
      return NextResponse.json(
        { success: false, valid: false, error: 'This promo code is not active yet.' },
        { status: 400 }
      );
    }
    if (coupon.validUntil && now > new Date(coupon.validUntil)) {
      return NextResponse.json(
        { success: false, valid: false, error: 'This promo code has expired.' },
        { status: 400 }
      );
    }

    if (coupon.applicableBranchId && branchId) {
      if (toBranchId(coupon.applicableBranchId) !== toBranchId(branchId)) {
        return NextResponse.json(
          { success: false, valid: false, error: 'This promo code is not valid for the selected branch.' },
          { status: 400 }
        );
      }
    }

    if (coupon.usageLimit !== null && coupon.usageLimit !== undefined && coupon.usedCount >= coupon.usageLimit) {
      return NextResponse.json(
        { success: false, valid: false, error: 'This promo code has reached its maximum usage limit.' },
        { status: 400 }
      );
    }

    const minOrderValue = coupon.minOrderValue !== null && coupon.minOrderValue !== undefined
      ? Number(coupon.minOrderValue)
      : null;
    if (minOrderValue !== null && subtotal < minOrderValue) {
      return NextResponse.json(
        { success: false, valid: false, error: `Minimum order value for this promo code is ₹${minOrderValue}.` },
        { status: 400 }
      );
    }

    const discountValue = Number(coupon.discountValue);
    const maxDiscount = coupon.maxDiscount !== null && coupon.maxDiscount !== undefined
      ? Number(coupon.maxDiscount)
      : null;

    let discountAmount = 0;
    if (coupon.discountType === 'PERCENTAGE') {
      discountAmount = (subtotal * discountValue) / 100;
      if (maxDiscount !== null && discountAmount > maxDiscount) {
        discountAmount = maxDiscount;
      }
    } else {
      discountAmount = discountValue;
    }

    discountAmount = Math.round(Math.max(0, Math.min(discountAmount, subtotal)) * 100) / 100;

    return NextResponse.json(
      {
        success: true,
        valid: true,
        coupon: {
          code: coupon.code,
          discountType: coupon.discountType,
          discountValue,
          maxDiscount,
          minOrderValue,
          discountAmount,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('POST /api/v1/public/coupons/validate error:', error);
    return NextResponse.json(
      { success: false, valid: false, error: 'Could not validate promo code. Please try again.' },
      { status: 500 }
    );
  }
}

