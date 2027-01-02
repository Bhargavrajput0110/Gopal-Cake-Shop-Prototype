"use client";

import Script from "next/script";
import { BackButton } from "@/components/ui/BackButton";
import { NotificationToast } from "@/components/ui/NotificationToast";
import React, { useState, useEffect } from "react";
import { useCart } from "@/context/CartContext";
import { useRouter } from "next/navigation";
import { v4 as uuidv4 } from "uuid";
import {
  TickCircle,
  ArrowRight2,
  ArrowLeft2,
  Location,
  Shop,
  Bag,
  Refresh2,
  Calendar,
  Clock,
} from "iconsax-react";
import { motion, AnimatePresence } from "framer-motion";
import Link from "next/link";
import { WEIGHT_OPTIONS, getFlavourSurcharge } from "@/lib/flavours";
import { useActiveFlavours } from "@/hooks/useActiveFlavours";
import { Trash } from "iconsax-react";
import { GoogleAddressPicker } from "@/components/home/GoogleAddressPicker";
import { saveOrderToHistory } from "@/lib/orderHistory";
import { isPieceOrNonWeightItem } from "@/lib/itemUtils";

function parseWeightToNumber(weightStr: string, item?: any): number {
  if (item && isPieceOrNonWeightItem(item)) return 0;
  if (!weightStr) return 0.5;
  const lower = weightStr.toLowerCase();
  if (lower.includes("bouquet") || lower.includes("piece") || lower.includes("unit")) return 0;
  const num = parseFloat(weightStr);
  if (lower.includes("kg")) return num;
  if (lower.includes("g")) return num / 1000;
  return 0; // If not specifying kg or g, it's not a weight!
}

export default function CheckoutPage() {
  const { items, subtotal, clearCart, updateItemConfig, removeItem } = useCart();
  const router = useRouter();

  const [currentStep, setCurrentStep] = useState(1);
  const wizardStepRef = React.useRef<HTMLDivElement>(null);
  const scrollToWizardStep = React.useCallback(() => {
    if (wizardStepRef.current) {
      wizardStepRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, []);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [orderRedirecting, setOrderRedirecting] = useState<{ trackingId: string; orderNumber?: string } | null>(null);
  const redirectToOrderTracking = React.useCallback((trackingId: string, orderNumber?: string) => {
    setOrderRedirecting({ trackingId, orderNumber });
    setIsSubmitting(false);
    clearCart();
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "auto" });
      sessionStorage.removeItem('gcs_custom_cake_draft');
    }
    const targetUrl = `/track/${encodeURIComponent(trackingId)}`;
    router.replace(targetUrl);
    // Fallback for mobile Safari where Razorpay modal teardown can swallow SPA router.replace
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        if (window.location.pathname.startsWith("/checkout")) {
          window.location.assign(targetUrl);
        }
      }, 900);
    }
  }, [clearCart, router]);
  const [idempotencyKey, setIdempotencyKey] = useState(() => uuidv4());
  const idempotencyKeyRef = React.useRef<string>(idempotencyKey);
  // Pre-created order: populated eagerly when customer reaches Step 3 (in DRAFT status until payment succeeds)
  const [preCreatedOrder, setPreCreatedOrder] = useState<{ orderId: string; orderNumber?: string; trackingId: string; totalAmount?: number } | null>(null);
  const [preCreateError, setPreCreateError] = useState<string | null>(null);
  const [isPreCreating, setIsPreCreating] = useState(false);
  // Ref to the in-flight pre-creation promise so handlePlaceOrder can await it
  const preCreatePromiseRef = React.useRef<Promise<{ orderId: string; orderNumber?: string; trackingId: string; totalAmount?: number } | null> | null>(null);
  // Promo / Discount code state
  const [couponEnabled, setCouponEnabled] = useState(true);
  const [couponInput, setCouponInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    discountType: string;
    discountValue: number;
    maxDiscount: number | null;
    minOrderValue: number | null;
    discountAmount: number;
  } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [isValidatingCoupon, setIsValidatingCoupon] = useState(false);
  // Pre-initialized Razorpay modal — ready to .open() instantly
  const preRzpRef = React.useRef<any>(null);
  const preRzpPaymentRecordRef = React.useRef<any>(null);
  const preRzpTrackingIdRef = React.useRef<string | null>(null);
  const preRzpOrderIdRef = React.useRef<string | null>(null);
  const preRzpOrderNumberRef = React.useRef<string | null>(null);
  const [toast, setToast] = useState<{
    id: string;
    title: string;
    message: string;
    variant: "info" | "success" | "warning";
  } | null>(null);

  // Show toast if customer was redirected back after a failed payment
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('payment_failed') === '1') {
        setToast({
          id: Date.now().toString(),
          title: "Payment Failed",
          message: "Your payment was not completed. Your cart is intact — please try again.",
          variant: "warning",
        });
        // Clean the URL without reloading
        window.history.replaceState({}, '', '/checkout');
      }
    }
  }, []);

  // Fulfillment Type
  const [deliveryType, setDeliveryType] = useState<"DELIVERY" | "PICKUP">(
    "DELIVERY",
  );

  // Target Date & Time (Default to tomorrow)
  const [date, setDate] = useState("");
  useEffect(() => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    setDate(tomorrow.toISOString().split("T")[0]);
  }, []);
  const [time, setTime] = useState("18:00");

  // Customer Contact Info
  const [formData, setFormData] = useState({
    name: "",
    phone: "",
    email: "",
    house: "",
    street: "",
    area: "",
    city: "Vadodara",
    pin: "",
    landmark: "",
  });

  const [deliveryDistanceKm, setDeliveryDistanceKm] = useState<number>(0);
  const [deliveryCharge, setDeliveryCharge] = useState<number>(0);
  const [deliveryLatitude, setDeliveryLatitude] = useState<number | null>(null);
  const [deliveryLongitude, setDeliveryLongitude] = useState<number | null>(null);
  const [isCalculatingDistance, setIsCalculatingDistance] = useState(false);

  const calculateCharge = (dist: number) => {
    if (dist <= 5) return 100;
    if (dist <= 10) return 150;
    return 150 + Math.ceil(dist - 10) * 10;
  };

  // Payment Options
  const [paymentMethod, setPaymentMethod] = useState<
    "ADVANCE_50" | "ONLINE_100"
  >("ADVANCE_50");
  const preRzpPayTypeRef = React.useRef<"ADVANCE" | "FULL" | null>(null);
  const prevOrderFingerprintRef = React.useRef<string>("");

  // Reset cached Razorpay popup if payment mode changes (e.g. 50% Advance <-> 100% Online)
  useEffect(() => {
    preRzpRef.current = null;
    preRzpPayTypeRef.current = null;
    preRzpPaymentRecordRef.current = null;
  }, [paymentMethod]);

  const [branches, setBranches] = useState<any[]>([]);
  const [branchId, setBranchId] = useState<string>("");
  const flavours = useActiveFlavours();

  const basePrices: Record<string, number> = {
    "250g": 350, "500g": 600, "750g": 850, "1kg": 1100, "1.5kg": 1600,
    "2kg": 2100, "2.5kg": 2600, "3kg": 3000, "3.5kg": 3500, "4kg": 4000,
    "4.5kg": 4400, "5kg": 4800, "5.5kg": 5250, "6kg": 5700, "6.5kg": 6150,
    "7kg": 6600, "7.5kg": 7000, "8kg": 7450, "8.5kg": 7900, "9kg": 8300,
    "9.5kg": 8750, "10kg": 9200,
  };

  const isNonCakeItem = (item: any) => {
    const n = (item.name || "").toLowerCase();
    const v = (item.variant || "").toLowerCase();
    return (
      n.includes("bouquet") ||
      n.includes("rose") ||
      n.includes("flower") ||
      n.includes("puff") ||
      n.includes("bake") ||
      n.includes("candle") ||
      n.includes("topper") ||
      v === "piece" ||
      v.includes("bouquet") ||
      (Array.isArray(item.requiredVendors) && item.requiredVendors.includes("VENDOR_FLORIST"))
    );
  };

  const isFlowerItem = (item: any) => {
    const n = (item.name || "").toLowerCase();
    const v = (item.variant || "").toLowerCase();
    return (
      n.includes("bouquet") ||
      n.includes("rose") ||
      n.includes("flower") ||
      v.includes("bouquet") ||
      (Array.isArray(item.requiredVendors) && item.requiredVendors.includes("VENDOR_FLORIST"))
    );
  };

  const handleUpdateItem = (item: any, field: string, value: string) => {
    if (isNonCakeItem(item)) {
      updateItemConfig(item.cartItemId, { [field]: value });
      return;
    }
    const newVariant = field === "variant" ? value : item.variant || "500g";
    const newFlavor = field === "flavor" ? value : item.flavor || "Classic";
    let itemBasePrice = item.basePrice || 600;
    
    if (field === "variant" && item.availableWeights) {
      const selectedWeightOpt = item.availableWeights.find((w: any) => w.value === value);
      if (selectedWeightOpt && selectedWeightOpt.price) {
        itemBasePrice = selectedWeightOpt.price;
      } else if (newVariant && basePrices[newVariant]) {
        const scale = basePrices[newVariant] / basePrices["500g"];
        itemBasePrice = Math.round(itemBasePrice * scale);
      }
    } else if (newVariant && basePrices[newVariant]) {
      const scale = basePrices[newVariant] / basePrices["500g"];
      itemBasePrice = Math.round(itemBasePrice * scale);
    }
    const weightKg = parseWeightToNumber(newVariant);
    const surcharge = getFlavourSurcharge(newFlavor, weightKg);
    const newPrice = itemBasePrice + surcharge;
    updateItemConfig(item.cartItemId, { [field]: value, price: newPrice });
  };

  useEffect(() => {
    fetch("/api/v1/branches")
      .then((r) => r.json())
      .then((data) => {
        if (data.success && data.data && data.data.length > 0) {
          setBranches(data.data);
          setBranchId(data.data[0].id);
        }
      })
      .catch(console.error);
  }, []);

  useEffect(() => {
    fetch("/api/v1/public/coupons/validate")
      .then((r) => r.json())
      .then((data) => {
        if (typeof data?.enabled === "boolean") {
          setCouponEnabled(data.enabled);
          if (!data.enabled) {
            setAppliedCoupon(null);
            setCouponError(null);
          }
        }
      })
      .catch(() => {});
  }, []);

  const isQuoteRequest = items.some((item) => item.isCustom);
  const effectiveDeliveryCharge = deliveryType === "DELIVERY" ? deliveryCharge : 0;
  const discountAmount = !isQuoteRequest && appliedCoupon
    ? Math.round(Math.max(0, Math.min(appliedCoupon.discountAmount, subtotal)) * 100) / 100
    : 0;
  const grandTotal = Math.round(Math.max(0, subtotal + effectiveDeliveryCharge - discountAmount) * 100) / 100;
  const advancePayable = Math.round((grandTotal / 2) * 100) / 100;

  const resetPreCreatedOrder = React.useCallback(() => {
    const nextKey = uuidv4();
    idempotencyKeyRef.current = nextKey;
    setIdempotencyKey(nextKey);
    setPreCreatedOrder(null);
    setPreCreateError(null);
    preCreatePromiseRef.current = null;
    preRzpRef.current = null;
    preRzpPayTypeRef.current = null;
    preRzpPaymentRecordRef.current = null;
    preRzpTrackingIdRef.current = null;
    preRzpOrderIdRef.current = null;
  }, []);

  const validateAndApplyCoupon = React.useCallback(async (rawCode: string, silent: boolean = false) => {
    const trimmed = rawCode.trim().toUpperCase();
    if (!trimmed) {
      if (!silent) setCouponError("Please enter a promo code.");
      return;
    }
    setIsValidatingCoupon(true);
    setCouponError(null);
    try {
      const targetBranchId = deliveryType === "PICKUP" && branchId ? branchId : "uma";
      const res = await fetch("/api/v1/public/coupons/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: trimmed,
          subtotal,
          branchId: targetBranchId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.valid || !data?.coupon) {
        if (silent) {
          setAppliedCoupon(null);
          resetPreCreatedOrder();
        }
        setCouponError(data?.error || "Invalid or inapplicable promo code.");
        return;
      }

      setAppliedCoupon(data.coupon);
      setCouponInput(data.coupon.code);
      setCouponError(null);
      resetPreCreatedOrder();
      if (!silent) {
        setToast({
          id: Date.now().toString(),
          title: "Promo Code Applied",
          message: `${data.coupon.code} applied — you save ₹${data.coupon.discountAmount}!`,
          variant: "success",
        });
      }
    } catch {
      if (!silent) {
        setCouponError("Could not verify promo code. Please try again.");
      }
    } finally {
      setIsValidatingCoupon(false);
    }
  }, [branchId, deliveryType, resetPreCreatedOrder, subtotal]);

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponError(null);
    setCouponInput("");
    resetPreCreatedOrder();
  };

  // Re-validate applied coupon if subtotal, branch, or delivery mode changes
  const appliedCouponCode = appliedCoupon?.code ?? null;
  useEffect(() => {
    if (!appliedCouponCode) return;
    if (isQuoteRequest || !couponEnabled || subtotal <= 0) {
      setAppliedCoupon(null);
      setCouponError(null);
      return;
    }
    let cancelled = false;
    const targetBranchId = deliveryType === "PICKUP" && branchId ? branchId : "uma";
    fetch("/api/v1/public/coupons/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: appliedCouponCode,
        subtotal,
        branchId: targetBranchId,
      }),
    })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        if (!ok || !d?.valid || !d?.coupon) {
          setAppliedCoupon(null);
          setCouponError(d?.error || "Promo code is no longer valid for this cart.");
          resetPreCreatedOrder();
        } else if (d.coupon.discountAmount !== appliedCoupon?.discountAmount) {
          setAppliedCoupon(d.coupon);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [appliedCouponCode, subtotal, branchId, deliveryType, isQuoteRequest, couponEnabled]);

  // Invalidate any pre-created order or pre-built Razorpay modal if cart or order inputs change
  useEffect(() => {
    if (items.length === 0) return;
    const fingerprint = JSON.stringify({
      items: items.map((i) => ({
        id: i.productId,
        q: i.quantity,
        v: i.variant,
        f: i.flavor,
        p: i.price,
        m: i.messageOnCake,
        n: i.notes,
      })),
      deliveryType,
      branchId,
      deliveryCharge,
      deliveryDistanceKm,
      date,
      time,
      house: formData.house,
      street: formData.street,
      pin: formData.pin,
      landmark: formData.landmark,
      name: formData.name,
      phone: formData.phone,
      email: formData.email,
      couponCode: appliedCoupon?.code || null,
      discountAmount,
    });
    if (prevOrderFingerprintRef.current && prevOrderFingerprintRef.current !== fingerprint) {
      resetPreCreatedOrder();
    }
    prevOrderFingerprintRef.current = fingerprint;
  }, [
    items,
    deliveryType,
    branchId,
    deliveryCharge,
    deliveryDistanceKm,
    date,
    time,
    formData.house,
    formData.street,
    formData.pin,
    formData.landmark,
    formData.name,
    formData.phone,
    formData.email,
    appliedCoupon?.code,
    discountAmount,
    resetPreCreatedOrder,
  ]);

  const validateStep1 = () => {
    if (deliveryType === "DELIVERY") {
        if (
          !formData.house.trim() ||
          !formData.street.trim()
        ) {
          setToast({
            id: Date.now().toString(),
            title: "Required Fields Missing",
            message: "Please fill in all required delivery address fields (*).",
            variant: "warning",
          });
          return false;
        }
        
        if (deliveryLatitude === null || deliveryLongitude === null) {
          setToast({
            id: Date.now().toString(),
            title: "Location Not Selected",
            message: "Please select an address from the dropdown or click 'Detect my current location' so we can calculate delivery.",
            variant: "warning",
          });
          return false;
        }

        if (deliveryDistanceKm > 20) {
          setToast({
            id: Date.now().toString(),
            title: "Delivery Beyond 20 km Limit",
            message: `Delivery location (${deliveryDistanceKm.toFixed(1)} km) is outside Vadodara (exceeding 20 km). Please contact Owner Rishi Bhai at +91 97126 32132 to place your order.`,
            variant: "warning",
          });
          return false;
        }
    }
    if (!date || !time) {
      setToast({
        id: Date.now().toString(),
        title: "Required Fields Missing",
        message: "Please select a target Date and Time.",
        variant: "warning",
      });
      return false;
    }
    return true;
  };

  const validateStep2 = () => {
    if (!formData.name.trim() || !formData.phone.trim()) {
      setToast({
        id: Date.now().toString(),
        title: "Required Fields Missing",
        message: "Please fill in your Name and Phone Number.",
        variant: "warning",
      });
      return false;
    }
    if (formData.phone.length !== 10) {
      setToast({
        id: Date.now().toString(),
        title: "Invalid Input",
        message: "Please enter exactly 10 digits for your Phone Number.",
        variant: "warning",
      });
      return false;
    }
    const trimmedEmail = formData.email.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setToast({
        id: Date.now().toString(),
        title: "Invalid Email",
        message: "Please enter a valid email address or leave it blank.",
        variant: "warning",
      });
      return false;
    }
    return true;
  };

  /** Fires the checkout API silently and caches the result. Safe to call multiple times. */
  const firePreCreateOrder = (payType: "ADVANCE" | "FULL"): Promise<{ orderId: string; orderNumber?: string; trackingId: string; totalAmount?: number } | null> => {
    if (preCreatePromiseRef.current) return preCreatePromiseRef.current;

    const promise = (async () => {
      setIsPreCreating(true);
      setPreCreateError(null);
      try {
        const selectedBranch = branches.find((b) => b.id === branchId);
        const finalBranchId = deliveryType === "PICKUP" && branchId ? branchId : "uma";
        const checkoutPayload = {
          idempotencyKey: idempotencyKeyRef.current,
          customer: { name: formData.name.trim(), phone: formData.phone.trim(), email: formData.email.trim() },
          address:
            deliveryType === "PICKUP"
              ? { house: "Store Pickup", street: selectedBranch?.name || "Uma Char Rasta Branch", area: selectedBranch?.city || "Vadodara", city: selectedBranch?.city || "Vadodara", pin: "390001", landmark: "Picked up by customer" }
              : { house: formData.house, street: formData.street, area: formData.area || "Vadodara", city: formData.city, pin: formData.pin || "390001", landmark: formData.landmark },
          items: items.map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
            weight: parseWeightToNumber(i.variant || "", i),
            flavor: isPieceOrNonWeightItem(i) ? undefined : (i.flavor || "Classic"),
            messageOnCake: i.messageOnCake || "",
            notes: i.notes || "",
            price: i.price,
            isCustomizable: i.isCustomizable,
            isPhotoCake: i.isPhotoCake,
            printImage: i.printImage,
            referenceImages: i.referenceImages,
          })),
          paymentMethod: "RAZORPAY",
          paymentType: payType,
          deliveryType,
          branchId: finalBranchId,
          deliveryDistanceKm: deliveryType === "DELIVERY" ? deliveryDistanceKm : undefined,
          deliveryLatitude: deliveryType === "DELIVERY" && deliveryLatitude ? deliveryLatitude : undefined,
          deliveryLongitude: deliveryType === "DELIVERY" && deliveryLongitude ? deliveryLongitude : undefined,
          deliveryDate: new Date(`${date}T${time}:00`).toISOString(),
          couponCode: appliedCoupon?.code || undefined,
          type: "ORDER",
        };

        const res = await fetch("/api/v1/public/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(checkoutPayload),
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          const msg = errData.error || "Order could not be pre-created.";
          setPreCreateError(msg);
          preCreatePromiseRef.current = null; // allow retry
          return null;
        }

        const data = await res.json();
        const serverTotal = typeof data.totalAmount === "number" ? data.totalAmount : grandTotal;
        const result = { orderId: data.orderId, orderNumber: data.orderNumber, trackingId: data.trackingId, totalAmount: serverTotal };
        setPreCreatedOrder(result);

        // ⚡ Immediately pre-create Razorpay gateway order so modal is INSTANT
        preInitRazorpay(data.orderId, data.trackingId, payType, serverTotal, data.orderNumber);

        return result;
      } catch (e: any) {
        const msg = e?.message || "Network error during order pre-creation.";
        setPreCreateError(msg);
        preCreatePromiseRef.current = null;
        return null;
      } finally {
        setIsPreCreating(false);
      }
    })();

    preCreatePromiseRef.current = promise;
    return promise;
  };

  /**
   * After the DB order exists, immediately call Razorpay create-order API and
   * pre-build the Razorpay modal so clicking "Place Order" just calls .open().
   */
  const preInitRazorpay = async (orderId: string, trackingId: string, payType: "ADVANCE" | "FULL", serverTotalAmount?: number, orderNumber?: string) => {
    if (typeof window === "undefined" || !(window as any).Razorpay) return;
    try {
      const finalGrandTotal = typeof serverTotalAmount === "number" ? serverTotalAmount : grandTotal;
      const paymentAmount = payType === "ADVANCE" ? Math.round((finalGrandTotal / 2) * 100) / 100 : finalGrandTotal;

      const orderRes = await fetch("/api/v1/payments/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId, amount: paymentAmount, method: "RAZORPAY" })
      });
      if (!orderRes.ok) return;
      const rzpOrderData = await orderRes.json();
      if (!rzpOrderData.success || !rzpOrderData.data?.gatewayOrder) return;

      const gatewayOrder = rzpOrderData.data.gatewayOrder;
      const paymentRecord = rzpOrderData.data.payment;
      const rzpKey = rzpOrderData.key;

      preRzpPaymentRecordRef.current = paymentRecord;
      preRzpTrackingIdRef.current = trackingId;
      preRzpOrderIdRef.current = orderId;
      preRzpOrderNumberRef.current = orderNumber || null;

      const options = {
        key: rzpKey,
        amount: gatewayOrder.amount,
        currency: gatewayOrder.currency || "INR",
        name: "Gopal Cake Shop",
        description: "Secure Payment",
        order_id: gatewayOrder.id,
        prefill: {
          name: formData.name,
          contact: formData.phone ? `+91${formData.phone.replace(/^\+91/, "")}` : undefined,
          email: formData.email || undefined,
        },
        theme: { color: "#be123c" },
        handler: async (response: any) => {
          try {
            const verifyRes = await fetch("/api/v1/payments/verify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                paymentId: preRzpPaymentRecordRef.current?.id,
                gatewayOrderId: response.razorpay_order_id,
                gatewayPaymentId: response.razorpay_payment_id,
                signature: response.razorpay_signature,
              })
            });
            const verifyData = await verifyRes.json().catch(() => ({}));
            if (!verifyRes.ok || !verifyData?.success) {
              setToast({
                id: Date.now().toString(),
                title: "Payment Verification Failed",
                message: verifyData?.error || `We could not confirm your payment yet (Ref: ${preRzpTrackingIdRef.current || orderId}). Please contact support if money was deducted.`,
                variant: "warning",
              });
              setIsSubmitting(false);
              return;
            }
          } catch (e) {
            console.error("Verify error:", e);
            setToast({
              id: Date.now().toString(),
              title: "Verification Error",
              message: `Network error confirming payment (Ref: ${preRzpTrackingIdRef.current || orderId}). Your cart was kept safe.`,
              variant: "warning",
            });
            setIsSubmitting(false);
            return;
          }
          // Save to localStorage for My Orders page
          const confirmedTrackingId = preRzpTrackingIdRef.current || trackingId;
          const confirmedOrderNum = preRzpOrderNumberRef.current || orderNumber || confirmedTrackingId;
          if (confirmedTrackingId) {
            saveOrderToHistory({
              trackingId: confirmedTrackingId,
              orderNumber: confirmedOrderNum,
              phone: formData.phone,
              placedAt: new Date().toISOString(),
              totalAmount: finalGrandTotal,
              previewItems: items.map(i => `${i.name} × ${i.quantity}`).join(', '),
            });
            redirectToOrderTracking(confirmedTrackingId, confirmedOrderNum);
          } else {
            clearCart();
            setIsSubmitting(false);
          }
        },
        modal: { ondismiss: () => setIsSubmitting(false) }
      };

      preRzpRef.current = new (window as any).Razorpay(options);
      preRzpPayTypeRef.current = payType;
      preRzpRef.current.on("payment.failed", () => setIsSubmitting(false));
      console.log("[PreInit] Razorpay modal ready ✅");
    } catch (e) {
      console.warn("[PreInit] Razorpay pre-init failed:", e);
    }
  };

  const handleNextStep = () => {
    if (currentStep === 1 && validateStep1()) {
      setCurrentStep(2);
      requestAnimationFrame(() => scrollToWizardStep());
    }
    else if (currentStep === 2 && validateStep2()) {
      if (isQuoteRequest) {
        handlePlaceOrder();
      } else {
        setCurrentStep(3);
        requestAnimationFrame(() => scrollToWizardStep());
        // 🚀 Fire checkout API immediately in the background
        const payType = paymentMethod === "ADVANCE_50" ? "ADVANCE" : "FULL";
        firePreCreateOrder(payType);
      }
    }
  };

  const handlePrevStep = () => {
    if (currentStep > 1) {
      setCurrentStep(currentStep - 1);
      requestAnimationFrame(() => scrollToWizardStep());
    }
  };

  const handlePlaceOrder = async () => {
    if (!validateStep1() || !validateStep2()) return;

    setIsSubmitting(true);
    let modalOpened = false;
    try {
      let createdOrderId: string;
      let trackingId: string;
      let resolvedOrderNumber: string | undefined;

      if (isQuoteRequest) {
        // Quotes are never pre-created — go through the normal path
        const selectedBranch = branches.find((b) => b.id === branchId);
        const finalBranchId = deliveryType === "PICKUP" && branchId ? branchId : "uma";
        const quotePayload = {
          idempotencyKey,
          customer: { name: formData.name.trim(), phone: formData.phone.trim(), email: formData.email.trim() },
          address:
            deliveryType === "PICKUP"
              ? { house: "Store Pickup", street: selectedBranch?.name || "Uma Char Rasta Branch", area: selectedBranch?.city || "Vadodara", city: selectedBranch?.city || "Vadodara", pin: "390001", landmark: "Picked up by customer" }
              : { house: formData.house, street: formData.street, area: formData.area || "Vadodara", city: formData.city, pin: formData.pin || "390001", landmark: formData.landmark },
          items: items.map((i) => ({
            productId: i.productId, quantity: i.quantity, weight: parseWeightToNumber(i.variant || "", i),
            flavor: isPieceOrNonWeightItem(i) ? undefined : (i.flavor || "Classic"), messageOnCake: i.messageOnCake || "", notes: i.notes || "",
            price: i.price, isCustomizable: i.isCustomizable, isPhotoCake: i.isPhotoCake,
            printImage: i.printImage, referenceImages: i.referenceImages,
          })),
          paymentMethod: undefined,
          deliveryType, branchId: finalBranchId,
          deliveryDate: new Date(`${date}T${time}:00`).toISOString(),
          type: "QUOTE",
        };
        const res = await fetch("/api/v1/public/checkout", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(quotePayload),
        }).catch((e) => ({ ok: false, json: async () => ({ error: e.message }) }));
        if (!res.ok) {
          const errData = await ("json" in res ? res.json().catch(() => ({})) : {});
          setToast({ id: Date.now().toString(), title: "Checkout Failed", message: errData.error || "Order could not be placed. Please try again.", variant: "warning" });
          return;
        }
        const qdata = await res.json();
        setToast({ id: Date.now().toString(), title: "Quote Request Sent", message: "Our team will review your requirements and send a payment link shortly.", variant: "success" });
        redirectToOrderTracking(qdata.trackingId, qdata.orderNumber);
        return;
      }

      // For regular orders: use the pre-created order, or await it, or fall back
      const payType = paymentMethod === "ADVANCE_50" ? "ADVANCE" : "FULL";
      let resolved = preCreatedOrder;
      if (!resolved) {
        // Either still in flight or never started — await it now
        const result = await (preCreatePromiseRef.current || firePreCreateOrder(payType));
        if (!result) {
          setToast({
            id: Date.now().toString(),
            title: "Checkout Failed",
            message: preCreateError || "Order could not be placed. Please try again.",
            variant: "warning",
          });
          return;
        }
        resolved = result;
      }

      createdOrderId = resolved.orderId;
      trackingId = resolved.trackingId;
      resolvedOrderNumber = resolved.orderNumber;

      const finalGrandTotal = typeof resolved.totalAmount === "number" ? resolved.totalAmount : grandTotal;

      if (paymentMethod === "ADVANCE_50" || paymentMethod === "ONLINE_100") {
        const paymentAmount = paymentMethod === "ADVANCE_50"
          ? Math.round((finalGrandTotal / 2) * 100) / 100
          : finalGrandTotal;
        const desiredPayType = paymentMethod === "ADVANCE_50" ? "ADVANCE" : "FULL";
        let sdkSuccess = false;

        // 1. ⚡ Best case: pre-built Razorpay instance matches selected payment mode — .open() it instantly
        if (preRzpRef.current && preRzpPayTypeRef.current === desiredPayType) {
          try {
            preRzpRef.current.open();
            sdkSuccess = true;
            modalOpened = true;
          } catch (e) {
            console.warn("[PreRzp] .open() failed, falling back:", e);
            preRzpRef.current = null;
          }
        }

        // 2. Fallback: SDK available but pre-init didn't complete — create Razorpay order now
        if (!sdkSuccess) {
          try {
            if (typeof window !== "undefined" && (window as any).Razorpay) {
              const orderRes = await fetch("/api/v1/payments/create-order", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ orderId: createdOrderId, amount: paymentAmount, method: "RAZORPAY" })
              });
              if (orderRes.ok) {
                const rzpOrderData = await orderRes.json();
                if (rzpOrderData.success && rzpOrderData.data?.gatewayOrder) {
                  const gatewayOrder = rzpOrderData.data.gatewayOrder;
                  const paymentRecord = rzpOrderData.data.payment;
                  const rzp = new (window as any).Razorpay({
                    key: rzpOrderData.key,
                    amount: gatewayOrder.amount,
                    currency: gatewayOrder.currency || "INR",
                    name: "Gopal Cake Shop",
                    description: "Secure Payment",
                    order_id: gatewayOrder.id,
                    prefill: {
                      name: formData.name,
                      contact: formData.phone ? `+91${formData.phone.replace(/^\+91/, "")}` : undefined,
                      email: formData.email || undefined,
                    },
                    theme: { color: "#be123c" },
                    handler: async (response: any) => {
                      try {
                        const verifyRes = await fetch("/api/v1/payments/verify", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            paymentId: paymentRecord.id,
                            gatewayOrderId: response.razorpay_order_id,
                            gatewayPaymentId: response.razorpay_payment_id,
                            signature: response.razorpay_signature,
                          })
                        });
                        const verifyData = await verifyRes.json().catch(() => ({}));
                        if (!verifyRes.ok || !verifyData?.success) {
                          setToast({
                            id: Date.now().toString(),
                            title: "Payment Verification Failed",
                            message: verifyData?.error || `We could not confirm your payment yet (Ref: ${trackingId}). Please contact support if money was deducted.`,
                            variant: "warning",
                          });
                          setIsSubmitting(false);
                          return;
                        }
                      } catch (e) {
                        console.error("Verify error:", e);
                        setToast({
                          id: Date.now().toString(),
                          title: "Verification Error",
                          message: `Network error confirming payment (Ref: ${trackingId}). Your cart was kept safe.`,
                          variant: "warning",
                        });
                        setIsSubmitting(false);
                        return;
                      }
                      saveOrderToHistory({
                        trackingId: trackingId || '',
                        orderNumber: resolvedOrderNumber || trackingId || '',
                        phone: formData.phone,
                        placedAt: new Date().toISOString(),
                        totalAmount: finalGrandTotal,
                        previewItems: items.map(i => `${i.name} × ${i.quantity}`).join(', '),
                      });
                      redirectToOrderTracking(trackingId, resolvedOrderNumber || trackingId);
                    },
                    modal: { ondismiss: () => setIsSubmitting(false) }
                  });
                  rzp.on("payment.failed", () => setIsSubmitting(false));
                  rzp.open();
                  sdkSuccess = true;
                  modalOpened = true;
                }
              }
            }
          } catch (e) {
            console.warn("[RazorpaySDK] Falling back to Payment Link:", e);
          }
        }

        // 3. Last resort: Server-side Razorpay Payment Link (redirect)
        if (!sdkSuccess) {
          const rzpRes = await fetch("/api/v1/payments/create-payment-link", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              orderId: createdOrderId,
              amount: paymentAmount,
              paymentType: paymentMethod === "ADVANCE_50" ? "ADVANCE" : "FULL",
              trackingId,
              customerName: formData.name,
              customerPhone: formData.phone,
              customerEmail: formData.email,
            })
          });
          if (!rzpRes.ok) {
            let backendError = "Failed to initialize payment gateway";
            try { const d = await rzpRes.json(); if (d.error) backendError = d.error; } catch (e) {}
            throw new Error(backendError);
          }
          const rzpData = await rzpRes.json();
          if (typeof window !== "undefined") {
            sessionStorage.setItem('gcs_pending_payment', JSON.stringify({ trackingId, orderId: createdOrderId }));
          }
          window.location.href = rzpData.paymentUrl;
        }
      } else {
        saveOrderToHistory({
          trackingId: trackingId || '',
          orderNumber: createdOrderId || '',
          phone: formData.phone,
          placedAt: new Date().toISOString(),
          totalAmount: deliveryType === 'DELIVERY' ? subtotal + deliveryCharge : subtotal,
          previewItems: items.map(i => `${i.name} × ${i.quantity}`).join(', '),
        });
        redirectToOrderTracking(trackingId, resolvedOrderNumber || createdOrderId);
      }
    } catch (err: any) {
      console.error("Checkout Exception Details:", err);
      setToast({
        id: Date.now().toString(),
        title: "Checkout Exception",
        message: err?.message || "An unexpected error occurred. Please try again.",
        variant: "warning",
      });
    } finally {
      if (!modalOpened) {
        setIsSubmitting(false);
      }
    }
  };

  if (orderRedirecting) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mb-6">
          <TickCircle color="currentColor" className="w-9 h-9 text-emerald-600" variant="Bold" />
        </div>
        <h1 className="font-serif text-3xl md:text-4xl font-bold text-foreground mb-3">
          Order Confirmed!
        </h1>
        {orderRedirecting.orderNumber && (
          <p className="font-sans text-xs uppercase tracking-[0.2em] font-bold text-[var(--brand-deep-rose)] mb-2">
            Order #{orderRedirecting.orderNumber}
          </p>
        )}
        <p className="font-serif italic text-foreground/60 mb-8 max-w-sm">
          Opening your live order tracking &amp; receipt...
        </p>
        <Link
          href={`/track/${encodeURIComponent(orderRedirecting.trackingId)}`}
          className="bg-[var(--brand-deep-rose)] hover:bg-[var(--brand-deep-rose)]/90 text-white text-xs font-bold uppercase tracking-widest py-3.5 px-8 rounded-full shadow-lg"
        >
          View Order Receipt
        </Link>
      </div>
    );
  }

  if (items.length === 0 && !isSubmitting) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
        <Bag color="currentColor" className="w-12 h-12 text-secondary opacity-30 mb-6" />
        <h1 className="font-serif text-4xl font-bold text-foreground mb-4">
          Your Cart is Empty
        </h1>
        <p className="font-serif italic text-foreground/50 mb-8">
          Let's find something delicious for you.
        </p>
        <Link
          href="/menu"
          className="bg-primary hover:bg-primary/90 text-primary-foreground text-[10px] font-bold uppercase tracking-widest py-3 px-8 rounded-full shadow-lg transition-transform hover:scale-105"
        >
          Explore Catalogue
        </Link>
      </div>
    );
  }

  const steps = [
    { id: 1, name: "Logistics" },
    { id: 2, name: "Identity" },
    ...(isQuoteRequest ? [] : [{ id: 3, name: "Payment" }])
  ];

  return (
    <>
      <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="lazyOnload" />
      <div className="min-h-screen bg-background pb-32 lg:pb-16 relative overflow-x-clip">
        <div className="max-w-[1000px] mx-auto px-4 md:px-8 pt-28 md:pt-32">
          
          {/* Header & Steps Indicator */}
          <div className="mb-10 flex flex-col md:flex-row md:items-end justify-between gap-6 pb-6 border-b border-border/40">
            <div>
              <BackButton
                fallback="/menu"
                label="Back to Catalogue"
                variant="link"
                className="mb-4 text-foreground/80 hover:text-primary uppercase tracking-widest text-xs font-bold w-fit -ml-4"
              />
              <span className="text-[10px] font-sans font-bold text-secondary tracking-[0.3em] uppercase block mb-2">
                Secure Checkout
              </span>
              <h1 className="font-serif text-4xl md:text-5xl font-bold text-foreground leading-[1.1]">
                Complete your <span className="italic font-light text-[var(--brand-champagne)]">Order</span>
              </h1>
            </div>
            
            <div className="flex items-center gap-2 md:gap-4 bg-primary/5 p-3 px-5 rounded-full border border-primary/10 self-start md:self-auto">
              {steps.map((step, idx) => (
                <React.Fragment key={step.id}>
                  <div className={`flex items-center gap-2 ${currentStep >= step.id ? "opacity-100" : "opacity-50"}`}>
                    <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold transition-colors ${currentStep === step.id ? "bg-[var(--brand-deep-rose)] text-white" : currentStep > step.id ? "bg-primary/20 text-primary" : "border-2 border-foreground/30 text-foreground/50"}`}>
                      {step.id}
                    </span>
                    <span className={`font-ui text-xs font-bold uppercase tracking-wider hidden sm:block ${currentStep === step.id ? "text-[var(--brand-deep-rose)]" : "text-foreground"}`}>
                      {step.name}
                    </span>
                  </div>
                  {idx < steps.length - 1 && (
                    <ArrowRight2 color="currentColor" className="w-4 h-4 text-primary/30" variant="Bold" />
                  )}
                </React.Fragment>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            
            {/* Left Column: Wizard Forms */}
            <div className="lg:col-span-7 min-w-0">
              {/* RESTORED INLINE EDITING */}
              <div className="mb-10 bg-card border border-[var(--brand-deep-rose)]/20 rounded-3xl p-4 sm:p-6 md:p-8 shadow-sm overflow-hidden">
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-foreground mb-5 flex items-center gap-3">
                  <span className="font-sans text-[10px] uppercase tracking-widest text-[var(--brand-deep-rose)] font-bold px-2.5 py-1 bg-[var(--brand-deep-rose)]/10 rounded-full shrink-0">
                    EDIT
                  </span>
                  <span className="min-w-0">Cake Message & Customization</span>
                </h2>
                <div className="space-y-5">
                  {items.map((item) => (
                    <div key={item.cartItemId} className="p-3.5 sm:p-4 bg-muted/20 border border-border/50 rounded-2xl space-y-4 overflow-hidden">
                      <div className="flex items-start gap-3 sm:gap-4 min-w-0">
                        <div className="w-12 h-12 rounded-lg overflow-hidden bg-muted relative shrink-0 border border-primary/10">
                          {item.image ? (
                            <img src={item.image} alt={item.name} className="w-full h-full object-cover" />
                          ) : (
                            <Bag color="currentColor" className="w-5 h-5 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-20" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2 mb-2 min-w-0">
                            <h4 className="font-serif font-bold text-sm leading-snug line-clamp-2 min-w-0">{item.name}</h4>
                            <button
                              type="button"
                              onClick={() => removeItem(item.cartItemId)}
                              className="flex items-center gap-1 text-[10px] font-sans font-bold text-red-500 hover:text-red-600 bg-red-50 hover:bg-red-100 px-2 py-1 rounded border border-red-200 transition-colors uppercase tracking-wider shrink-0"
                            >
                              <Trash color="currentColor" className="w-3.5 h-3.5 shrink-0" variant="Bold" /> Remove
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            {item.availableWeights && item.availableWeights.length > 0 && !isNonCakeItem(item) ? (
                              <select
                                value={item.variant || "500g"}
                                onChange={(e) => handleUpdateItem(item, "variant", e.target.value)}
                                className="max-w-full min-w-0 text-[10px] font-sans font-bold bg-background border border-primary/20 rounded px-2 py-1.5 focus:outline-none focus:border-primary text-muted-foreground uppercase tracking-wider cursor-pointer"
                              >
                                {item.availableWeights.map((w: any) => (
                                  <option key={w.value} value={w.value}>{w.label}</option>
                                ))}
                              </select>
                            ) : (
                              <div className="text-[10px] font-sans font-bold bg-muted/50 border border-primary/10 rounded px-2 py-1.5 text-muted-foreground uppercase tracking-wider">
                                {item.variant || (isNonCakeItem(item) ? "Standard" : "500g")}
                              </div>
                            )}
                            {!isNonCakeItem(item) && (
                              <select
                                value={item.flavor || "Classic"}
                                onChange={(e) => handleUpdateItem(item, "flavor", e.target.value)}
                                className="w-full sm:w-auto max-w-full min-w-0 truncate text-[10px] font-sans font-bold bg-background border border-primary/20 rounded px-2 py-1.5 focus:outline-none focus:border-primary text-muted-foreground uppercase tracking-wider cursor-pointer"
                              >
                                <option value="Classic">Classic Flavour</option>
                                {flavours.map((f) => (
                                  <option key={f.id} value={f.name}>{f.name} {f.surchargePerHalfKg ? `(+₹${f.surchargePerHalfKg}/500g)` : ""}</option>
                                ))}
                              </select>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="space-y-3 pt-2 border-t border-border/50">
                        {!isNonCakeItem(item) && (
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50">Message on Cake (Optional)</label>
                            <input
                              type="text"
                              value={item.messageOnCake || ""}
                              onChange={(e) => updateItemConfig(item.cartItemId, { messageOnCake: e.target.value })}
                              placeholder="e.g. Happy Birthday Raj! (Keep under 30 letters)"
                              className="w-full bg-transparent border-0 border-b-2 border-primary/20 focus:border-[var(--brand-deep-rose)] focus:ring-0 px-0 py-2 text-sm font-serif text-foreground transition-colors placeholder:text-foreground/30 focus:outline-none"
                            />
                          </div>
                        )}
                        {isFlowerItem(item) && (
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50 flex items-center gap-1">
                              🌸 Greeting Card / Ribbon Note (Optional)
                            </label>
                            <input
                              type="text"
                              value={item.messageOnCake || ""}
                              onChange={(e) => updateItemConfig(item.cartItemId, { messageOnCake: e.target.value })}
                              placeholder="e.g. Happy Anniversary Mom & Dad 💕"
                              className="w-full bg-transparent border-0 border-b-2 border-primary/20 focus:border-[var(--brand-deep-rose)] focus:ring-0 px-0 py-2 text-sm font-serif text-foreground transition-colors placeholder:text-foreground/30 focus:outline-none"
                            />
                          </div>
                        )}
                        <div className="space-y-1.5">
                          <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50">Special Instructions (Optional)</label>
                          <input
                            type="text"
                            value={item.notes || ""}
                            onChange={(e) => updateItemConfig(item.cartItemId, { notes: e.target.value })}
                            placeholder="e.g. Less sweet, eggless, deliver after 5pm..."
                            className="w-full bg-transparent border-0 border-b-2 border-primary/20 focus:border-[var(--brand-deep-rose)] focus:ring-0 px-0 py-2 text-sm font-serif text-foreground transition-colors placeholder:text-foreground/30 focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div ref={wizardStepRef} className="scroll-mt-28">
              <AnimatePresence mode="wait">
                
                {/* STEP 1: LOGISTICS */}
                {currentStep === 1 && (
                  <motion.div 
                    key="step1"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="space-y-8"
                  >
                    <section className="bg-card border border-border/50 rounded-3xl p-6 md:p-8 shadow-sm space-y-6">
                      <h2 className="font-serif text-2xl font-bold text-foreground">
                        Fulfillment Mode
                      </h2>
                      <div className="flex flex-col sm:flex-row gap-4">
                        <button
                          type="button"
                          onClick={() => setDeliveryType("DELIVERY")}
                          className={`flex-1 py-5 px-5 rounded-2xl border-2 transition-all flex flex-col items-start text-left gap-3 relative overflow-hidden ${
                            deliveryType === "DELIVERY"
                              ? "border-[var(--brand-deep-rose)] bg-[var(--brand-deep-rose)]/5 shadow-md"
                              : "border-primary/20 hover:border-primary/40 bg-background"
                          }`}
                        >
                          <div className={`p-3 rounded-full ${deliveryType === "DELIVERY" ? "bg-[var(--brand-deep-rose)] text-white" : "bg-primary/5 text-primary"}`}>
                            <Location color="currentColor" className="w-5 h-5" variant={deliveryType === "DELIVERY" ? "Bold" : "Outline"} />
                          </div>
                          <div>
                            <h3 className={`font-serif text-lg font-bold ${deliveryType === "DELIVERY" ? "text-[var(--brand-deep-rose)]" : "text-foreground"}`}>Home Delivery</h3>
                            <p className="font-ui text-xs text-muted-foreground mt-1">Delivered to your doorstep.</p>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeliveryType("PICKUP")}
                          className={`flex-1 py-5 px-5 rounded-2xl border-2 transition-all flex flex-col items-start text-left gap-3 relative overflow-hidden ${
                            deliveryType === "PICKUP"
                              ? "border-[var(--brand-deep-rose)] bg-[var(--brand-deep-rose)]/5 shadow-md"
                              : "border-primary/20 hover:border-primary/40 bg-background"
                          }`}
                        >
                          <div className={`p-3 rounded-full ${deliveryType === "PICKUP" ? "bg-[var(--brand-deep-rose)] text-white" : "bg-primary/5 text-primary"}`}>
                            <Shop color="currentColor" className="w-5 h-5" variant={deliveryType === "PICKUP" ? "Bold" : "Outline"} />
                          </div>
                          <div>
                            <h3 className={`font-serif text-lg font-bold ${deliveryType === "PICKUP" ? "text-[var(--brand-deep-rose)]" : "text-foreground"}`}>Store Pickup</h3>
                            <p className="font-ui text-xs text-muted-foreground mt-1">Pick up from our kitchen.</p>
                          </div>
                        </button>
                      </div>

                      {deliveryType === "PICKUP" ? (
                        <div className="space-y-2 pt-2 animate-fadeIn">
                          <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50">Select Pickup Branch *</label>
                          <select
                            value={branchId}
                            onChange={(e) => setBranchId(e.target.value)}
                            className="w-full bg-background border-2 border-primary/30 rounded-xl px-4 py-3.5 text-base font-serif text-foreground focus:border-[var(--brand-deep-rose)] focus:ring-0 focus:outline-none"
                          >
                            {branches.map((b) => (
                              <option key={b.id} value={b.id}>{b.city ? `${b.name} - ${b.city}` : b.name}</option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <div className="space-y-5 pt-2 animate-fadeIn">
                          <div className="space-y-1">
                            <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50">House / Flat No. / Building *</label>
                            <input
                              type="text"
                              value={formData.house}
                              onChange={(e) => setFormData({ ...formData, house: e.target.value })}
                              placeholder="e.g. Block A, Flat 402"
                              className="w-full bg-transparent border-0 border-b-2 border-primary/30 focus:border-[var(--brand-deep-rose)] focus:ring-0 px-0 py-2.5 text-base font-serif text-foreground transition-colors placeholder:text-foreground/30 focus:outline-none"
                            />
                          </div>
                          <div className="pt-4 pb-2 relative z-50">
                            <GoogleAddressPicker
                              onAddressChange={(address) => setFormData({ ...formData, street: address })}
                              onDistancesCalculated={(distances, error) => {
                                if (error) {
                                  setToast({ id: "err", title: "Distance Error", message: error, variant: "warning" });
                                } else if (distances.length > 0) {
                                  // BUSINESS RULE: All delivery dispatches originate from Main Outlet (Uma Char Rasta Branch).
                                  // Calculate delivery distance and fee from the Main Location.
                                  const mainBranch = distances.find(d => d.branch.includes("Uma") || (d as any).isMain) || distances[0];
                                  const mainDist = mainBranch.distanceKm;
                                  setDeliveryDistanceKm(mainDist);
                                  setDeliveryCharge(calculateCharge(mainDist));

                                  if (mainDist > 20) {
                                    setToast({
                                      id: "far-dist-warn",
                                      title: "Delivery Beyond 20 km Limit",
                                      message: `Distance is ${mainDist.toFixed(1)} km. Online delivery is limited to 20 km. Contact Owner Rishi Bhai at +91 97126 32132 to place order.`,
                                      variant: "warning"
                                    });
                                  }
                                }
                              }}
                              onCalculating={(isCalculating) => {
                                setIsCalculatingDistance(isCalculating);
                              }}
                              onLocationSelected={(lat, lng) => {
                                setDeliveryLatitude(lat);
                                setDeliveryLongitude(lng);
                              }}
                            />

                            {deliveryType === "DELIVERY" && deliveryDistanceKm > 20 && (
                              <div className="p-5 bg-rose-50 border-2 border-rose-300 rounded-2xl space-y-3 mt-4 text-left shadow-sm">
                                <div className="flex items-start gap-3">
                                  <span className="text-2xl">🚨</span>
                                  <div>
                                    <h4 className="font-bold text-rose-950 text-sm">Delivery Location Beyond 20 km Limit ({deliveryDistanceKm.toFixed(1)} km)</h4>
                                    <p className="text-xs text-rose-900/90 mt-1 leading-relaxed font-serif">
                                      Automated online delivery is restricted within 20 km of Vadodara. For special delivery out of Vadodara city, please contact Owner <strong>Rishi Bhai</strong> directly.
                                    </p>
                                  </div>
                                </div>
                                <div className="flex flex-wrap gap-2.5 pt-1">
                                  <a
                                    href="tel:+919712632132"
                                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-rose-700 hover:bg-rose-800 text-white rounded-xl text-xs font-bold transition-all shadow-md active:scale-95 cursor-pointer"
                                  >
                                    📞 Call Rishi Bhai (+91 97126 32132)
                                  </a>
                                  <a
                                    href="https://wa.me/919712632132?text=Hello%20Rishi%20Bhai,%20I%20want%20to%20place%20a%20delivery%20order%20exceeding%2020km"
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold transition-all shadow-md active:scale-95 cursor-pointer"
                                  >
                                    💬 WhatsApp Rishi Bhai
                                  </a>
                                </div>
                              </div>
                            )}
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div className="space-y-1">
                              <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50">City</label>
                              <input type="text" disabled value={formData.city} className="w-full bg-transparent border-0 border-b-2 border-primary/10 px-0 py-2.5 text-base font-serif text-foreground/40 cursor-not-allowed focus:outline-none" />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50">PIN Code *</label>
                              <input
                                type="text"
                                value={formData.pin}
                                onChange={(e) => setFormData({ ...formData, pin: e.target.value })}
                                className="w-full bg-transparent border-0 border-b-2 border-primary/30 focus:border-[var(--brand-deep-rose)] focus:ring-0 px-0 py-2.5 text-base font-serif text-foreground transition-colors focus:outline-none"
                              />
                            </div>
                          </div>
                          <div className="space-y-1">
                            <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50">Landmark (Optional)</label>
                            <input
                              type="text"
                              value={formData.landmark}
                              onChange={(e) => setFormData({ ...formData, landmark: e.target.value })}
                              className="w-full bg-transparent border-0 border-b-2 border-primary/30 focus:border-[var(--brand-deep-rose)] focus:ring-0 px-0 py-2.5 text-base font-serif text-foreground transition-colors focus:outline-none"
                            />
                          </div>
                        </div>
                      )}
                    </section>
                    
                    <section className="bg-card border border-border/50 rounded-3xl p-6 md:p-8 shadow-sm space-y-6">
                      <h2 className="font-serif text-2xl font-bold text-foreground">
                        Order Schedule
                      </h2>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-2">
                          <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50 flex items-center gap-1.5"><Calendar color="currentColor" className="w-3.5 h-3.5 text-secondary" /> Target Date *</label>
                          <input
                            type="date"
                            value={date}
                            min={new Date().toISOString().split("T")[0]}
                            onChange={(e) => setDate(e.target.value)}
                            className="w-full bg-background border-2 border-primary/30 rounded-xl px-4 py-3 text-base font-serif text-foreground focus:border-[var(--brand-deep-rose)] focus:ring-0 focus:outline-none"
                          />
                        </div>
                        <div className="space-y-2">
                          <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50 flex items-center gap-1.5"><Clock color="currentColor" className="w-3.5 h-3.5 text-secondary" /> Time (12-Hour) *</label>
                          {(() => {
                            const [hStr, mStr] = (time || "18:00").split(":");
                            const h24 = Math.min(23, Math.max(0, Number(hStr) || 0));
                            const ampm = h24 >= 12 ? "PM" : "AM";
                            const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
                            const minuteVal = ["00", "15", "30", "45"].includes(mStr) ? mStr : "00";
                            const updateTime12 = (newH12: number, newMin: string, newAmPm: string) => {
                              let calcH24 = newH12 % 12;
                              if (newAmPm === "PM") calcH24 += 12;
                              setTime(`${String(calcH24).padStart(2, "0")}:${newMin}`);
                            };
                            return (
                              <div className="grid grid-cols-3 gap-2">
                                <select
                                  aria-label="Hour"
                                  value={h12}
                                  onChange={(e) => updateTime12(Number(e.target.value), minuteVal, ampm)}
                                  className="w-full bg-background border-2 border-primary/30 rounded-xl px-3 py-3 text-base font-serif text-foreground focus:border-[var(--brand-deep-rose)] focus:ring-0 focus:outline-none cursor-pointer"
                                >
                                  {[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((h) => (
                                    <option key={h} value={h}>{String(h).padStart(2, "0")}</option>
                                  ))}
                                </select>
                                <select
                                  aria-label="Minute"
                                  value={minuteVal}
                                  onChange={(e) => updateTime12(h12, e.target.value, ampm)}
                                  className="w-full bg-background border-2 border-primary/30 rounded-xl px-3 py-3 text-base font-serif text-foreground focus:border-[var(--brand-deep-rose)] focus:ring-0 focus:outline-none cursor-pointer"
                                >
                                  {["00", "15", "30", "45"].map((m) => (
                                    <option key={m} value={m}>:{m}</option>
                                  ))}
                                </select>
                                <select
                                  aria-label="AM or PM"
                                  value={ampm}
                                  onChange={(e) => updateTime12(h12, minuteVal, e.target.value)}
                                  className="w-full bg-background border-2 border-primary/30 rounded-xl px-3 py-3 text-base font-serif font-bold text-[var(--brand-deep-rose)] focus:border-[var(--brand-deep-rose)] focus:ring-0 focus:outline-none cursor-pointer"
                                >
                                  <option value="AM">AM</option>
                                  <option value="PM">PM</option>
                                </select>
                              </div>
                            );
                          })()}
                        </div>
                      </div>
                    </section>

                    <button 
                      onClick={handleNextStep}
                      disabled={deliveryType === "DELIVERY" && isCalculatingDistance}
                      className="w-full bg-primary text-primary-foreground font-bold uppercase tracking-widest text-xs py-4 rounded-xl shadow-lg hover:-translate-y-0.5 transition-transform disabled:opacity-60 disabled:translate-y-0"
                    >
                      {deliveryType === "DELIVERY" && isCalculatingDistance ? "Calculating Delivery..." : "Continue to Details"}
                    </button>
                  </motion.div>
                )}

                {/* STEP 2: IDENTITY */}
                {currentStep === 2 && (
                  <motion.div 
                    key="step2"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="space-y-8"
                  >
                    <section className="bg-card border border-border/50 rounded-3xl p-6 md:p-8 shadow-sm space-y-6">
                      <h2 className="font-serif text-2xl font-bold text-foreground">
                        Contact Information
                      </h2>
                      <div className="space-y-5">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                          <div className="space-y-1">
                            <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50">Full Name *</label>
                            <input
                              type="text"
                              value={formData.name}
                              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                              placeholder="Enter your name"
                              className="w-full bg-transparent border-0 border-b-2 border-primary/30 focus:border-[var(--brand-deep-rose)] focus:ring-0 px-0 py-2.5 text-base font-serif text-foreground transition-colors focus:outline-none"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50">Phone Number *</label>
                            <input
                              type="tel"
                              value={formData.phone}
                              onChange={(e) => {
                                const digits = e.target.value.replace(/\D/g, '');
                                const val = digits.length > 10 && digits.startsWith('91') ? digits.slice(2, 12) : digits.slice(0, 10);
                                setFormData({ ...formData, phone: val });
                              }}
                              placeholder="10-digit number"
                              className="w-full bg-transparent border-0 border-b-2 border-primary/30 focus:border-[var(--brand-deep-rose)] focus:ring-0 px-0 py-2.5 text-base font-serif text-foreground transition-colors focus:outline-none"
                            />
                          </div>
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/50">Email Address (Optional)</label>
                          <input
                            type="email"
                            value={formData.email}
                            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                            placeholder="email@example.com"
                            className="w-full bg-transparent border-0 border-b-2 border-primary/30 focus:border-[var(--brand-deep-rose)] focus:ring-0 px-0 py-2.5 text-base font-serif text-foreground transition-colors focus:outline-none"
                          />
                        </div>
                      </div>
                    </section>

                    <div className="flex gap-4">
                      <button 
                        onClick={handlePrevStep}
                        className="w-1/3 border-2 border-border/50 text-foreground font-bold uppercase tracking-widest text-xs py-4 rounded-xl hover:bg-muted transition-colors flex items-center justify-center gap-2"
                      >
                        <ArrowLeft2 color="currentColor" className="w-4 h-4" /> Back
                      </button>
                      <button 
                        onClick={handleNextStep}
                        disabled={isSubmitting}
                        className="w-2/3 bg-primary text-primary-foreground font-bold uppercase tracking-widest text-xs py-4 rounded-xl shadow-lg hover:-translate-y-0.5 transition-transform disabled:opacity-50"
                      >
                        {isSubmitting ? "Processing..." : isQuoteRequest ? "Request Quote" : "Continue to Payment"}
                      </button>
                    </div>
                  </motion.div>
                )}

                {/* STEP 3: PAYMENT */}
                {currentStep === 3 && (
                  <motion.div 
                    key="step3"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="space-y-8"
                  >
                    <section className="bg-card border border-border/50 rounded-3xl p-6 md:p-8 shadow-sm space-y-6">
                      <h2 className="font-serif text-2xl font-bold text-foreground">
                        Payment Options
                      </h2>
                      <div className="space-y-4">
                        {[
                          {
                            id: "ADVANCE_50",
                            label: "50% Advance Payment",
                            desc: "Pay 50% now via UPI/Card to confirm your order, pay the rest on delivery/pickup.",
                            payable: advancePayable,
                          },
                          {
                            id: "ONLINE_100",
                            label: "100% Online Payment",
                            desc: "Pay the full amount securely now via UPI or Card.",
                            payable: grandTotal,
                          }
                        ].map((method) => (
                          <div
                            key={method.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => setPaymentMethod(method.id as any)}
                            className={`flex items-start gap-4 p-5 rounded-2xl cursor-pointer transition-all border-2 ${
                              paymentMethod === method.id
                                ? "bg-[var(--brand-deep-rose)]/5 border-[var(--brand-deep-rose)] shadow-sm"
                                : "border-border/60 hover:border-[var(--brand-deep-rose)]/30 bg-transparent"
                            }`}
                          >
                            <div className={`w-5 h-5 rounded-full border-2 mt-0.5 flex items-center justify-center shrink-0 ${paymentMethod === method.id ? "border-[var(--brand-deep-rose)]" : "border-foreground/30"}`}>
                              {paymentMethod === method.id && <div className="w-2.5 h-2.5 rounded-full bg-[var(--brand-deep-rose)]" />}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <div className="font-serif font-bold text-base text-foreground leading-tight">{method.label}</div>
                                <span className="font-serif font-bold text-sm text-[var(--brand-deep-rose)] shrink-0">
                                  Pay ₹{method.payable}
                                </span>
                              </div>
                              <div className="text-xs font-serif italic text-foreground/50 mt-1">{method.desc}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>

                    <div className="flex gap-4">
                      <button 
                        onClick={handlePrevStep}
                        className="w-1/3 border-2 border-border/50 text-foreground font-bold uppercase tracking-widest text-xs py-4 rounded-xl hover:bg-muted transition-colors flex items-center justify-center gap-2"
                      >
                        <ArrowLeft2 color="currentColor" className="w-4 h-4" /> Back
                      </button>
                      <button
                        onClick={handlePlaceOrder}
                        disabled={isSubmitting}
                        className="w-2/3 bg-[var(--brand-deep-rose)] hover:bg-[var(--brand-deep-rose)]/95 text-white font-bold uppercase tracking-widest text-xs py-4 rounded-xl shadow-lg flex items-center justify-center gap-2 transition-transform hover:-translate-y-0.5 disabled:opacity-50 disabled:translate-y-0"
                      >
                        {isSubmitting ? (
                          <><Refresh2 color="currentColor" className="w-5 h-5 animate-spin" /> Processing...</>
                        ) : isPreCreating ? (
                          <><Refresh2 color="currentColor" className="w-5 h-5 animate-spin opacity-60" /> Preparing...</>
                        ) : (
                          <><TickCircle color="currentColor" className="w-5 h-5" /> Place Order</>
                        )}
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              </div>
            </div>

            {/* Right Column: Read-Only Cart Summary */}
            <div className="lg:col-span-5">
              <div className="sticky top-32 bg-card border border-border/50 rounded-3xl p-6 shadow-md space-y-6">
                <h3 className="font-serif text-2xl font-bold text-foreground border-b border-border/40 pb-4">
                  Cart Summary
                </h3>

                <div className="space-y-5 max-h-[40vh] overflow-y-auto pr-2 custom-scrollbar">
                  {items.map((item, idx) => (
                    <div key={idx} className="flex gap-4 items-start pb-4 border-b border-border/20 last:border-0 last:pb-0">
                      <div className="w-16 h-16 bg-muted rounded-xl overflow-hidden flex-shrink-0 relative border border-border/30 mt-1">
                        {item.image ? (
                          <img src={item.image} alt={item.name} className="w-full h-full object-cover" />
                        ) : (
                          <Bag color="currentColor" className="w-6 h-6 absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-20" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="font-serif font-bold text-sm text-foreground line-clamp-2 leading-snug pr-2">
                          {item.name}
                        </h4>
                        
                        <div className="mt-1.5 space-y-0.5">
                          <div className="text-[10px] font-sans text-muted-foreground uppercase font-bold tracking-wider flex items-center justify-between">
                            <span>{item.variant || "Standard"} &bull; Qty: {item.quantity}</span>
                            <button
                               onClick={() => router.push(`/custom?edit=${item.cartItemId}`)}
                               className="text-[var(--brand-deep-rose)] hover:underline ml-2"
                             >
                               EDIT
                             </button>
                          </div>
                          
                          {item.flavor && item.flavor !== 'Classic' && (
                            <p className="text-[10px] font-sans text-[var(--brand-deep-rose)] uppercase font-bold tracking-wider">
                              Flavour: {item.flavor}
                            </p>
                          )}
                          
                          {item.messageOnCake && (
                            <p className="text-[10px] font-serif italic text-foreground/70 mt-1 line-clamp-1 border-l-2 border-primary/20 pl-2">
                              "{item.messageOnCake}"
                            </p>
                          )}
                          
                          {item.notes && (
                            <p className="text-[9px] font-sans text-muted-foreground bg-muted/50 p-1.5 rounded mt-1.5 line-clamp-2">
                              Note: {item.notes}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="font-serif font-bold text-sm text-foreground shrink-0 mt-1">
                        ₹{item.price * item.quantity}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Promo / Discount Code */}
                {!isQuoteRequest && couponEnabled && (
                  <div className="pt-4 border-t border-border/40 space-y-2.5">
                    <label
                      htmlFor="checkout-coupon-input"
                      className="text-[10px] font-sans font-bold uppercase tracking-widest text-foreground/60 flex items-center gap-1.5"
                    >
                      <svg className="w-3.5 h-3.5 text-[var(--brand-deep-rose)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                      </svg>
                      Have a Promo / Discount Code?
                    </label>
                    {appliedCoupon ? (
                      <div
                        data-testid="applied-coupon-banner"
                        className="flex items-center justify-between gap-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-xs uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                              {appliedCoupon.code}
                            </span>
                            <span className="text-[10px] font-sans font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                              Applied
                            </span>
                          </div>
                          <p className="text-xs font-serif text-emerald-800 dark:text-emerald-300 mt-0.5">
                            You save ₹{discountAmount} on this order
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleRemoveCoupon}
                          data-testid="remove-coupon-btn"
                          className="text-[11px] font-sans font-bold uppercase tracking-wider text-rose-600 hover:text-rose-700 px-2 py-1 rounded-lg hover:bg-rose-500/10 transition-colors shrink-0 cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        <input
                          id="checkout-coupon-input"
                          data-testid="coupon-input"
                          type="text"
                          value={couponInput}
                          onChange={(e) => {
                            setCouponInput(e.target.value.toUpperCase());
                            if (couponError) setCouponError(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              validateAndApplyCoupon(couponInput);
                            }
                          }}
                          placeholder="Enter code (e.g. WELCOME10)"
                          className="flex-1 min-w-0 bg-background border border-border/70 focus:border-[var(--brand-deep-rose)] rounded-xl px-3.5 py-2.5 text-xs font-mono uppercase tracking-wider text-foreground placeholder:normal-case placeholder:font-sans placeholder:tracking-normal focus:outline-none transition-colors"
                        />
                        <button
                          type="button"
                          onClick={() => validateAndApplyCoupon(couponInput)}
                          disabled={isValidatingCoupon || !couponInput.trim()}
                          data-testid="apply-coupon-btn"
                          className="px-4 py-2.5 rounded-xl bg-[var(--brand-deep-rose)] hover:bg-[var(--brand-deep-rose)]/90 text-white font-sans font-bold uppercase tracking-wider text-[11px] transition-colors disabled:opacity-40 cursor-pointer shrink-0"
                        >
                          {isValidatingCoupon ? "..." : "Apply"}
                        </button>
                      </div>
                    )}
                    {couponError && (
                      <p data-testid="coupon-error" className="text-xs font-sans text-rose-600 font-medium">
                        {couponError}
                      </p>
                    )}
                  </div>
                )}

                {/* Price Calculation */}
                <div className="space-y-3 text-base pt-4 border-t border-border/40">
                  <div className="flex justify-between font-serif text-foreground/70">
                    <span>Subtotal</span>
                    <span>₹{subtotal}</span>
                  </div>
                  {discountAmount > 0 && appliedCoupon && (
                    <div
                      data-testid="discount-summary-row"
                      className="flex justify-between font-serif text-emerald-700 dark:text-emerald-400 font-medium"
                    >
                      <span>Discount ({appliedCoupon.code})</span>
                      <span>-₹{discountAmount}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-serif text-foreground/70">
                    <span>Fulfillment</span>
                    <span className="font-medium text-foreground">
                      {deliveryType === "PICKUP" ? "Store Pickup (Free)" : `Home Delivery (₹${deliveryCharge})`}
                    </span>
                  </div>
                  <div className="flex justify-between items-center pt-4 border-t border-border/40">
                    <span className="font-serif font-bold text-xl text-foreground">Grand Total</span>
                    <span
                      data-testid="checkout-grand-total"
                      className="font-serif font-bold text-2xl text-[var(--brand-deep-rose)]"
                    >
                      ₹{grandTotal}
                    </span>
                  </div>
                </div>

                <div className="pt-2 text-center border-t border-border/20 pt-4">
                  <p className="text-[10px] font-sans font-semibold tracking-wider text-muted-foreground uppercase flex items-center justify-center gap-1.5">
                    <svg className="w-3.5 h-3.5 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                    </svg>
                    100% Safe and Secure Checkout
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>

        {toast && (
          <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[500] w-max max-w-[90vw]">
            <NotificationToast
              id={toast.id}
              title={toast.title}
              message={toast.message}
              variant={toast.variant}
              duration={4000}
              onClose={() => setToast(null)}
            />
          </div>
        )}
      </div>
    </>
  );
}

