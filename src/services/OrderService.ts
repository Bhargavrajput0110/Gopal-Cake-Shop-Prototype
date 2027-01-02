import { getIsolatedPrisma, prisma } from '@/lib/prisma'
import { supabaseAdmin } from '@/lib/supabase'
import { CreateDraftOrderDTO, UpdateDraftOrderDTO, OrderResponseDTO, DriverOrderDTO } from '@/dtos/OrderSchemas'
import { Prisma } from '@prisma/client'
import { toBranchId, getBranchFilterValues } from '@/lib/branches'
import { FinancialService } from '@/services/FinancialService'
import { isPieceOrNonWeightItem } from '@/lib/itemUtils'
import { getISTDayBounds } from '@/lib/formatTime'
import { isHotBakesChefUser } from '@/lib/staffUtils'


export class OrderService {
  static async listOrders(
    branchId: string | null,
    role: string | null,
    page: number = 1,
    limit: number = 20,
    filters?: { status?: string, branch?: string, driverId?: string, search?: string, startDate?: string, endDate?: string, sortField?: string, sortOrder?: string, dueSoon?: boolean, hasIssues?: boolean, user?: any, liveOnly?: boolean, pendingPayment?: boolean }
  ): Promise<{ data: OrderResponseDTO[], total: number }> {
    const db = prisma
    const skip = (page - 1) * limit
    const whereClause: Prisma.OrderWhereInput = {}

    // Branch isolation logic
    const normalizedRole = (role || '').toUpperCase();
    const isAdmin = normalizedRole === 'ADMIN' || normalizedRole === 'SUPER_ADMIN';
    const isDelivery = normalizedRole === 'DELIVERY';
    const isHotBakesChef =
      normalizedRole === 'CHEF' &&
      isHotBakesChefUser({ ...(filters?.user || {}), role: normalizedRole });

    // Fail closed: non-ADMIN, non-DELIVERY staff (except Hot Bakes chef) with no assigned branch get zero orders
    if (!isAdmin && !isDelivery && !isHotBakesChef && !branchId) {
      return { data: [], total: 0 };
    }

    let targetBranchValues: string[] = [];
    const normalizedBranchFilter = filters?.branch?.trim();
    const isAllBranchFilter = normalizedBranchFilter?.toLowerCase() === 'all';
    if (!isAdmin && branchId) {
      // Strictly enforce user's assigned branch; ignore client ?branch= overrides (including 'all')
      targetBranchValues = getBranchFilterValues(branchId);
    } else if (normalizedBranchFilter && !isAllBranchFilter) {
      targetBranchValues = getBranchFilterValues(normalizedBranchFilter);
    } else if (isAllBranchFilter) {
      targetBranchValues = []; // explicitly show all branches (ADMIN only)
    } else if (branchId) {
      targetBranchValues = getBranchFilterValues(branchId);
    }

    if (targetBranchValues.length > 0 && !isHotBakesChef) {
      // SPECIAL REQUIREMENT: Warasiya sales desk MUST also see orders from OTHER branches
      // IF the order contains Hot Bake items (categoryId 'cmuts899k0000ygu3pigymkyy' or puff/bake/patties in name)
      const isSalesOrManager = ['SALES', 'SALESPERSON', 'MANAGER', 'ADMIN'].includes(normalizedRole);
      const isWarasiya = targetBranchValues.some(b => 
        ['varasiya', 'warasiya', 'warashiya', 'cmswuiiu000021su3kv1mr41f'].includes(b.toLowerCase())
      );

      if (isSalesOrManager && isWarasiya) {
        if (!whereClause.AND) whereClause.AND = [];
        (whereClause.AND as any[]).push({
          OR: [
            { branchId: { in: targetBranchValues } },
            {
              transfers: {
                some: {
                  fromBranchId: { in: targetBranchValues },
                  status: { in: ['PENDING', 'ACCEPTED', 'IN_TRANSIT', 'RECEIVED'] },
                },
              },
            },
            {
               items: {
                 some: {
                   OR: [
                     { product: { categoryId: 'cmuts899k0000ygu3pigymkyy' } },
                     { product: { category: { slug: 'hot-bakes' } } },
                     { productName: { contains: 'puff', mode: 'insensitive' } },
                     { productName: { contains: 'bake', mode: 'insensitive' } },
                     { productName: { contains: 'hot bake', mode: 'insensitive' } },
                     { productName: { contains: 'patties', mode: 'insensitive' } }
                   ]
                 }
               }
            }
          ]
        });
      } else if (isSalesOrManager) {
        // Keep swapped-out orders visible at the originating branch's Sales desk
        // so staff can see "Transferred to <Branch> — Being made there & will arrive back"
        if (!whereClause.AND) whereClause.AND = [];
        (whereClause.AND as any[]).push({
          OR: [
            { branchId: { in: targetBranchValues } },
            {
              transfers: {
                some: {
                  fromBranchId: { in: targetBranchValues },
                  status: { in: ['PENDING', 'ACCEPTED', 'IN_TRANSIT', 'RECEIVED'] },
                },
              },
            },
          ],
        });
      } else {
        whereClause.branchId = { in: targetBranchValues };
      }
    }
    // If branchId is null AND no filter.branch → super-admin (or global delivery) with no branch restriction

    // SPECIAL CASE: HOT BAKES CHEF (Santosh / Devsaran / Sonu / CHEF_HOT_BAKE)
    // They see only Hot Bakes orders, across ALL branches.
    // Regular Cake Chefs at branches only see Cake orders (exclude Hot-Bakes-only orders).
    const hotBakeItemMatcher: Prisma.OrderItemWhereInput = {
      OR: [
        { product: { categoryId: 'cmuts899k0000ygu3pigymkyy' } },
        { product: { category: { slug: 'hot-bakes' } } },
        { productName: { contains: 'puff', mode: 'insensitive' } },
        { productName: { contains: 'bake', mode: 'insensitive' } },
        { productName: { contains: 'hot bake', mode: 'insensitive' } },
        { productName: { contains: 'patties', mode: 'insensitive' } },
        { productName: { contains: 'garlic bread', mode: 'insensitive' } },
        { notes: { contains: '[HOT_BAKE:', mode: 'insensitive' } }
      ]
    };

    if (isHotBakesChef) {
      delete whereClause.branchId; // See from all branches
      whereClause.items = { some: hotBakeItemMatcher };
    } else if (normalizedRole === 'CHEF') {
      whereClause.NOT = {
        items: { every: hotBakeItemMatcher }
      };
    }

    if (filters?.driverId) {
      whereClause.driverId = filters.driverId
    }

    if (filters?.pendingPayment) {
      whereClause.status = { notIn: ['CANCELLED', 'DRAFT', 'QUOTE_DRAFT', 'QUOTE_SENT', 'QUOTE_EXPIRED', 'QUOTE_REJECTED'] as any };
    } else if (filters?.status) {
      const statuses = filters.status.split(',');
      if (statuses.length > 1) {
        whereClause.status = { in: statuses as any };
      } else {
        whereClause.status = statuses[0] as any;
      }
    } else {
      // Never surface unpaid pre-payment website DRAFT orders in operational views unless explicitly requested
      whereClause.status = { not: 'DRAFT' as any };
    }
    if (filters?.search) {
      const cleanSearch = filters.search.trim().replace(/^#/, '');
      whereClause.OR = [
        { orderNumber: { contains: cleanSearch, mode: 'insensitive' } },
        { id: { contains: cleanSearch, mode: 'insensitive' } },
        { trackingId: { contains: cleanSearch, mode: 'insensitive' } },
        { customer: { name: { contains: cleanSearch, mode: 'insensitive' } } },
        { customer: { phone: { contains: cleanSearch, mode: 'insensitive' } } },
      ]
    }
    if (filters?.startDate || filters?.endDate) {
      const dateCondition: Prisma.DateTimeFilter = {}
      if (filters?.startDate) {
        // Parse the incoming YYYY-MM-DD string as midnight IST (+05:30)
        dateCondition.gte = new Date(`${filters.startDate}T00:00:00+05:30`)
      }
      if (filters?.endDate) {
        // Parse the incoming YYYY-MM-DD string as 23:59:59 IST (+05:30)
        dateCondition.lte = new Date(`${filters.endDate}T23:59:59.999+05:30`)
      }

      // Match orders DUE on the selected date (targetDate) OR PLACED on the selected date (createdAt),
      // so staff immediately see any advance order they just created today without losing track of it.
      // Never leak ancient/expired QUOTE_DRAFT orders (e.g. from previous months) into a specific date view!
      if (!whereClause.AND) whereClause.AND = [];
      (whereClause.AND as any[]).push({
        OR: [
          { targetDate: dateCondition },
          { createdAt: dateCondition },
        ]
      });
    }
    if (filters?.dueSoon) {
      const now = new Date();
      const nextHour = new Date(now.getTime() + 60 * 60 * 1000);
      whereClause.targetDate = {
        gte: now,
        lte: nextHour
      };
      // only active uncompleted orders
      whereClause.status = { in: ['NEW', 'WAITING_FOR_CHEF', 'CHEF_ACCEPTED', 'MAKING', 'DECORATING'] };
    }
    if (filters?.hasIssues) {
      whereClause.status = { notIn: ['READY_FOR_PICKUP', 'PENDING_ASSIGNMENT', 'ASSIGNED_TO_DRIVER', 'PICKED_UP', 'ON_THE_WAY', 'DELIVERED', 'COMPLETED', 'CANCELLED'] };
      const sixtyMinutesAgo = new Date(Date.now() - 60 * 60 * 1000);
      whereClause.OR = [
        { customerNotes: { not: null } },
        // Vendor SLA Breach: Vendor task pending/assigned for more than 60 minutes
        {
          createdAt: { lte: sixtyMinutesAgo },
          vendorTasks: {
            some: {
              status: { in: ['PENDING', 'pending', 'ASSIGNED', 'assigned'] }
            }
          }
        },
        // Vendor Rejected task: immediate issue
        {
          vendorTasks: {
            some: {
              status: { in: ['REJECTED', 'rejected'] }
            }
          }
        },
        // Vendor component item pending for more than 60 minutes
        {
          createdAt: { lte: sixtyMinutesAgo },
          items: {
            some: {
              parentItemId: { not: null },
              status: { in: ['PENDING', 'WAITING_FOR_CHEF'] }
            }
          }
        }
      ];
    }

    if (filters?.liveOnly) {
      const { start: todayStartIST } = getISTDayBounds();
      const yesterdayStartIST = new Date(todayStartIST.getTime() - 86400000);
      const fourteenDaysAgo = new Date(todayStartIST.getTime() - 14 * 86400000);

      // Primarily surface Today's, Yesterday's, and upcoming orders + recent active Quotes (never months-old test quotes)
      const liveCondition: Prisma.OrderWhereInput = {
        OR: [
          { targetDate: { gte: yesterdayStartIST } },
          {
            status: { in: ['QUOTE_DRAFT', 'QUOTE_SENT'] },
            OR: [
              { targetDate: { gte: yesterdayStartIST } },
              { createdAt: { gte: fourteenDaysAgo } },
            ],
          },
        ]
      };

      if (!whereClause.AND) whereClause.AND = [];
      (whereClause.AND as any[]).push(liveCondition);
    }
    
    const orderBy: Prisma.OrderOrderByWithRelationInput[] = [];
    if (filters?.sortField) {
      orderBy.push({ [filters.sortField]: filters.sortOrder === 'asc' ? 'asc' : 'desc' });
      // If we are sorting by targetDate, use createdAt asc then id asc as tie-breakers (earliest placed first)
      if (filters.sortField === 'targetDate') {
        orderBy.push({ createdAt: 'asc' });
      }
      orderBy.push({ id: filters.sortOrder === 'asc' ? 'asc' : 'desc' });
    } else {
      orderBy.push({ targetDate: 'asc' });
      orderBy.push({ createdAt: 'asc' });
      orderBy.push({ id: 'asc' });
    }

    const isPendingPaymentFilter = Boolean(filters?.pendingPayment);
    const [orders, total] = await Promise.all([
      db.order.findMany({
        where: whereClause,
        skip: isPendingPaymentFilter ? 0 : skip,
        take: isPendingPaymentFilter ? 250 : limit,
        orderBy,
        include: {
          customer: true,
          items: {
            include: {
              media: true,
              product: { include: { category: true } },
              assignedChef: true
            }
          },
          ledgerEntries: true,
          payments: true,
          vendorTasks: { include: { vendor: true } },
          ingredientRequests: { include: { requestedBy: true } },
          transfers: { orderBy: { createdAt: 'asc' } },
          driver: true,
          chef: true,
          createdBy: true,
          deliveryAssignments: {
            where: { status: 'ACTIVE' },
            orderBy: { assignedAt: 'desc' },
            take: 1,
            include: { deliveryPerson: true, assignedBy: true }
          },
          timeline: {
            orderBy: { createdAt: 'desc' },
            take: 5,
            include: { actor: true }
          }
        }
      }),
      db.order.count({ where: whereClause }),
    ])

    const result = {
      data: await Promise.all(orders.map(async (o) => {
        const finSummary = await FinancialService.calculateFinancialSummary(o);
        const activeAssignment = (o as any).deliveryAssignments?.[0];
        const assignedDriverName = (o as any).driver?.name || activeAssignment?.deliveryPerson?.name || undefined;
        const assignedDriverId = (o as any).driver?.id || activeAssignment?.deliveryPerson?.id || undefined;
        const assignedChefName = (o as any).chef?.name || (o.items?.find((i: any) => i.assignedChef)?.assignedChef?.name) || undefined;
        const assignedChefId = (o as any).chefId || (o.items?.find((i: any) => i.assignedChef)?.assignedChef?.id) || undefined;
        const createdByName = (o as any).createdBy?.name || undefined;
        const createdById = (o as any).createdById || undefined;
        const deliveryAssignedByName = activeAssignment?.assignedBy?.name || undefined;
        const deliveryAddress = o.deliveryAddress || o.customer?.address || undefined;

        return {
          id: o.id,
          orderNumber: o.orderNumber,
          customerName: o.customer?.name || 'Walk-in',
          customerPhone: o.customer?.phone || '',
          branch: o.branchId, // Use branchId directly or map to name
          status: o.status,
          orderType: o.deliveryType?.toLowerCase() || 'pickup',
          assignedDriverName,
          assignedDriverId,
          assignedChefName,
          assignedChefId,
          assignedChef: assignedChefName,
          createdByName,
          createdById,
          createdBy: createdByName,
          deliveryAssignedByName,
          deliveryAddress,
          delivery: {
            address: deliveryAddress || '',
            latitude: o.deliveryLatitude || undefined,
            longitude: o.deliveryLongitude || undefined,
          },
          timeline: (o as any).timeline?.map((tl: any) => ({
            id: tl.id,
            action: tl.action,
            status: tl.status,
            nextState: tl.nextState,
            note: tl.note,
            actorName: tl.actor?.name || 'Staff',
            actorRole: tl.actor?.role || tl.role,
            createdAt: tl.createdAt,
          })),
          grandTotal: finSummary.totalAmount,
          timeTarget: o.targetDate,
          createdAt: o.createdAt,
          cakeImage: o.items[0]?.media?.find((m: any) => m.type === 'REFERENCE')?.url || o.items[0]?.image || undefined,
          items: o.items.map((i: any) => {
            const product = i.product;
            const referenceImages = i.media ? i.media.filter((m: any) => m.type === 'REFERENCE').map((m: any) => m.url) : [];
            const printImages = i.media ? i.media.filter((m: any) => m.type === 'PRODUCTION').map((m: any) => m.url) : [];
            const isPieceItem = isPieceOrNonWeightItem({
              productName: i.productName || product?.name,
              variant: i.variant,
              weight: i.weight,
              categoryId: product?.categoryId,
              category: product?.category,
              requiredVendors: product?.requiredVendors,
              sku: product?.sku,
            }) || i.weight === 0;
            return {
              id: i.id,
              name: i.productName || product?.name || 'Custom Item',
              productName: i.productName || product?.name || 'Custom Item',
              categoryId: product?.categoryId || undefined,
              categorySlug: product?.category?.slug || undefined,
              price: Number(i.price),
              qty: i.quantity,
              weight: (!isPieceItem && i.weight && i.weight > 0) ? (i.weight < 1 ? `${i.weight * 1000}g` : `${i.weight}kg`) : undefined,
              flavor: isPieceItem ? undefined : (i.flavor || undefined),
              notes: i.notes || undefined,
              messageOnCake: i.messageOnCake || undefined,
              image: i.image || product?.thumbnail || undefined,
              referenceImages: referenceImages.length > 0 ? referenceImages : undefined,
              printImages: printImages.length > 0 ? printImages : undefined,
              // Vendor-related fields for delivery page vendor pickup detection
              assignedVendorId: i.assignedVendorId || undefined,
              parentItemId: i.parentItemId || undefined,
              status: i.status || undefined,
              updatedAt: i.updatedAt || undefined,
              assignedDriverName: (o as any).driver?.name || undefined,
            }
          }),
          priorityLevel: (o as any).priorityLevel || "normal",
          isSurprise: (o as any).isSurprise || false,
          customerInstructions: (o as any).customerNotes || undefined,
          pendingBalance: finSummary.outstandingAmount,
          advancePaid: finSummary.paidAmount,
          discount: Number((o as any).discount || 0) + Number(finSummary.waivedAmount || 0),
          financialStatus: finSummary.paymentStatus,
          payments: [
            ...((o as any).ledgerEntries || [])
              .filter((le: any) => le.type === 'PAYMENT' && (le.status === 'SUCCESS' || !le.status))
              .map((le: any) => ({
                paymentType: le.type,
                amount: Number(le.amount),
                method: le.method || 'CASH',
                timestamp: le.createdAt,
              })),
            ...((o as any).payments || [])
              .filter((p: any) => p.status === 'SUCCESS' || !p.status)
              .filter((p: any) => !((o as any).ledgerEntries || []).some((l: any) => l.referenceId === p.id || l.referenceId === p.gatewayPaymentId))
              .map((p: any) => ({
                paymentType: 'PAYMENT',
                amount: Number(p.amount),
                method: p.paymentMethod || 'ONLINE',
                timestamp: p.createdAt,
              }))
          ],
          delayLevel: (() => {
            if (!o.targetDate) return "none";
            const notYetComplete = !['READY_FOR_PICKUP','PENDING_ASSIGNMENT','ASSIGNED_TO_DRIVER','PICKED_UP','ON_THE_WAY','DELIVERED','COMPLETED','CANCELLED'].includes(o.status as string);
            return notYetComplete && new Date(o.targetDate) < new Date() ? "delayed" : "none";
          })(),
          transfers: ((o as any).transfers || []).map((t: any) => ({
            id: t.id,
            fromBranchId: t.fromBranchId,
            toBranchId: t.toBranchId,
            status: t.status,
            createdAt: t.createdAt
          })),
          transferHistory: ((o as any).transfers || []).map((t: any) => ({
            from: t.fromBranchId,
            to: t.toBranchId,
            status: t.status
          })),
          vendorTasks: ((o as any).vendorTasks || []).map((vt: any) => ({
            id: vt.id,
            vendorId: vt.vendorId,
            vendorName: vt.vendor?.name,
            vendorPhone: vt.vendor?.phone,
            vendorType: vt.vendorType,
            status: vt.status.toLowerCase(),
            instructions: vt.instructions,
            notes: vt.notes || [],
            createdAt: vt.createdAt,
            updatedAt: vt.updatedAt,
          })),
          ingredientRequests: ((o as any).ingredientRequests || []).map((ir: any) => ({
            id: ir.id,
            itemCode: ir.itemCode,
            itemName: ir.itemName,
            qty: ir.qty,
            unit: ir.unit,
            requestedBy: ir.requestedBy?.name || 'Chef',
            status: ir.status.toLowerCase(),
            timestamp: ir.createdAt
          })),
        } as any;
      })),
      total,
    };

    // Special item-level filter for Hot Bakes Chef
    if (isHotBakesChef) {
      result.data = result.data.map((o: any) => ({
        ...o,
        items: o.items.filter((i: any) => {
          const itemName = (i.name || i.productName || '').toLowerCase();
          return (
            i.categoryId === 'cmuts899k0000ygu3pigymkyy' ||
            i.categorySlug === 'hot-bakes' ||
            itemName.includes('puff') ||
            itemName.includes('bake') ||
            itemName.includes('hot bake') ||
            itemName.includes('patties')
          );
        })
      })).filter((o: any) => o.items.length > 0);
    }

    // Filter strictly to orders with remaining pending balance when requested
    if (isPendingPaymentFilter) {
      const unpaid = result.data.filter((o: any) => Number(o.pendingBalance || 0) > 0);
      result.total = unpaid.length;
      result.data = unpaid.slice(skip, skip + limit);
    }

    return result;
  }



  static async getOrderById(
    id: string,
    branchId: string | null,
    role: string | null
  ): Promise<OrderResponseDTO | null> {
    const canonicalBranchId = branchId ? toBranchId(branchId) : null;
    const db = getIsolatedPrisma(canonicalBranchId, role)
    const o = await db.order.findUnique({ 
      where: { id },
      include: { 
        customer: true,
        driver: true,
        chef: true,
        createdBy: true,
        items: { include: { assignedChef: true, media: true } },
        ledgerEntries: true,
        vendorTasks: { include: { vendor: true } },
        ingredientRequests: { include: { requestedBy: true } },
        deliveryAssignments: {
          where: { status: 'ACTIVE' },
          orderBy: { assignedAt: 'desc' },
          take: 1,
          include: { deliveryPerson: true, assignedBy: true }
        }
      } 
    })
    if (!o) return null

    const finSummary = await FinancialService.calculateFinancialSummary(o);
    const activeAssignment = (o as any).deliveryAssignments?.[0];

    return {
      id: o.id,
      orderNumber: o.orderNumber,
      customerId: o.customerId,
      customer: o.customer ? { name: o.customer.name, phone: o.customer.phone } : undefined,
      branchId: o.branchId,
      status: o.status,
      deliveryType: o.deliveryType,
      deliveryAddress: o.deliveryAddress || o.customer?.address || undefined,
      assignedDriverName: (o as any).driver?.name || activeAssignment?.deliveryPerson?.name || undefined,
      assignedDriverId: (o as any).driver?.id || activeAssignment?.deliveryPerson?.id || undefined,
      assignedChefName: (o as any).chef?.name || (o.items?.find((i: any) => i.assignedChef)?.assignedChef?.name) || undefined,
      assignedChefId: (o as any).chefId || undefined,
      createdByName: (o as any).createdBy?.name || undefined,
      createdById: (o as any).createdById || undefined,
      deliveryAssignedByName: activeAssignment?.assignedBy?.name || undefined,
      totalAmount: finSummary.totalAmount,
      advancePaid: finSummary.paidAmount,
      pendingBalance: finSummary.outstandingAmount,
      financialStatus: finSummary.paymentStatus,
      expectedDeliveryDate: o.targetDate,
      createdAt: o.createdAt,
      vendorTasks: ((o as any).vendorTasks || []).map((vt: any) => ({
        id: vt.id,
        vendorId: vt.vendorId,
        vendorName: vt.vendor?.name,
        vendorPhone: vt.vendor?.phone,
        vendorType: vt.vendorType,
        status: vt.status.toLowerCase(),
        instructions: vt.instructions,
        notes: vt.notes || [],
        createdAt: vt.createdAt,
        updatedAt: vt.updatedAt,
      })),
      ingredientRequests: ((o as any).ingredientRequests || []).map((ir: any) => ({
        id: ir.id,
        itemCode: ir.itemCode,
        itemName: ir.itemName,
        qty: ir.qty,
        unit: ir.unit,
        requestedBy: ir.requestedBy?.name || 'Chef',
        status: ir.status.toLowerCase(),
        timestamp: ir.createdAt
      })),
    } as any
  }

  static async createDraftOrder(
    data: CreateDraftOrderDTO,
    branchId: string | null,
    role: string | null
  ): Promise<OrderResponseDTO> {
    const canonicalBranchId = branchId ? toBranchId(branchId) : null;
    const db = getIsolatedPrisma(canonicalBranchId, role)
    // NOTE: This creates a basic draft order with no workflows.
    const orderNumber = `ORD-${Date.now()}-${Math.floor(Math.random() * 1000)}`
    
    const expectedDeliveryDate = new Date(data.expectedDeliveryDate)
    const targetBranchInput = data.branchId || branchId || 'khanderao'
    const branchCandidates = getBranchFilterValues(targetBranchInput)
    const matchedBranch = branchCandidates.length > 0
      ? await prisma.branch.findFirst({
          where: {
            OR: [
              { id: { in: branchCandidates } },
              { code: { in: branchCandidates } },
            ]
          },
          select: { id: true }
        })
      : null
    const resolvedBranchId = matchedBranch?.id || targetBranchInput

    const o = await db.order.create({
      data: {
        orderNumber,
        customerId: data.customerId,
        branchId: resolvedBranchId,
        deliveryType: data.deliveryType as any,
        targetDate: expectedDeliveryDate,
        customerNotes: data.notes,
        status: 'DRAFT',
        subtotal: new Prisma.Decimal(0),
        totalAmount: new Prisma.Decimal(0),
      },
    })

    return {
      id: o.id,
      customerId: o.customerId,
      branchId: o.branchId,
      status: o.status,
      deliveryType: o.deliveryType,
      totalAmount: Number(o.totalAmount),
      expectedDeliveryDate: o.targetDate,
      createdAt: o.createdAt,
    }
  }

  static async updateDraftOrder(
    id: string,
    data: UpdateDraftOrderDTO,
    branchId: string | null,
    role: string | null
  ): Promise<OrderResponseDTO> {
    const canonicalBranchId = branchId ? toBranchId(branchId) : null;
    const db = getIsolatedPrisma(canonicalBranchId, role)
    const o = await db.order.update({
      where: { id },
      data: {
        customerId: data.customerId,
        branchId: data.branchId ? toBranchId(data.branchId) : undefined,
        deliveryType: data.deliveryType as any,
        targetDate: data.expectedDeliveryDate ? new Date(data.expectedDeliveryDate) : undefined,
        customerNotes: data.notes,
      },
    })

    return {
      id: o.id,
      customerId: o.customerId,
      branchId: o.branchId,
      status: o.status,
      deliveryType: o.deliveryType,
      totalAmount: Number(o.totalAmount),
      expectedDeliveryDate: o.targetDate,
      createdAt: o.createdAt,
    }
  }

  static async deleteDraftOrder(
    id: string,
    branchId: string | null,
    role: string | null
  ): Promise<void> {
    const canonicalBranchId = branchId ? toBranchId(branchId) : null;
    const db = getIsolatedPrisma(canonicalBranchId, role)
    
    // In Phase 1 we established Orders are rarely deleted.
    // If we must delete a draft, we can physically delete it, or soft delete.
    // For now, physical delete of DRAFT only.
    const existing = await db.order.findUnique({ where: { id } })
    if (existing?.status !== 'DRAFT') {
      throw new Error('Only DRAFT orders can be deleted')
    }
    await db.order.delete({ where: { id } })
  }

  /**
   * Fetches orders tailored for the Driver App.
   * Includes READY_FOR_PICKUP (Open Pool) and assigned jobs (PICKED_UP, ON_THE_WAY).
   */
  static async listDriverOrders(branchId: string, driverId: string, appRole: string): Promise<DriverOrderDTO[]> {
    // RBAC: Guard
    if (appRole !== 'ADMIN' && appRole !== 'MANAGER' && appRole !== 'DRIVER') {
      throw new Error("Unauthorized to access driver pool.")
    }

    const canonicalBranchId = toBranchId(branchId);

    const orders = await prisma.order.findMany({
      where: {
        branchId: canonicalBranchId,
        // Open pool (unassigned) OR my assigned jobs
        OR: [
          { status: 'READY_FOR_PICKUP', driverId: null },
          { 
            driverId: driverId, 
            status: { in: ['ASSIGNED_TO_DRIVER', 'PICKED_UP', 'ON_THE_WAY'] } 
          }
        ],
        // Safety: only show delivery types
        deliveryType: 'DELIVERY'
      },
      include: {
        items: {
          include: {
            product: true
          }
        },
        customer: true,
        ledgerEntries: true
      },
      orderBy: {
        targetDate: 'asc'
      }
    })

    return await Promise.all(orders.map(async o => {
      // Stub coords for V1 if not available
      const coords = null
      const finSummary = await FinancialService.calculateFinancialSummary(o);

      return {
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        deliveryType: o.deliveryType,
        targetDate: o.targetDate,
        createdAt: o.createdAt,
        notes: o.customerNotes,
        
        assignedDriverId: o.driverId,
        timeTarget: o.targetDate,
        pickedUpAt: (o as any).pickedUpAt || null, // Extend Prisma schema later if missing
        deliveredAt: (o as any).deliveredAt || null,
        
        totalAmount: finSummary.totalAmount,
        paidAmount: finSummary.paidAmount,
        pendingBalance: finSummary.outstandingAmount,
        financialStatus: finSummary.paymentStatus,
        
        formattedAddress: o.deliveryAddress || null,
        coordinates: coords,

        customer: o.customer ? {
          name: o.customer.name,
          phone: o.customer.phone
        } : null,

        items: o.items.map((i: any) => ({
          id: i.id,
          quantity: i.quantity,
          productName: i.productName || i.product?.name || 'Unknown Product',
          flavor: i.flavor || null,
          boxCount: i.boxCount || 1,
          status: i.status || 'PENDING'
        }))
      }
    }))
  }
}
