import { NextResponse } from 'next/server';
import { withApiHandler } from '@/lib/withApiHandler';
import { prisma } from '@/lib/prisma';
import { toBranchShortName } from '@/lib/branches';

const ALLOWED_SUPPLIER_ROLES = [
  'ADMIN',
  'MANAGER',
  'CHEF',
  'SALESPERSON',
  'VENDOR_FLORIST',
  'VENDOR_PHOTO',
  'VENDOR_ACRYLIC',
];

export const GET = withApiHandler(async ({ appRole }) => {
  if (!appRole || !ALLOWED_SUPPLIER_ROLES.includes(appRole)) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
  }

  const requests = await prisma.ingredientRequest.findMany({
    include: {
      requestedBy: { select: { id: true, name: true, role: true } },
      order: {
        select: {
          id: true,
          orderNumber: true,
          branchId: true,
          targetDate: true,
          isPriority: true,
          branch: { select: { name: true, code: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });

  const data = requests.map((req) => ({
    id: req.id,
    orderId: req.orderId,
    orderNumber: req.order?.orderNumber || req.orderId,
    itemCode: req.itemCode,
    itemName: req.itemName,
    qty: req.qty,
    unit: req.unit,
    status: req.status,
    createdAt: req.createdAt,
    updatedAt: req.updatedAt,
    requestedByName: req.requestedBy?.name || 'Kitchen Chef',
    branch: toBranchShortName(req.order?.branch?.name || req.order?.branchId),
    timeTarget: req.order?.targetDate || req.createdAt,
    priorityLevel: req.order?.isPriority ? 'urgent' : 'normal',
  }));

  return NextResponse.json({ success: true, data });
});

