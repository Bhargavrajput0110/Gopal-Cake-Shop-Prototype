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
import { SettingsService } from '@/services/SettingsService'
import { toBranchId, generateSequentialOrderNumber, getBranchNumericCode, computeBranchRoadDistanceKm } from '@/lib/branches'
import { DistanceFactory } from '@/services/distance/DistanceFactory'
import { isPieceOrNonWeightItem } from '@/lib/itemUtils'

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
      branch = await prisma.branch.findUnique({ where: { id: payload.branchId } })
      
      if (!branch) {
        // Find by mapping the canonical ID back to the real DB ID or Code
        const canonicalId = toBranchId(payload.branchId);
        branch = await prisma.branch.findFirst({
          where: { 
            OR: [
              { id: canonicalId },
              { code: { equals: canonicalId, mode: 'insensitive' } },
              { code: { equals: getBranchNumericCode(canonicalId), mode: 'insensitive' } },
              { id: (canonicalId === 'varasiya' ? 'cmswuiiu000021su3kv1mr41f' : canonicalId === 'elora' ? 'cmswuiiun00031su3vfrn9eq5' : canonicalId === 'khanderao' ? 'khanderao' : 'uma') }
            ] 
          }
        })
      }
      
      if (!branch || !branch.isActive) {
        // Fallback to central Uma branch if active branch cannot be resolved
        branch = await prisma.branch.findFirst({
          where: { isActive: true, OR: [{ code: 'UMA' }, { name: { contains: 'Uma', mode: 'insensitive' } }] }
        })
      }

      if (!branch) {
        throw new Error('Selected branch is invalid or inactive.')
      }
    }

    // Fetch Settings
    const gstRateStr = await SettingsService.getSettingValueByKey('GST_RATE', '0')
    const gstRate = parseFloat(gstRateStr) || 0
    const defaultDeliveryStr = await SettingsService.getSettingValueByKey('DELIVERY_CHARGE', '100')
    const defaultDeliveryCharge = parseFloat(defaultDeliveryStr) || 100
    const storeAcceptingOrders = await SettingsService.getSettingValueByKey('STORE_ACCEPTING_ORDERS', 'true')

    if (context.source === OrderSource.WEBSITE && storeAcceptingOrders !== 'true') {
      throw new Error('Store is currently not accepting orders.')
    }

    // 2. Validate Items & Pricing
    const productIds = payload.items.map(i => i.productId)
    const products = await prisma.product.findMany({ where: { id: { in: productIds } }, include: { category: true } })
    const designs = await prisma.design.findMany({ where: { id: { in: productIds } } })
    
    const allVendors = await prisma.user.findMany({
      where: { role: { in: ['VENDOR_FLORIST', 'VENDOR_PHOTO', 'VENDOR_ACRYLIC'] }, status: 'ACTIVE' }
    });

    let subtotal = 0
    let totalTax = 0
    const allChildItemsToCreate: any[] = []

    const orderItemsData = payload.items.map(item => {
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

         let autoRequiredVendors = (item as any).requiredVendors || []
         if (design?.isPhotoCake && !autoRequiredVendors.includes('VENDOR_PHOTO')) {
            autoRequiredVendors.push('VENDOR_PHOTO')
         }
         
         const defaultItemName = item.productId === 'brownie-piece'
           ? 'Walnut Brownie Piece'
           : item.productId?.startsWith('hot-bake-')
           ? ((item as any).name || 'Fresh Hot Bake Puff')
           : isBarcodeOrCounterItem
           ? ((item as any).name || 'Counter Fresh Cake')
           : item.productId.startsWith('b2b-')
           ? 'B2B Wholesale Item'
           : 'Custom Cake';

         const resolvedBasePrice = context.source === OrderSource.WEBSITE
           ? (design?.basePrice || 0)
           : (item.overridePrice || item.frontendPrice || design?.basePrice || 0);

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
      const isPieceItem = context.source === OrderSource.WEBSITE
        ? metaPieceCheck
        : (item.weight === 0 || metaPieceCheck);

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
        } catch(e) {}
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
            status: OrderItemStatus.WAITING_FOR_CHEF,
            assignedVendorId: vendor ? vendor.id : null,
          })
        }
      }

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
        status: payload.type === 'QUOTE' ? OrderItemStatus.PENDING : OrderItemStatus.WAITING_FOR_CHEF,
        estimatedPrepMinutes: item.estimatedPrepMinutes || 0,
        media: {
          create: [
            ...(item.referenceImages || []).map(url => ({ type: MediaType.REFERENCE, url })),
            // printImage may be a comma-joined list of URLs (from QuickBuyForm photo cake upload)
            // Stored as PRODUCTION media so Photo Vendors can see it separated from the Chef's Reference image
            ...(item.printImage
              ? item.printImage.split(',').filter(Boolean).map(url => ({ type: MediaType.PRODUCTION, url: url.trim() }))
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
          // BUSINESS RULE: Delivery distance capped at 20km
          if (calculatedDistanceKm > 20) {
            throw new Error(`Delivery distance (${calculatedDistanceKm.toFixed(1)}km) exceeds 20km. For orders outside Vadodara, please contact Owner Rishi Bhai at +91 97126 32132 to proceed.`);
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
      const coupon = await prisma.coupon.findUnique({ where: { code: payload.couponCode } })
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

      // Apply discount
      if (coupon.discountType === 'PERCENTAGE') {
        let calcDiscount = (subtotal * Number(coupon.discountValue)) / 100
        if (coupon.maxDiscount && calcDiscount > Number(coupon.maxDiscount)) {
          calcDiscount = Number(coupon.maxDiscount)
        }
        discount = calcDiscount
      } else {
        discount = Number(coupon.discountValue)
      }
      couponId = coupon.id
    }

    // 5. Final Totals (Tax is inclusive, so we do not add totalTax to totalAmount)
    discount = Math.max(0, Math.min(discount, subtotal + deliveryCharge))
    const totalAmount = Math.max(0, subtotal + deliveryCharge - discount)

    // 6. Idempotency Check
    if (payload.idempotencyKey) {
      const existingOrder = await prisma.order.findUnique({ where: { idempotencyKey: payload.idempotencyKey } })
      if (existingOrder) {
        return existingOrder
      }
    }

    // Hot Bakes check for Driver Routing
    const hasHotBakes = products.some(p => p.categoryId === 'cmuts899k0000ygu3pigymkyy');
    let finalInternalNotes = payload.internalNotes || '';
    if (hasHotBakes) {
      finalInternalNotes = `[HOT BAKES] PICK UP FROM WARASIYA FACTORY. ${finalInternalNotes}`.trim();
    }

    // 7. Transactional Order Creation
    const order = await prisma.$transaction(async (tx) => {
      // Atomically claim limited coupon usage inside transaction to stop TOCTOU reuse races
      if (couponId) {
        if (typeof (tx as any).$executeRaw === 'function') {
          const updatedCount = await (tx as any).$executeRaw`
            UPDATE "Coupon"
            SET "usedCount" = "usedCount" + 1
            WHERE id = ${couponId}
              AND "isActive" = true
              AND ("usageLimit" IS NULL OR "usedCount" < "usageLimit")
          `;
          if (Number(updatedCount) === 0) {
            throw new Error('This coupon has reached its maximum usage limit or is inactive.');
          }
        } else if (typeof (tx as any).coupon?.updateMany === 'function') {
          await (tx as any).coupon.updateMany({
            where: { id: couponId, isActive: true },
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
          status: payload.type === 'QUOTE' ? OrderStatus.QUOTE_DRAFT : (context.source === 'POS' ? OrderStatus.WAITING_FOR_CHEF : OrderStatus.NEW),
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

      // Deduct scanned Inventory Barcode Units and mark as SOLD
      for (const item of payload.items) {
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

            const now = new Date();
            const isExpired = unit.status === 'EXPIRED' || Boolean(unit.bestBeforeDate && new Date(unit.bestBeforeDate) < now);
            if (isExpired) {
              throw new Error(`Cannot sell expired item "${unit.itemTitle}" (Barcode: ${unit.barcode}). Best before date was ${unit.bestBeforeDate ? new Date(unit.bestBeforeDate).toLocaleDateString() : 'past'}.`);
            }

            if (unit.status === 'SOLD') {
              throw new Error(`Double Scan Alert: Item "${unit.itemTitle}" (Barcode: ${unit.barcode}) was already sold in order #${unit.soldOrderId || 'prior checkout'}.`);
            }

            if (unit.status === 'DAMAGED') {
              throw new Error(`Cannot sell damaged item "${unit.itemTitle}" (Barcode: ${unit.barcode}). Reason: ${unit.damageReason || 'Marked Damaged'}.`);
            }

            if (unit.status === 'IN_STOCK') {
              await tx.inventoryUnit.update({
                where: { id: unit.id },
                data: {
                  status: 'SOLD',
                  soldAt: new Date(),
                  soldOrderId: newOrder.id,
                  soldPrice: item.overridePrice || (item as any).frontendPrice || Number(unit.sellingPrice)
                }
              });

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
          const activeTrays = await tx.brownieTray.findMany({
            where: {
              branchId: newOrder.branchId,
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

            await tx.brownieTray.update({
              where: { id: activeTray.id },
              data: {
                soldPieces: newSold,
                status: isCompleted ? 'COMPLETED' : 'CUT_INTO_PIECES',
                completedAt: isCompleted ? new Date() : null
              }
            });

            neededPieces -= take;
            console.log(`[StorefrontEngine] Deducted ${take} brownie piece(s) from Tray #${activeTray.trayCode}. Remaining: ${Math.max(0, activeTray.totalPieces - newSold)}`);
            if (neededPieces === 0) break;
          }

          if (neededPieces > 0) {
            throw new Error(`Insufficient brownie pieces in stock at branch ${newOrder.branchId}. Short by: ${neededPieces}`);
          }
        }

        // 3. Hot Bakes / Puffs Deduction (Quantity-based multi-batch FIFO)
        const matchedCatalogProduct = products.find(p => p.id === item.productId);
        const isCatalogHotBake = Boolean(
          matchedCatalogProduct?.categoryId === 'cmuts899k0000ygu3pigymkyy' ||
          matchedCatalogProduct?.category?.slug === 'hot-bakes'
        );
        const isExplicitCounterHotBake = Boolean(
          item.productId.startsWith('hot-bake-') ||
          (item.notes && (item.notes.toLowerCase().includes('puff') || item.notes.toLowerCase().includes('pattie')))
        );
        const shouldDeductHotBake = !barcodeText && (
          isExplicitCounterHotBake ||
          (context.source === OrderSource.POS && isCatalogHotBake)
        );

        if (shouldDeductHotBake) {
          const activeBatches = await tx.inventoryBatch.findMany({
            where: {
              branchId: newOrder.branchId,
              category: 'HOT_BAKES',
              isClosed: false,
              closingQty: { gt: 0 }
            },
            orderBy: { createdAt: 'asc' }
          });

          const targetItemName = (matchedCatalogProduct?.name || (item as any).name || '').toLowerCase().trim();
          const sortedBatches = targetItemName
            ? [
                ...activeBatches.filter(b => (b.title || '').toLowerCase().includes(targetItemName)),
                ...activeBatches.filter(b => !(b.title || '').toLowerCase().includes(targetItemName)),
              ]
            : activeBatches;

          let needed = item.quantity;
          const now = new Date();

          for (const activeBatch of sortedBatches) {
            if (activeBatch.bestBeforeDate && new Date(activeBatch.bestBeforeDate) < now) {
              continue;
            }

            const take = Math.min(needed, activeBatch.closingQty);
            await tx.inventoryBatch.update({
              where: { id: activeBatch.id },
              data: {
                soldQty: { increment: take },
                closingQty: { decrement: take }
              }
            });
            needed -= take;
            console.log(`[StorefrontEngine] Deducted ${take} Hot Bake item(s) from Batch #${activeBatch.id}`);
            if (needed === 0) break;
          }

          if (needed > 0) {
            throw new Error(`Insufficient hot bakes stock at branch ${newOrder.branchId}. Short by: ${needed}`);
          }
        }
      }

      // Update Coupon Usage
      if (couponId) {
        await tx.coupon.update({
          where: { id: couponId },
          data: { usedCount: { increment: 1 } }
        })
      }

      // Record Timeline Event
      const isQuote = payload.type === 'QUOTE';
      const timelineEvent = await tx.timeline.create({
        data: {
          orderId: newOrder.id,
          action: isQuote ? 'QUOTE_CREATED' : 'CREATED_VIA_STOREFRONT',
          status: newOrder.status,
          nextState: newOrder.status,
          note: isQuote ? `Quote generated via ${context.source}` : `Order received via ${context.source}`,
        }
      })

      // Publish TIMELINE_CREATED outbox event so NotificationService fires
      // IMPORTANT: Skip for POS orders — the /api/v1/pos/checkout route fires
      // NotificationService.handleTimelineEvent directly & synchronously.
      // Creating the outbox here as well would cause a duplicate WhatsApp to the customer.
      if (!isQuote && context.source !== OrderSource.POS) {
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
    console.log('[DEBUG] StorefrontEngine io defined?', !!io);
    if (io && payload.type !== 'QUOTE') {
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

    return order
  }
}
