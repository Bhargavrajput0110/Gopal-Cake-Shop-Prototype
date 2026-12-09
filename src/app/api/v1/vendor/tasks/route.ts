import { NextResponse } from 'next/server';
import { withApiHandler, HandlerContext } from '@/lib/withApiHandler';
import { prisma } from '@/lib/prisma';

export const GET = withApiHandler(async (ctx: HandlerContext) => {
  const { appRole, user } = ctx;
  const isStaff = appRole ? ['ADMIN', 'MANAGER', 'SALESPERSON'].includes(appRole) : false;
  const isVendor = appRole ? appRole.startsWith('VENDOR_') : false;

  if (!isStaff && !isVendor) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let vendorUserIds = [user.id];
  if (isVendor) {
    const sameRoleVendors = await prisma.user.findMany({
      where: { role: appRole as any, status: { not: 'SUSPENDED' } },
      select: { id: true }
    });
    vendorUserIds = Array.from(new Set([user.id, ...sameRoleVendors.map(v => v.id)]));
  }

  // Map role → vendorType string (used in VendorTask.vendorType)
  const roleVendorType = appRole === 'VENDOR_FLORIST' ? 'flower'
    : appRole === 'VENDOR_PHOTO' ? 'photo'
    : appRole === 'VENDOR_ACRYLIC' ? 'acrylic'
    : null;

  // Map role → exact productName in OrderItem
  const roleProductName = appRole === 'VENDOR_FLORIST' ? 'FLORIST Component'
    : appRole === 'VENDOR_PHOTO' ? 'PHOTO Component'
    : appRole === 'VENDOR_ACRYLIC' ? 'ACRYLIC Component'
    : null;

  // === 1. OrderItems assigned to this vendor ===
  let orderItemWhere: any = {
    parentItemId: { not: null },  // ONLY child items — never show main cake
    // Show all active statuses — exclude cancelled items and cancelled orders
    status: { notIn: ['CANCELLED'] },
    order: {
      status: { not: 'CANCELLED' }
    }
  };
  // Strictly isolate each vendor to tasks assigned to them OR unassigned specialty tasks
  if (isVendor) {
    orderItemWhere.OR = [
      { assignedVendorId: user.id },
      { assignedVendorId: null }
    ];
    // Also filter by product name to prevent cross-specialty contamination
    if (roleProductName) {
      orderItemWhere.productName = roleProductName;
    }
  } else if (isStaff) {
    orderItemWhere.assignedVendorId = { not: null };
  }

  const orderItems = await prisma.orderItem.findMany({
    where: orderItemWhere,
    include: {
      media: true,
      order: {
        select: {
          id: true,
          orderNumber: true,
          status: true,
          branchId: true,
          targetDate: true,
          branch: { select: { name: true } }
        }
      },
      parentItem: {
        select: {
          productName: true,
          image: true,
          designImageUrl: true,
          notes: true,
          media: true,
          product: {
            select: {
              name: true,
              thumbnail: true,
              mediumImage: true
            }
          }
        }
      },
      assignedVendor: {
        select: { id: true, name: true, role: true, phone: true }
      }
    },
    orderBy: { createdAt: 'asc' }
  });

  // === 2. VendorTask table entries ===
  let vendorTaskWhere: any = { 
    status: { notIn: ['cancelled', 'CANCELLED'] },
    order: {
      status: { not: 'CANCELLED' }
    }
  };
  if (isVendor) {
    const conditions: any[] = [{ vendorId: user.id }];
    if (roleVendorType) {
      conditions.push({ vendorId: null, vendorType: roleVendorType });
      conditions.push({ vendorId: null, vendorType: appRole });
    }
    vendorTaskWhere.OR = conditions;
  }

  const vendorTasks = await prisma.vendorTask.findMany({
    where: vendorTaskWhere,
    include: {
      order: {
        include: {
          items: {
            where: { parentItemId: { not: null } }, // only fetch child items from order
            include: { 
              media: true, 
              parentItem: { 
                include: { 
                  media: true,
                  product: { select: { thumbnail: true, mediumImage: true } }
                } 
              } 
            }
          },
          branch: { select: { name: true } }
        }
      },
      vendor: { select: { id: true, name: true, role: true, phone: true } }
    },
    orderBy: { createdAt: 'asc' }
  });

  // === 3. Map OrderItems ===
  const mappedOrderItems = orderItems.map((item: any) => {
    const parentMedia = item.parentItem?.media || [];
    const itemMedia = item.media || [];
    const productionMedia = parentMedia.find((m: any) => m.type === 'PRODUCTION') || itemMedia.find((m: any) => m.type === 'PRODUCTION');
    const referenceMedia = parentMedia.find((m: any) => m.type === 'REFERENCE') || itemMedia.find((m: any) => m.type === 'REFERENCE');

    const cakeImg = item.image 
      || item.designImageUrl 
      || item.parentItem?.image 
      || item.parentItem?.designImageUrl 
      || item.parentItem?.product?.thumbnail 
      || item.parentItem?.product?.mediumImage 
      || referenceMedia?.url 
      || "";

    const customerPhoto = productionMedia?.url || item.image || item.parentItem?.image || item.designImageUrl || "";
    const gallery = Array.from(new Set([cakeImg, customerPhoto, ...itemMedia.map((m: any) => m.url), ...parentMedia.map((m: any) => m.url)].filter(Boolean)));
    const effectiveInstructions = item.notes || item.parentItem?.notes || "";
    const displayName = item.parentItem?.productName || item.productName;

    // Normalize OrderItem status to vendor task lifecycle
    let vendorStatus = 'pending';
    if (item.status === 'CHEF_ACCEPTED') vendorStatus = 'accepted';
    else if (item.status === 'MAKING' || item.status === 'DECORATING') vendorStatus = 'in_production';
    else if (['READY_FOR_PICKUP', 'PACKED'].includes(item.status)) vendorStatus = 'ready';
    else if (['DELIVERED', 'COMPLETED'].includes(item.status)) vendorStatus = 'delivered';
    else vendorStatus = 'pending';

    return {
      id: item.id,
      sourceType: 'ORDER_ITEM',
      orderItemId: item.id,
      vendorId: item.assignedVendor?.id || user.id,
      assignedVendor: item.assignedVendor,
      instructions: effectiveInstructions,
      designImageUrl: cakeImg,
      customerPhotoUrl: customerPhoto,
      order: {
        id: item.order?.id,
        orderNumber: item.order?.orderNumber || "Task",
        status: item.order?.status,
        branchId: item.order?.branchId,
        branch: { name: item.order?.branch?.name || "Kitchen" },
        targetDate: item.order?.targetDate
      },
      productName: displayName,
      quantity: item.quantity,
      status: vendorStatus,
      parentItem: {
        productName: displayName,
        notes: effectiveInstructions,
        designImageUrl: cakeImg,
        customerPhotoUrl: customerPhoto,
        gallery: gallery
      }
    };
  });

  // === 4. Map VendorTasks — find the CORRECT child item by type ===
  const vendorTypeToProductName: Record<string, string> = {
    'flower': 'FLORIST Component',
    'photo': 'PHOTO Component',
    'acrylic': 'ACRYLIC Component',
    'VENDOR_FLORIST': 'FLORIST Component',
    'VENDOR_PHOTO': 'PHOTO Component',
    'VENDOR_ACRYLIC': 'ACRYLIC Component',
  };

  const mappedVendorTasks = vendorTasks.map((vt: any) => {
    const expectedName = vendorTypeToProductName[vt.vendorType] || '';
    const items = vt.order?.items || [];

    // Find the CORRECT child item matching this vendor type
    const matchingChildItem = items.find((i: any) =>
      i.productName === expectedName || (expectedName && i.productName?.includes(expectedName.replace(' Component', '')))
    ) || items[0] || {};

    const notesJson = typeof vt.notes === 'object' && vt.notes !== null ? vt.notes : {};
    const itemMedia = matchingChildItem.media || [];
    const parentMedia = matchingChildItem.parentItem?.media || [];
    const productionMedia = itemMedia.find((m: any) => m.type === 'PRODUCTION') || parentMedia.find((m: any) => m.type === 'PRODUCTION');

    const cakeImg = notesJson.designImageUrl 
      || matchingChildItem.image 
      || matchingChildItem.designImageUrl 
      || matchingChildItem.parentItem?.image 
      || matchingChildItem.parentItem?.designImageUrl 
      || matchingChildItem.parentItem?.product?.thumbnail 
      || matchingChildItem.parentItem?.product?.mediumImage 
      || "";

    const customerPhoto = notesJson.photoUrl 
      || productionMedia?.url 
      || matchingChildItem.image 
      || matchingChildItem.parentItem?.image 
      || matchingChildItem.designImageUrl 
      || "";

    const gallery = Array.from(new Set([cakeImg, customerPhoto, ...itemMedia.map((m: any) => m.url), ...parentMedia.map((m: any) => m.url)].filter(Boolean)));
    const effectiveInstructions = vt.instructions || matchingChildItem.notes || matchingChildItem.parentItem?.notes || "";
    const displayName = matchingChildItem.parentItem?.productName || matchingChildItem.productName || expectedName || vt.vendorType + ' Component';

    return {
      id: vt.id,
      sourceType: 'VENDOR_TASK',
      vendorTaskId: vt.id,
      vendorId: vt.vendorId || user.id,
      assignedVendor: vt.vendor,
      instructions: effectiveInstructions,
      order: {
        id: vt.order?.id,
        orderNumber: vt.order?.orderNumber || "Task",
        status: vt.order?.status,
        branchId: vt.order?.branchId,
        branch: { name: vt.order?.branch?.name || "Kitchen" },
        targetDate: vt.order?.targetDate
      },
      productName: displayName,
      quantity: matchingChildItem.quantity || 1,
      status: vt.status || 'accepted',
      designImageUrl: cakeImg,
      customerPhotoUrl: customerPhoto,
      parentItem: {
        productName: displayName,
        notes: effectiveInstructions,
        designImageUrl: cakeImg,
        customerPhotoUrl: customerPhoto,
        gallery: gallery
      }
    };
  });

  // === 5. De-duplicate: prefer OrderItem over VendorTask for same order+vendorType ===
  // Key = orderId (from orderNumber) + productName to avoid showing both sources for same assignment
  const seen = new Set<string>();
  const allTasks: any[] = [];

  // OrderItems first (they are the authoritative source after fix)
  mappedOrderItems.forEach(t => {
    const key = `${t.order.orderNumber}__${t.productName}`;
    seen.add(key);
    allTasks.push(t);
  });

  // VendorTasks only if we haven't seen this order+type already
  mappedVendorTasks.forEach(vt => {
    const key = `${vt.order.orderNumber}__${vt.productName}`;
    if (!seen.has(key)) {
      seen.add(key);
      allTasks.push(vt);
    }
  });

  // Fetch all vendors for staff view
  let allVendors: any[] = [];
  if (isStaff) {
    allVendors = await prisma.user.findMany({
      where: {
        role: { in: ['VENDOR_FLORIST', 'VENDOR_PHOTO', 'VENDOR_ACRYLIC'] },
        status: { not: 'SUSPENDED' }
      },
      select: { id: true, name: true, role: true, phone: true }
    });
  }

  // Chronological sort: earliest due tasks first
  allTasks.sort((a, b) => {
    const timeA = a.order?.targetDate ? new Date(a.order.targetDate).getTime() : 0;
    const timeB = b.order?.targetDate ? new Date(b.order.targetDate).getTime() : 0;
    return timeA - timeB;
  });

  return NextResponse.json({ success: true, data: allTasks, vendors: allVendors });
});
