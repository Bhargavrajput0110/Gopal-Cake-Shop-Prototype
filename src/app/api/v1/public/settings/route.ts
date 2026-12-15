import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

const PUBLIC_KEYS = [
  'maintenance_mode',
  'mango_fusion_active',
  'strawberry_fusion_active',
  'delivery_radius_km',
  'flat_delivery_fee',
  'free_delivery_threshold',
  'accept_cod',
  'advance_payment_percentage',
  'couponEnabled',
  'STORE_ACCEPTING_ORDERS',
];

export async function GET() {
  try {
    const rows = await prisma.settings.findMany({
      where: { key: { in: PUBLIC_KEYS } },
      select: { key: true, value: true },
    });
    const map = new Map(rows.map((r) => [r.key, r.value]));

    const maintenanceMode =
      map.get('maintenance_mode') === 'true' || map.get('STORE_ACCEPTING_ORDERS') === 'false';

    return NextResponse.json({
      success: true,
      data: {
        maintenance_mode: maintenanceMode,
        mango_fusion_active: map.get('mango_fusion_active') === 'true',
        strawberry_fusion_active: map.get('strawberry_fusion_active') === 'true',
        delivery_radius_km: Math.max(1, Number(map.get('delivery_radius_km') || '20') || 20),
        flat_delivery_fee: Math.max(0, Number(map.get('flat_delivery_fee') || '100') || 100),
        free_delivery_threshold: Math.max(0, Number(map.get('free_delivery_threshold') || '0') || 0),
        accept_cod: map.get('accept_cod') === 'true',
        advance_payment_percentage: Math.min(
          100,
          Math.max(10, Number(map.get('advance_payment_percentage') || '50') || 50)
        ),
        couponEnabled: map.get('couponEnabled') !== 'false',
      },
    });
  } catch (err: any) {
    console.error('[GET /api/v1/public/settings] Failed:', err);
    return NextResponse.json(
      {
        success: true,
        data: {
          maintenance_mode: false,
          mango_fusion_active: false,
          strawberry_fusion_active: false,
          delivery_radius_km: 20,
          flat_delivery_fee: 100,
          free_delivery_threshold: 0,
          accept_cod: false,
          advance_payment_percentage: 50,
          couponEnabled: true,
        },
      },
      { status: 200 }
    );
  }
}

