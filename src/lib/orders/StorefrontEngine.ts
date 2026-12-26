import { prisma } from '@/lib/prisma'
import crypto from 'crypto'
import { getFlavourSurcharge } from '@/lib/flavours'
import {
  OrderSource,
  PaymentMethod,
  PaymentType,
  DeliveryType,
  PrismaClient,
  OrderStatus,
  OrderItemStatus,
  MediaType
} from '@prisma/client'
import { OutboxService } from '@/lib/events/OutboxService'
import { scheduleOutboxDrain } from '@/services/event-bus/scheduleOutboxDrain'
import { SettingsService } from '@/services/SettingsService'
import { toBranchId, getBranchFilterValues, generateSequentialOrderNumber, getBranchNumericCode, computeBranchRoadDistanceKm } from '@/lib/branches'
import { DistanceFactory } from '@/services/distance/DistanceFactory'
import { isPieceOrNonWeightItem } from '@/lib/itemUtils'
import {
  deductHotBakeBatchStockInTx,
  extractHotBakeItemName,
  formatHotBakeDeductionTag,
  type HotBakeDeductionRecord,
} from '@/lib/inventory/hotBakesInventorySync'

const ALLOWED_CAKE_WEIGHTS = new Set([
  0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10
])

export interface CheckoutContext {
  source: OrderSource
  createdById?: string
  canOverridePrice?: boolean
  canOverrideDelivery?: boolean
  canOverrideDiscount?: boolean
  canAssignPriority?: boolean
}

export interface CheckoutItem {
  productId: string
  quantity: number
  weight: number
  flavor?: string
  messageOnCake?: string
  overridePrice?: number // Only valid if context.canOverridePrice is true
  frontendPrice?: number
  barcode?: string
  inventoryUnitId?: string

  // Custom Production Additions
  designId?: string
  designCode?: string
  designName?: string
  designImageUrl?: string
  shape?: string
  notes?: string
  boxCount?: number
  estimatedPrepMinutes?: number
  referenceImages?: string[]
  printImage?: string
}

export interface CheckoutPayload {
  customerId: string
  branchId: string
  items: CheckoutItem[]
  deliveryType: DeliveryType
  targetDate: string
  deliveryAddress?: string
  couponCode?: string
  overrideDeliveryCharge?: number // Only valid if context.canOverrideDelivery
  overrideDiscount?: number // Only valid if context.canOverrideDiscount
  isPriority?: boolean
  customerNotes?: string
  internalNotes?: string
  paymentMethod: PaymentMethod
  paymentType: PaymentType
  isPendingPayment?: boolean
  payments?: { method: PaymentMethod, amount: number }[]
  idempotencyKey?: string
  type?: 'ORDER' | 'QUOTE'
  isFarDistance?: boolean
  deliveryDistanceKm?: number
  deliveryLatitude?: number
  deliveryLongitude?: number
}

export class StorefrontEngine {
  /**
   * Calculates the delivery charge based on distance.
   *
   * Tier 1: 0 – 5 km   → ₹100 flat
   * Tier 2: 5 – 10 km  → ₹150 flat
   * Tier 3: > 10 km    → ₹150 base + ₹10 per km beyond 10 km (rounded up)
   *
   * @param distanceKm - Distance from branch to delivery address in km.
   * @returns Delivery charge in INR.
   */
  static calculateDistanceBasedDeliveryCharge(distanceKm: number): number {
    if (distanceKm <= 5) {
      return 100
    } else if (distanceKm <= 10) {
      return 150
    } else {
      const extraKm = Math.ceil(distanceKm - 10)
      return 150 + (extraKm * 10)
    }
  }

  /**
   * Processes a checkout request and creates an Order.
   * Enforces business rules based on the provided CheckoutContext.
   */
  static async processCheckout(context: CheckoutContext, payload: CheckoutPayload) {
    if (payload.items.length === 0) {
      throw new Error('Order must contain at least one item.')
    }

    // 0. Fast-Path Idempotency Check BEFORE coupon usageLimit / branch / stock validation
    // so retrying a timed-out request with the same idempotencyKey replays cleanly even for 1-use coupons.
    if (payload.idempotencyKey) {
      const existingOrder = await prisma.order.findUnique({
        where: { idempotencyKey: payload.idempotencyKey },
        include: { items: true, customer: true, branch: true, payments: true }
      })
      if (existingOrder) {
        return existingOrder
      }
    }

    // 1. Resolve Fulfillment Branch
    // BUSINESS RULE:
    // - Website Online Delivery orders are fulfilled from Central Outlet (Uma Branch).
    // - Sales POS & Admin POS orders are fulfilled from the active POS branch where staff is logged in (e.g., Khanderao POS -> Khanderao Branch).
    let branch;
    if (payload.deliveryType === DeliveryType.DELIVERY && context.source === OrderSource.WEBSITE) {
      // Enforce Uma as central fulfillment outlet for public website delivery orders
      branch = await prisma.branch.findFirst({
        where: { isActive: true, OR: [{ code: 'UMA' }, { name: { contains: 'Uma', mode: 'insensitive' } }] }
      })
      if (!branch) {
        throw new Error('Uma Branch (delivery fulfillment outlet) is not configured or inactive.')
      }
    } else {
      // First try to find by exact ID (if frontend sent a real CUID)
      branch = payload.branchId ? await prisma.branch.findUnique({ where: { id: payload.branchId } }) : null

      if (!branch && payload.branchId) {
        // Find by mapping the canonical ID back to the real DB ID or Code (covers CUIDs & legacy codes KHD/VAR/ELL)
        const canonicalId = toBranchId(payload.branchId);
        const branchCodeCandidates: Record<string, string[]> = {
          khanderao: ['khanderao', 'cmswuiita00011su3977ajl1z', 'KHD', 'KHM', 'B_KHM'],
          varasiya: ['varasiya', 'warasiya', 'cmswuiiu000021su3kv1mr41f', 'WAR', 'VAR'],
          elora: ['elora', 'ellora', 'cmswuiiun00031su3vfrn9eq5', 'ELR', 'ELL'],
          uma: ['uma', 'UMA'],
        };
        const candidates = Array.from(new Set([
          payload.branchId,
          canonicalId,
          getBranchNumericCode(canonicalId),
          ...(branchCodeCandidates[canonicalId] || []),
        ]));
        branch = await prisma.branch.findFirst({
          where: {
            OR: [
              { id: { in: candidates } },
              ...candidates.map(c => ({ code: { equals: c, mode: 'insensitive' as const } })),
            ]
          }
        })
      }

      if ((!branch || !branch.isActive) && context.source === OrderSource.WEBSITE) {
        // Fallback to central Uma branch only for public website when branch param is omitted/stale
        branch = await prisma.branch.findFirst({
          where: { isActive: true, OR: [{ code: 'UMA' }, { name: { contains: 'Uma', mode: 'insensitive' } }] }
        })
      }

      if (!branch || !branch.isActive) {
        throw new Error('Selected branch is invalid or inactive.')
      }
    }

    // Fetch Settings + Catalog + Vendors in parallel for fast, smooth checkout
    const productIds = payload.items.map(i => i.productId)
    const [
      gstRateStr,
      defaultDeliveryStr,
      flatDeliveryStr,
      deliveryRadiusStr,
      freeDeliveryThresholdStr,
      storeAcceptingOrders,
      maintenanceMode,
      products,
      designs,
      allVendors,
    ] = await Promise.all([
      SettingsService.getSettingValueByKey('GST_RATE', '0'),
      SettingsService.getSettingValueByKey('DELIVERY_CHARGE', '100'),
      SettingsService.getSettingValueByKey('flat_delivery_fee', ''),
      SettingsService.getSettingValueByKey('delivery_radius_km', '20'),
      SettingsService.getSettingValueByKey('free_delivery_threshold', '0'),
      SettingsService.getSettingValueByKey('STORE_ACCEPTING_ORDERS', 'true'),
      SettingsService.getSettingValueByKey('maintenance_mode', 'false'),
      prisma.product.findMany({ where: { id: { in: productIds } }, include: { category: true } }),
      prisma.design.findMany({ where: { id: { in: productIds } } }),
      prisma.user.findMany({
        where: { role: { in: ['VENDOR_FLORIST', 'VENDOR_PHOTO', 'VENDOR_ACRYLIC'] }, status: 'ACTIVE' }
      }),
    ])

    const gstRate = parseFloat(gstRateStr) || 0
    const defaultDeliveryCharge =
      flatDeliveryStr !== '' && Number.isFinite(parseFloat(flatDeliveryStr))
        ? Math.max(0, parseFloat(flatDeliveryStr))
        : (parseFloat(defaultDeliveryStr) || 100)
    const maxDeliveryRadiusKm = Math.max(1, parseFloat(deliveryRadiusStr) || 20)
    const freeDeliveryThreshold = Math.max(0, parseFloat(freeDeliveryThresholdStr) || 0)

    if (context.source === OrderSource.WEBSITE && (storeAcceptingOrders !== 'true' || maintenanceMode === 'true')) {
      throw new Error('Online ordering is temporarily paused for maintenance. Please try again shortly or call the store.')
    }

    let subtotal = 0
    let totalTax = 0
    const allChildItemsToCreate: any[] = []

    // Look up active brownie tray piecePrice for this branch so POS cannot spoof brownie prices via frontendPrice
    const hasBrowniePieceItem = payload.items.some(i => i.productId === 'brownie-piece');
    let activeBrowniePiecePrice: number | null = null;
    if (hasBrowniePieceItem && typeof (prisma as any).brownieTray?.findMany === 'function') {
      const now = new Date();
      const candidateTrays = await prisma.brownieTray.findMany({
        where: {
          branchId: branch.id,
          status: 'CUT_INTO_PIECES',
        },
        orderBy: { createdAt: 'asc' },
        select: { piecePrice: true, totalPieces: true, soldPieces: true, bestBeforeDate: true },
      });
      const usableTray =
        candidateTrays.find(
          (t) => t.soldPieces < t.totalPieces && (!t.bestBeforeDate || new Date(t.bestBeforeDate) >= now)
        ) || candidateTrays[0];
      if (usableTray && Number(usableTray.piecePrice) > 0) {
        activeBrowniePiecePrice = Number(usableTray.piecePrice);
      }
    }

    // Pre-fetch barcode InventoryUnits so POS barcode sales automatically resolve authoritative DB sellingPrice
    const barcodeUnitMap = new Map<string, { itemTitle: string; sellingPrice: any; status: string; bestBeforeDate: Date | null }>();
    const extractItemBarcode = (it: any): string | null => {
      if (it.barcode) return String(it.barcode).trim().toUpperCase();
      if (it.barcodeText) return String(it.barcodeText).trim().toUpperCase();
      if (typeof it.productId === 'string' && it.productId.startsWith('barcode-')) {
        return it.productId.slice('barcode-'.length).trim().toUpperCase();
      }
      if (typeof it.notes === 'string') {
        const m = it.notes.match(/(?:\[BARCODE:|Barcode:\s*)([A-Z0-9-]+)/i);
        if (m) return m[1].trim().toUpperCase();
      }
      return null;
    };
    const requestedBarcodes = Array.from(new Set(payload.items.map(extractItemBarcode).filter((b): b is string => Boolean(b))));
    if (requestedBarcodes.length > 0 && typeof (prisma as any).inventoryUnit?.findMany === 'function') {
      const units = await prisma.inventoryUnit.findMany({
        where: { barcode: { in: requestedBarcodes } },
        select: { barcode: true, itemTitle: true, sellingPrice: true, status: true, bestBeforeDate: true },
      });
      for (const u of units) {
        barcodeUnitMap.set(u.barcode.trim().toUpperCase(), u);
      }
    }

    const orderItemsData = payload.items.map(item => {
      if (!Number.isFinite(item.quantity) || item.quantity < 1) {
        throw new Error(`Invalid quantity for item ${item.productId}: quantity must be at least 1.`);
      }
      if (item.overridePrice !== undefined && (!Number.isFinite(item.overridePrice) || item.overridePrice < 0)) {
        throw new Error(`Invalid override price for item ${item.productId}: price cannot be negative.`);
      }
      if (item.frontendPrice !== undefined && (!Number.isFinite(item.frontendPrice) || item.frontendPrice < 0)) {
        throw new Error(`Invalid price for item ${item.productId}: price cannot be negative.`);
      }

      let product = products.find(p => p.id === item.productId)
      const design = designs.find(d => d.id === item.productId)

      const isRealProduct = !!product;

      // MOCK product for designs, custom cakes, B2B wholesale items, inventory barcode items, brownies, and hot bakes
      const isBarcodeOrCounterItem = Boolean(
        item.productId?.startsWith('barcode-') ||
        (item as any).barcode ||
        (item.notes && item.notes.includes('BARCODE:')) ||
        (item.productId?.length === 25 && item.productId?.startsWith('cmw')) ||
        item.productId === 'brownie-piece' ||
        item.productId?.startsWith('hot-bake-') ||
        (item as any).isHotBake
      );

      if (!product && (design || item.designId || item.productId === 'custom-cake-studio' || item.productId.startsWith('custom-') || item.productId.startsWith('b2b-') || isBarcodeOrCounterItem)) {
        // SECURITY: On public WEBSITE non-quote orders, only DB-backed Design records are allowed;
        // unbacked custom/counter/b2b items must never pull prices from frontend payload.
        const isWebsiteNonQuote = context.source === OrderSource.WEBSITE && payload.type !== 'QUOTE';
        if (isWebsiteNonQuote && !design) {
          throw new Error(`Product ${item.productId} cannot be ordered directly online without a verified price quote.`);
        }

        let autoRequiredVendors = Array.isArray((item as any).requiredVendors) ? [...(item as any).requiredVendors] : []
        if ((design?.isPhotoCake || item.printImage || item.productId === 'custom-photo-cake') && !autoRequiredVendors.includes('VENDOR_PHOTO')) {
          autoRequiredVendors.push('VENDOR_PHOTO')
        }

        const defaultItemName = item.productId === 'brownie-piece'
          ? 'Walnut Brownie Piece'
          : item.productId?.startsWith('hot-bake-')
            ? (extractHotBakeItemName({ productId: item.productId, name: (item as any).name, notes: item.notes }) || 'Fresh Hot Bake Puff')
            : isBarcodeOrCounterItem
              ? ((item as any).name || 'Counter Fresh Cake')
              : item.productId.startsWith('b2b-')
                ? 'B2B Wholesale Item'
                : item.productId === 'custom-photo-cake'
                  ? ((item as any).name || 'Photo Cake')
                  : 'Custom Cake';

        const hasPermittedOverride = Boolean(
          context.canOverridePrice &&
          item.overridePrice !== undefined &&
          context.source !== OrderSource.WEBSITE
        );

        let resolvedBasePrice: number | any;
        if (context.source === OrderSource.WEBSITE) {
          resolvedBasePrice = design?.basePrice || 0;
        } else if (item.productId === 'brownie-piece') {
          if (hasPermittedOverride) {
            resolvedBasePrice = Math.max(0, Number(item.overridePrice));
          } else {
            if (item.frontendPrice !== undefined && item.frontendPrice <= 0) {
              throw new Error('Invalid price for item brownie-piece: price must be greater than 0.');
            }
            // Enforce authoritative tray piecePrice when overridePrice is not explicitly provided
            resolvedBasePrice = activeBrowniePiecePrice ?? 80;
          }
        } else if (hasPermittedOverride) {
          resolvedBasePrice = Math.max(0, Number(item.overridePrice));
        } else {
          const itemBc = extractItemBarcode(item);
          const matchedUnit = itemBc ? barcodeUnitMap.get(itemBc) : undefined;
          if (item.frontendPrice !== undefined && item.frontendPrice <= 0) {
            throw new Error(`Invalid price for item ${item.productId}: price must be greater than 0.`);
          }
          resolvedBasePrice =
            (matchedUnit && Number(matchedUnit.sellingPrice) > 0 ? Number(matchedUnit.sellingPrice) : undefined) ??
            item.frontendPrice ??
            (design?.basePrice ? Number(design.basePrice) : 0);
          if (payload.type !== 'QUOTE' && Number(resolvedBasePrice) <= 0) {
            throw new Error(`Invalid price for item ${item.productId}: price must be greater than 0.`);
          }
        }

        product = {
          id: item.productId,
          name: design?.name || item.designName || defaultItemName,
          basePrice: resolvedBasePrice,
          weightConfig: design?.weightConfig || null,
          availableForSale: true,
          isArchived: false,
          thumbnail: design?.imageUrl || item.designImageUrl || null,
          requiredVendors: autoRequiredVendors
        } as any
      }

      if (!product || !product.availableForSale || product.isArchived) {
        console.error('[StorefrontEngine] Product Validation Failed!', {
          itemId: item.productId,
          foundProduct: !!product,
          availableForSale: product?.availableForSale,
          isArchived: product?.isArchived,
          cartItemContext: item
        });
        throw new Error(`Product ${item.productId} is not available.`)
      }

      // Base pricing logic
      let unitPrice = 0;
      let usedWeightConfig = false;

      const metaPieceCheck = isPieceOrNonWeightItem({
        productName: product?.name,
        variant: (item as any).variant,
        categoryId: (product as any)?.categoryId,
        category: (product as any)?.category,
        requiredVendors: (product as any)?.requiredVendors,
        sku: (product as any)?.sku,
      });

      // On public WEBSITE, only true non-weight items may use piece pricing; never allow weight=0 to downgrade a weight-priced cake.
      // For POS barcode inventory units, sellingPrice is already the final weight+flavor price, so treat as fixed-price piece item.
      const itemBcForPricing = extractItemBarcode(item);
      const isMatchedBarcodeUnit = Boolean(itemBcForPricing && barcodeUnitMap.has(itemBcForPricing));
      const isPieceItem = context.source === OrderSource.WEBSITE
        ? metaPieceCheck
        : (item.weight === 0 || item.productId === 'brownie-piece' || isMatchedBarcodeUnit || metaPieceCheck);

      if (!isPieceItem && context.source === OrderSource.WEBSITE && payload.type !== 'QUOTE') {
        if (!Number.isFinite(item.weight) || !ALLOWED_CAKE_WEIGHTS.has(item.weight)) {
          throw new Error(`Invalid cake weight (${item.weight} kg) for ${product.name}.`);
        }
      }

      if (isPieceItem) {
        unitPrice = Number(product.basePrice || 0);
        usedWeightConfig = true;
      } else if ((product as any).weightConfig) {
        try {
          const wc: any = typeof (product as any).weightConfig === 'string' ? JSON.parse((product as any).weightConfig) : (product as any).weightConfig;
          if (wc && typeof wc === 'object' && Object.keys(wc).length > 0) {
            const weightKey = item.weight.toString();
            if (wc[weightKey] && wc[weightKey].price) {
              unitPrice = Number(wc[weightKey].price);
              usedWeightConfig = true;
            }
          }
        } catch (e) { }
      }

      if (!usedWeightConfig) {
        // Tiered multiplier matching frontend
        const basePricesByWeight: Record<string, number> = {
          "0.25": 350, "0.5": 600, "0.75": 850, "1": 1100, "1.5": 1600,
          "2": 2100, "2.5": 2600, "3": 3000, "3.5": 3500, "4": 4000,
          "4.5": 4400, "5": 4800, "5.5": 5250, "6": 5700, "6.5": 6150,
          "7": 6600, "7.5": 7000, "8": 7450, "8.5": 7900, "9": 8300,
          "9.5": 8750, "10": 9200,
        };

        let scale = 1;
        const weightStr = item.weight.toString();
        if (basePricesByWeight[weightStr]) {
          scale = basePricesByWeight[weightStr] / 600; // 600 is the standard 0.5kg base
        } else {
          // Fallback linear scaling
          scale = item.weight / 0.5;
        }

        unitPrice = Number(product.basePrice) * scale;
      }

      // Add flavour surcharge (only for cakes with weight)
      if (item.flavor && !isPieceItem && item.weight > 0) {
        const surcharge = getFlavourSurcharge(item.flavor, item.weight)
        unitPrice += surcharge
      }

      // Apply override if permitted (strictly for internal staff POS/Admin, NEVER for public WEBSITE)
      if (context.canOverridePrice && item.overridePrice !== undefined && context.source !== OrderSource.WEBSITE) {
        if (payload.type !== 'QUOTE' && item.overridePrice <= 0) {
          throw new Error(`Invalid override price for item ${product?.name || item.productId}: price must be greater than 0.`);
        }
        unitPrice = Math.max(0, item.overridePrice);
      }

      // If it's a Quote from the public website, line price should be 0 because the Sales team will set it later.
      // If it's from POS/Sales, respect the provided or calculated price.
      if (payload.type === 'QUOTE' && context.source === OrderSource.WEBSITE) {
        unitPrice = 0;
      } else if (context.source === OrderSource.WEBSITE && unitPrice <= 0) {
        throw new Error(`Invalid price for item ${product?.name || item.productId}. Please refresh cart and try again.`);
      }

      const lineTotal = unitPrice * item.quantity
      subtotal += lineTotal

      // Calculate tax as INCLUSIVE (frontend prices already include tax)
      const lineTax = (lineTotal * gstRate) / (100 + gstRate)
      totalTax += lineTax

      // Generate Child Items for Vendors if product requires them
      // IMPORTANT: Customer-side (WEBSITE) orders must NEVER auto-assign vendors.
      // Vendor tasks are a back-office concern — only POS / admin staff trigger them explicitly.
      const parentItemId = crypto.randomUUID()
      const isWebsiteOrder = context.source === OrderSource.WEBSITE

      const dbRequiredVendors = isWebsiteOrder ? [] : ((product as any)?.requiredVendors || [])
      const itemRequiredVendors = isWebsiteOrder ? [] : ((item as any).requiredVendors || [])
      const mergedRequiredVendors = Array.from(new Set([...dbRequiredVendors, ...itemRequiredVendors]))

      if (mergedRequiredVendors.length > 0) {
        const vendorNotes: Record<string, string> = (item as any).vendorNotes || {};
        for (const vRole of mergedRequiredVendors) {
          const vendor = allVendors.find(v => v.role === vRole)
          const vendorNote = vendorNotes[vRole as string] || (item.notes ? item.notes : '');
          const componentPrefix = (vRole as string).replace('VENDOR_', '');
          const itemImg = product.thumbnail || (item as any).image || design?.imageUrl || (item as any).designImageUrl || null;
          const designImg = design?.imageUrl || (item as any).designImageUrl || null;

          allChildItemsToCreate.push({
            parentItemId,
            productName: `${componentPrefix} Component`,
            price: 0,
            quantity: item.quantity,
            weight: 0, // use 0 not null since weight is Float (not nullable) in schema
            notes: vendorNote || null,
            image: itemImg,
            designImageUrl: designImg,
            status: payload.type === 'QUOTE' ? OrderItemStatus.PENDING : OrderItemStatus.WAITING_FOR_CHEF,
            assignedVendorId: vendor ? vendor.id : null,
          })
        }
      }

      const itemNotesUpper = (item.notes || '').toUpperCase();
      const itemIsInstantCounter =
        context.source === OrderSource.POS &&
        payload.type !== 'QUOTE' &&
        (
          (item.productId || '').startsWith('hot-bake-') ||
          item.productId === 'brownie-piece' ||
          (item.productId || '').startsWith('barcode-') ||
          Boolean((item as any).barcode || (item as any).barcodeText) ||
          itemNotesUpper.includes('[HOT_BAKE:') ||
          itemNotesUpper.includes('[BROWNIE_TRAY_PIECE]') ||
          itemNotesUpper.includes('[BARCODE:')
        );
      const itemStatus = payload.type === 'QUOTE'
        ? OrderItemStatus.PENDING
        : itemIsInstantCounter
          ? (payload.deliveryType === DeliveryType.DELIVERY ? OrderItemStatus.READY_FOR_PICKUP : OrderItemStatus.DELIVERED)
          : OrderItemStatus.WAITING_FOR_CHEF;

      return {
        id: parentItemId,
        productId: isRealProduct ? product.id : undefined,
        productName: product.name,
        price: unitPrice,
        tax: lineTax,
        quantity: item.quantity,
        weight: isPieceItem ? 0 : item.weight,
        flavor: (isPieceItem && (item.flavor === 'Regular' || !item.flavor)) ? null : (item.flavor || null),
        messageOnCake: item.messageOnCake,
        image: product.thumbnail,
        designId: design ? design.id : item.designId,
        designCode: design ? design.code : item.designCode,
        designName: design ? design.name : item.designName,
        designImageUrl: design ? design.imageUrl : item.designImageUrl,
        shape: item.shape,
        notes: item.notes,
        boxCount: item.boxCount || 1,
        status: itemStatus,
        estimatedPrepMinutes: item.estimatedPrepMinutes || 0,
        media: {
          create: [
            ...(item.referenceImages || []).map(url => ({ type: MediaType.REFERENCE, url })),
            // printImage may be a pipe-joined (or legacy comma-joined) list of URLs (from QuickBuyForm photo cake upload)
            // Split safely without breaking Cloudinary transform commas (e.g. f_auto,q_auto,w_1200)
            ...(item.printImage
              ? item.printImage.split(/\||,(?=https?:\/\/|\/)/).map(u => u.trim()).filter(Boolean).map(url => ({ type: MediaType.PRODUCTION, url }))
              : []
            )
          ]
        }
      }
    })

    // 3. Delivery & Distance Calculation
    let deliveryCharge = 0
    let calculatedDistanceKm: number | undefined = context.source === OrderSource.WEBSITE ? undefined : payload.deliveryDistanceKm;
    let calculatedIsFarDistance: boolean = payload.isFarDistance || false;

    if (payload.deliveryType === DeliveryType.DELIVERY) {
      // Staff override takes full priority — skip all distance logic
      if (context.canOverrideDelivery && payload.overrideDeliveryCharge !== undefined) {
        deliveryCharge = payload.overrideDeliveryCharge
      } else {
        // Compute authoritative distance on server (never blindly trust browser distance on WEBSITE)
        if (context.source === OrderSource.WEBSITE) {
          let serverDistanceKm: number | undefined = undefined;
          if (payload.deliveryAddress && branch.address) {
            try {
              const distanceProvider = DistanceFactory.getProvider();
              const distanceResult = await distanceProvider.calculateDistance(branch.address, payload.deliveryAddress);
              serverDistanceKm = distanceResult.distanceKm;
              calculatedIsFarDistance = distanceResult.isFarDistance;
            } catch {
              // Google Maps provider not active — fall back to authoritative branch-to-coordinate Haversine road estimate
            }
          }
          if (serverDistanceKm === undefined && typeof payload.deliveryLatitude === 'number' && typeof payload.deliveryLongitude === 'number') {
            serverDistanceKm = computeBranchRoadDistanceKm(branch.id, payload.deliveryLatitude, payload.deliveryLongitude);
          }

          if (serverDistanceKm !== undefined) {
            // Accept browser OSRM distance only when >= server straight/road lower-bound so it can never be lowered via Console
            calculatedDistanceKm = payload.deliveryDistanceKm !== undefined
              ? Math.max(payload.deliveryDistanceKm, serverDistanceKm)
              : serverDistanceKm;
            calculatedIsFarDistance = calculatedDistanceKm > 20;
          } else {
            calculatedDistanceKm = undefined;
          }
        } else if (calculatedDistanceKm === undefined && payload.deliveryAddress && branch.address) {
          try {
            const distanceProvider = DistanceFactory.getProvider();
            const distanceResult = await distanceProvider.calculateDistance(branch.address, payload.deliveryAddress);
            calculatedDistanceKm = distanceResult.distanceKm;
            calculatedIsFarDistance = distanceResult.isFarDistance;
          } catch (error) {
            console.error('[DistanceProvider] Failed to calculate distance:', error);
          }
        }

        if (calculatedDistanceKm !== undefined) {
          // BUSINESS RULE: Delivery distance capped at configured maxDeliveryRadiusKm (default 20km)
          if (calculatedDistanceKm > maxDeliveryRadiusKm) {
            throw new Error(`Delivery distance (${calculatedDistanceKm.toFixed(1)}km) exceeds ${maxDeliveryRadiusKm}km. For orders outside Vadodara, please contact Owner Rishi Bhai at +91 97126 32132 to proceed.`);
          }
          // Apply tiered distance-based pricing:
          // 0–5 km → ₹100 | 5–10 km → ₹150 | >10 km → ₹150 + ₹10/km beyond 10
          deliveryCharge = StorefrontEngine.calculateDistanceBasedDeliveryCharge(calculatedDistanceKm)
          console.log(`[DeliveryCharge] ${calculatedDistanceKm} km → ₹${deliveryCharge}`)
        } else {
          // No verified distance data available — fall back to the flat setting
          deliveryCharge = defaultDeliveryCharge
          console.warn('[DeliveryCharge] Distance unknown — using flat DELIVERY_CHARGE setting:', defaultDeliveryCharge)
        }

        if (freeDeliveryThreshold > 0 && subtotal >= freeDeliveryThreshold) {
          deliveryCharge = 0
        }
      }
    }
    // (Removed: We no longer force deliveryCharge to 0 for Quotes, so the delivery fee is preserved)

    // 4. Coupons & Discounts Calculation
    let discount = 0
    let couponId: string | undefined = undefined

    // Apply manual override first if permitted
    if (context.canOverrideDiscount && payload.overrideDiscount !== undefined) {
      discount = payload.overrideDiscount
    } else if (payload.couponCode) {
      if (context.source === OrderSource.WEBSITE) {
        const couponEnabledVal = await SettingsService.getSettingValueByKey('couponEnabled', 'true');
        if (couponEnabledVal === 'false') {
          throw new Error('Promo codes are currently disabled.');
        }
      }
      const normalizedCouponCode = payload.couponCode.trim().toUpperCase();
      const coupon = await prisma.coupon.findFirst({
        where: { code: { equals: normalizedCouponCode, mode: 'insensitive' } }
      })
      if (!coupon || !coupon.isActive) {
        throw new Error('Invalid or inactive coupon code.')
      }

      const now = new Date()
      if (coupon.validFrom && now < new Date(coupon.validFrom)) {
        throw new Error('This coupon is not active yet.')
      }
      if (coupon.validUntil && now > new Date(coupon.validUntil)) {
        throw new Error('This coupon has expired.')
      }
      if (coupon.applicableBranchId && toBranchId(coupon.applicableBranchId) !== toBranchId(branch.id)) {
        throw new Error('This coupon is not valid for the selected branch.')
      }
      if (coupon.usageLimit !== null && coupon.usageLimit !== undefined && coupon.usedCount >= coupon.usageLimit) {
        throw new Error('This coupon has reached its maximum usage limit.')
      }

      // Check min order value
      if (coupon.minOrderValue && subtotal < Number(coupon.minOrderValue)) {
        throw new Error(`Minimum order value for this coupon is ₹${coupon.minOrderValue}`)
      }

      // Apply discount (capped at subtotal and rounded to 2 decimals)
      if (coupon.discountType === 'PERCENTAGE') {
        let calcDiscount = (subtotal * Number(coupon.discountValue)) / 100
        if (coupon.maxDiscount && calcDiscount > Number(coupon.maxDiscount)) {
          calcDiscount = Number(coupon.maxDiscount)
        }
        discount = Math.round(Math.max(0, Math.min(calcDiscount, subtotal)) * 100) / 100
      } else {
        discount = Math.round(Math.max(0, Math.min(Number(coupon.discountValue), subtotal)) * 100) / 100
      }
      couponId = coupon.id
    }

    // 5. Final Totals (Tax is inclusive, so we do not add totalTax to totalAmount)
    discount = Math.max(0, Math.min(discount, subtotal + deliveryCharge))
    const totalAmount = Math.max(0, subtotal + deliveryCharge - discount)

    // 6. Idempotency Fast-Path Check (re-checked under advisory lock inside transaction below)
    if (payload.idempotencyKey) {
      const existingOrder = await prisma.order.findUnique({
        where: { idempotencyKey: payload.idempotencyKey },
        include: { items: true, customer: true, branch: true, payments: true }
      })
      if (existingOrder) {
        return existingOrder
      }
    }

    const allItemsAreInstantCounter =
      context.source === OrderSource.POS &&
      payload.type !== 'QUOTE' &&
      payload.items.length > 0 &&
      payload.items.every((item) => {
        const pid = item.productId || '';
        const notesUpper = (item.notes || '').toUpperCase();
        return (
          pid.startsWith('hot-bake-') ||
          pid === 'brownie-piece' ||
          pid.startsWith('barcode-') ||
          Boolean((item as any).barcode || (item as any).barcodeText) ||
          notesUpper.includes('[HOT_BAKE:') ||
          notesUpper.includes('[BROWNIE_TRAY_PIECE]') ||
          notesUpper.includes('[BARCODE:')
        );
      });

    // Hot Bakes check for Driver Routing (skip for instant counter sales already in branch stock)
    const hasHotBakes = !allItemsAreInstantCounter && products.some(p => p.categoryId === 'cmuts899k0000ygu3pigymkyy');
    let finalInternalNotes = payload.internalNotes || '';
    if (hasHotBakes) {
      finalInternalNotes = `[HOT BAKES] PICK UP FROM WARASIYA FACTORY. ${finalInternalNotes}`.trim();
    }

    // 7. Transactional Order Creation
    let isIdempotentReplay = false;
    const order = await prisma.$transaction(async (tx) => {
      // Serialize concurrent requests sharing the same idempotencyKey via schema-independent advisory xact lock
      if (payload.idempotencyKey) {
        if (typeof (tx as any).$executeRaw === 'function') {
          await (tx as any).$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`idem:${payload.idempotencyKey}`}))`;
        }
        const existingInTx = await tx.order.findUnique({
          where: { idempotencyKey: payload.idempotencyKey },
          include: { items: true, customer: true, branch: true, payments: true }
        });
        if (existingInTx) {
          isIdempotentReplay = true;
          return existingInTx;
        }
      }

      const isWebsiteDraft = context.source === OrderSource.WEBSITE && payload.type !== 'QUOTE';
      const isQuote = payload.type === 'QUOTE';

      // Atomically claim limited coupon usage inside transaction using advisory lock + Prisma (schema-safe)
      // For WEBSITE pre-payment DRAFT orders, validate eligibility now and increment usedCount upon payment verification
      if (couponId) {
        if (typeof (tx as any).$executeRaw === 'function') {
          await (tx as any).$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`coupon:${couponId}`}))`;
        }
        if (typeof (tx as any).coupon?.findUnique === 'function') {
          const freshCoupon = await tx.coupon.findUnique({ where: { id: couponId } });
          if (
            !freshCoupon ||
            !freshCoupon.isActive ||
            (freshCoupon.usageLimit !== null &&
              freshCoupon.usageLimit !== undefined &&
              freshCoupon.usedCount >= freshCoupon.usageLimit)
          ) {
            throw new Error('This coupon has reached its maximum usage limit or is inactive.');
          }
        }
        if (!isWebsiteDraft && typeof (tx as any).coupon?.update === 'function') {
          await tx.coupon.update({
            where: { id: couponId },
            data: { usedCount: { increment: 1 } },
          });
        }
      }

      const orderNum = await generateSequentialOrderNumber(tx, branch.id);
      // Create Order
      const newOrder = await tx.order.create({
        data: {
          orderNumber: orderNum,
          trackingId: `GCS-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
          customerId: payload.customerId,
          branchId: branch.id,
          source: context.source,
          createdById: context.createdById,
          isPriority: context.canAssignPriority ? payload.isPriority : false,
          customerNotes: payload.customerNotes || (payload.items?.find(i => i.notes)?.notes) || null,
          internalNotes: finalInternalNotes,
          type: payload.type || 'ORDER',
          status: isQuote
            ? OrderStatus.QUOTE_DRAFT
            : allItemsAreInstantCounter
              ? (payload.deliveryType === DeliveryType.DELIVERY ? OrderStatus.READY_FOR_PICKUP : OrderStatus.COMPLETED)
              : (context.source === 'POS' ? OrderStatus.WAITING_FOR_CHEF : (isWebsiteDraft ? OrderStatus.DRAFT : OrderStatus.NEW)),
          deliveryType: payload.deliveryType,
          targetDate: new Date(payload.targetDate),
          deliveryAddress: payload.deliveryAddress,
          subtotal,
          deliveryCharge,
          discount,
          totalAmount,
          couponId,
          idempotencyKey: payload.idempotencyKey,
          isFarDistance: calculatedIsFarDistance,
          deliveryDistanceKm: calculatedDistanceKm,
          deliveryLatitude: payload.deliveryLatitude,
          deliveryLongitude: payload.deliveryLongitude,
          items: {
            create: orderItemsData
          },
          ...(() => {
            // Quotes must NEVER record an upfront payment or ledger entry before customer pays the quote link.
            if (isQuote) {
              return {};
            }

            // Helper to determine if a payment should be instantly marked SUCCESS (and get a ledger entry)
            const getInitialStatus = (method: PaymentMethod): 'SUCCESS' | 'PENDING' => {
              if (context.source === 'POS') {
                if (method === 'CASH' || method === 'UPI' || method === 'CARD' || method === 'MANUAL') return 'SUCCESS';
                // Online gateways remain pending until webhook confirms
                return 'PENDING';
              }
              // Website, Admin, etc all start as pending
              return 'PENDING';
            };

            // Explicit Pending / Pay Later POS order: record ₹0 paid upfront so full amount stays as Pending Balance
            if (payload.isPendingPayment) {
              return {};
            }

            if (payload.payments && payload.payments.length > 0) {
              const paymentsData = payload.payments.map(p => {
                const status = getInitialStatus(p.method);
                return {
                  amount: p.amount,
                  method: p.method,
                  type: payload.paymentType,
                  status
                };
              });

              const ledgerEntriesData = paymentsData
                .filter(p => p.status === 'SUCCESS')
                .map(p => ({
                  amount: p.amount,
                  method: p.method,
                  type: 'PAYMENT' as const,
                  status: 'SUCCESS' as const,
                  actorId: context.createdById || null,
                  branchId: branch.id,
                  notes: `Initial payment at ${context.source}`
                }));

              return {
                payments: { create: paymentsData },
                ...(ledgerEntriesData.length > 0 ? { ledgerEntries: { create: ledgerEntriesData } } : {})
              };
            } else if (payload.paymentType === 'FULL' || payload.paymentType === 'ADVANCE') {
              const status = getInitialStatus(payload.paymentMethod);
              const isAdvance = payload.paymentType === 'ADVANCE';
              const initialAmount = isAdvance ? totalAmount / 2 : totalAmount;
              const paymentsData = {
                amount: initialAmount,
                method: payload.paymentMethod,
                type: isAdvance ? ('ADVANCE' as const) : ('FULL' as const),
                status
              };

              return {
                payments: { create: paymentsData },
                ...(status === 'SUCCESS' ? {
                  ledgerEntries: {
                    create: {
                      amount: initialAmount,
                      method: payload.paymentMethod,
                      type: 'PAYMENT' as const,
                      status: 'SUCCESS' as const,
                      actorId: context.createdById || null,
                      branchId: branch.id,
                      notes: `${isAdvance ? 'Advance' : 'Full'} payment at ${context.source}`
                    }
                  }
                } : {})
              };
            }
            return {};
          })()
        },
        include: { items: true, customer: true, branch: true, payments: true }
      })

      if (allChildItemsToCreate.length > 0) {
        await tx.orderItem.createMany({
          data: allChildItemsToCreate.map(c => ({
            ...c,
            orderId: newOrder.id
          }))
        })
      }

      // Pre-validation: Reject duplicate identical barcodes in checkout cart
      const seenBarcodes = new Set<string>();
      for (const item of payload.items) {
        let bc: string | null = (item as any).barcode || (item as any).barcodeText || null;
        if (!bc && item.productId && item.productId.startsWith('barcode-')) {
          bc = item.productId.replace('barcode-', '');
        }
        if (!bc && item.notes) {
          const match = item.notes.match(/(?:\[BARCODE:|Barcode:\s*)([A-Z0-9-]+)/i);
          if (match) bc = match[1];
        }
        if (bc) {
          const clean = bc.trim().toUpperCase();
          if (seenBarcodes.has(clean)) {
            throw new Error(`Duplicate barcode in checkout order: ${clean}`);
          }
          seenBarcodes.add(clean);
        }
      }

      // Deduct scanned Inventory Barcode Units, Brownie Trays, and Hot Bakes ONLY for finalized orders (never unpaid WEBSITE DRAFT or QUOTE)
      const hotBakeDeductions: HotBakeDeductionRecord[] = [];
      if (!isWebsiteDraft && !isQuote) for (const item of payload.items) {
        let barcodeText: string | null = (item as any).barcode || (item as any).barcodeText || null;
        if (!barcodeText && item.productId && item.productId.startsWith('barcode-')) {
          barcodeText = item.productId.replace('barcode-', '');
        }
        if (!barcodeText && item.notes) {
          const match = item.notes.match(/(?:\[BARCODE:|Barcode:\s*)([A-Z0-9-]+)/i);
          if (match) barcodeText = match[1];
        }

        if (barcodeText) {
          const unit = await tx.inventoryUnit.findUnique({
            where: { barcode: barcodeText.trim().toUpperCase() }
          });

          if (unit) {
            // Branch Isolation Guard: strictly prevent cross-branch selling
            if (unit.branchId !== newOrder.branchId) {
              throw new Error('Forbidden: This item belongs to a different branch.');
            }

            if (unit.status === 'SOLD') {
              throw new Error(`Double Scan Alert: Item "${unit.itemTitle}" (Barcode: ${unit.barcode}) was already sold in order #${unit.soldOrderId || 'prior checkout'}.`);
            }

            if (unit.status === 'DAMAGED') {
              throw new Error(`Cannot sell damaged item "${unit.itemTitle}" (Barcode: ${unit.barcode}). Reason: ${unit.damageReason || 'Marked Damaged'}.`);
            }

            const now = new Date();
            const isExpired = unit.status === 'EXPIRED' || Boolean(unit.bestBeforeDate && new Date(unit.bestBeforeDate) < now);
            if (isExpired) {
              throw new Error(`Cannot sell expired item "${unit.itemTitle}" (Barcode: ${unit.barcode}). Best before date was ${unit.bestBeforeDate ? new Date(unit.bestBeforeDate).toLocaleDateString() : 'past'}.`);
            }

            if (unit.status !== 'IN_STOCK') {
              throw new Error(`Double Scan Alert: Item "${unit.itemTitle}" (Barcode: ${unit.barcode}) is not in stock (status: ${unit.status}).`);
            }

            const resolvedSoldPrice =
              context.canOverridePrice && item.overridePrice !== undefined
                ? Math.max(0, Number(item.overridePrice))
                : Number(unit.sellingPrice) > 0
                  ? Number(unit.sellingPrice)
                  : Math.max(0, Number((item as any).frontendPrice || 0));

            const unitUpdate = await tx.inventoryUnit.updateMany({
              where: { id: unit.id, status: 'IN_STOCK' },
              data: {
                status: 'SOLD',
                soldAt: new Date(),
                soldOrderId: newOrder.id,
                soldPrice: resolvedSoldPrice
              }
            });

            if (unitUpdate.count === 0) {
              throw new Error(`Double Scan Alert: Item "${unit.itemTitle}" (Barcode: ${unit.barcode}) was already sold.`);
            }

            if (unitUpdate.count === 1) {
              await tx.inventoryBatch.update({
                where: { id: unit.batchId },
                data: {
                  soldQty: { increment: 1 },
                  closingQty: { decrement: 1 }
                }
              });

              console.log(`[StorefrontEngine] Successfully deducted inventory barcode "${barcodeText}" for order #${newOrder.orderNumber}`);
            }
          }
        }

        // 2. Brownie Piece Deduction (Multi-tray FIFO across active BrownieTrays at this branch)
        const isBrownie = item.productId === 'brownie-piece' ||
          item.productId.includes('brownie') ||
          (item.notes && item.notes.toLowerCase().includes('brownie'));

        if (isBrownie && !barcodeText) {
          if (typeof (tx as any).$executeRaw === 'function') {
            await (tx as any).$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`brownie:${toBranchId(newOrder.branchId)}`}))`;
          }

          const activeTrays = await tx.brownieTray.findMany({
            where: {
              branchId: { in: getBranchFilterValues(newOrder.branchId) },
              status: 'CUT_INTO_PIECES',
            },
            orderBy: { createdAt: 'asc' }
          });

          let neededPieces = item.quantity;
          const now = new Date();

          for (const activeTray of activeTrays) {
            if (activeTray.bestBeforeDate && new Date(activeTray.bestBeforeDate) < now) {
              continue;
            }

            const avail = Math.max(0, activeTray.totalPieces - activeTray.soldPieces);
            if (avail <= 0) continue;

            const take = Math.min(neededPieces, avail);
            const newSold = activeTray.soldPieces + take;
            const isCompleted = newSold >= activeTray.totalPieces;

            const trayUpdate = await tx.brownieTray.updateMany({
              where: {
                id: activeTray.id,
                soldPieces: activeTray.soldPieces,
              },
              data: {
                soldPieces: newSold,
                status: isCompleted ? 'COMPLETED' : 'CUT_INTO_PIECES',
                completedAt: isCompleted ? new Date() : null
              }
            });

            if (trayUpdate.count === 0) {
              throw new Error(`CONCURRENCY_ERROR: Brownie tray #${activeTray.trayCode} stock changed concurrently. Please retry.`);
            }

            neededPieces -= take;
            console.log(`[StorefrontEngine] Deducted ${take} brownie piece(s) from Tray #${activeTray.trayCode}. Remaining: ${Math.max(0, activeTray.totalPieces - newSold)}`);
            if (neededPieces === 0) break;
          }

          if (neededPieces > 0) {
            throw new Error(`Insufficient brownie pieces in stock at branch ${newOrder.branchId}. Short by: ${neededPieces}`);
          }
        }

        // 3. Hot Bakes / Puffs Inventory Deduction (Quantity-based multi-batch FIFO)
        // MUTUALLY EXCLUSIVE RULE:
        // - Instant Counter Bakes (`hot-bake-*` / `[HOT_BAKE:`): deduct branch counter inventory ONLY & auto-complete (NEVER sent to Warasiya Chef).
        // - Catalog Hot Fresh Bakes (`hot-bakes` category): sent to Warasiya Hot Bakes Chef to bake fresh (NEVER deducts branch counter inventory).
        const isExplicitCounterHotBake = Boolean(
          item.productId.startsWith('hot-bake-') ||
          (item.notes && item.notes.toUpperCase().includes('[HOT_BAKE:'))
        );

        if (!barcodeText && isExplicitCounterHotBake) {
          const matchedCatalogProduct = products.find(p => p.id === item.productId);
          const targetItemName = extractHotBakeItemName({
            productId: item.productId,
            productName: matchedCatalogProduct?.name,
            name: (item as any).name,
            notes: item.notes,
          });
          const deducted = await deductHotBakeBatchStockInTx(tx, {
            branchId: newOrder.branchId,
            targetName: targetItemName,
            quantity: item.quantity,
            strict: true,
          });
          hotBakeDeductions.push(...deducted);
        }
      }

      if (hotBakeDeductions.length > 0) {
        const deductionTag = formatHotBakeDeductionTag(hotBakeDeductions);
        const mergedInternalNotes = [newOrder.internalNotes || '', deductionTag].filter(Boolean).join(' ').trim();
        await tx.order.update({
          where: { id: newOrder.id },
          data: { internalNotes: mergedInternalNotes },
        });
        newOrder.internalNotes = mergedInternalNotes;
      }

      // Coupon usage was already atomically incremented at the start of this transaction under advisory lock

      // Record Timeline Event
      const timelineEvent = await tx.timeline.create({
        data: {
          orderId: newOrder.id,
          action: isQuote ? 'QUOTE_CREATED' : (isWebsiteDraft ? 'DRAFT_CREATED' : 'CREATED_VIA_STOREFRONT'),
          status: newOrder.status,
          nextState: newOrder.status,
          note: isQuote
            ? `Quote generated via ${context.source}`
            : allItemsAreInstantCounter
              ? `Instant counter sale completed at ${context.source}`
              : (isWebsiteDraft ? 'Awaiting online payment confirmation' : `Order received via ${context.source}`),
        }
      })

      // Publish TIMELINE_CREATED outbox event so NotificationService fires
      // IMPORTANT: Skip for POS orders (dispatched synchronously) and unpaid WEBSITE DRAFT orders (dispatched after payment confirms).
      if (!isQuote && !isWebsiteDraft && context.source !== OrderSource.POS) {
        await tx.outbox.create({
          data: {
            eventId: timelineEvent.id,
            eventType: 'TIMELINE_CREATED',
            eventVersion: '1.0',
            aggregateId: newOrder.id,
            payload: {
              ...timelineEvent,
              orderId: newOrder.id,
              orderNumber: newOrder.orderNumber,
              branchId: newOrder.branchId,
            } as any,
            status: 'PENDING',
          }
        })
      }

      // Record Forensic AuditLog
      await tx.auditLog.create({
        data: {
          action: 'ORDER_CREATED',
          reason: `Order created via ${context.source}`,
          actorId: context.createdById || null,
          tableName: 'Order',
          recordId: newOrder.id,
          newValue: { status: newOrder.status, totalAmount: newOrder.totalAmount },
          oldValue: {}
        }
      })

      // Dispatch Integration Event (Outbox)
      await OutboxService.publish(
        'OrderCreatedEvent',
        newOrder.id,
        {
          orderId: newOrder.id,
          orderNumber: newOrder.orderNumber,
          source: newOrder.source,
          totalAmount: newOrder.totalAmount
        },
        tx
      )

      return newOrder
    }, {
      maxWait: 15000,
      timeout: 30000
    })

    const io = (global as any).io;
    const isOrderDraft = order.status === OrderStatus.DRAFT;
    if (io && !isIdempotentReplay && payload.type !== 'QUOTE' && !isOrderDraft) {
      io.to(`branch_${order.branchId}`).emit('order_created');
      io.to('admin_global').emit('order_created');

      if (order.isFarDistance) {
        const alertPayload = {
          orderId: order.id,
          orderNumber: order.orderNumber,
          distanceKm: order.deliveryDistanceKm,
          branchId: order.branchId
        };
        // Emit to kitchen and delivery of that branch, plus global admins
        io.to(`branch_${order.branchId}_kitchen`).emit('far_distance_alert', alertPayload);
        io.to(`branch_${order.branchId}_delivery`).emit('far_distance_alert', alertPayload);
        io.to('admin_global').emit('far_distance_alert', alertPayload);
      }
    }

    if (!isIdempotentReplay && !isOrderDraft && context.source !== OrderSource.POS) {
      scheduleOutboxDrain();
    }

    return order
  }
}
