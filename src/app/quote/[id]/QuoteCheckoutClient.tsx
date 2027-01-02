'use client';

import React, { useState } from 'react';
import { TickCircle, Location, Shop, Reserve, Bag, ArrowRight2 } from 'iconsax-react';
import { useRouter } from 'next/navigation';
import { GoogleAddressPicker } from '@/components/home/GoogleAddressPicker';

function calculateQuoteDeliveryCharge(dist: number): number {
  if (dist <= 5) return 100;
  if (dist <= 10) return 150;
  return 150 + Math.ceil(dist - 10) * 10;
}

export default function QuoteCheckoutClient({ quote }: { quote: any }) {
  const router = useRouter();
  const [isProcessing, setIsProcessing] = useState(false);
  const [deliveryType, setDeliveryType] = useState<'PICKUP' | 'DELIVERY'>(
    quote.deliveryType === 'DELIVERY' ? 'DELIVERY' : 'PICKUP'
  );
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    quote.branchId || quote.branches?.[0]?.id || 'uma'
  );
  const [houseNo, setHouseNo] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState(quote.deliveryAddress || '');
  const [deliveryDistanceKm, setDeliveryDistanceKm] = useState<number>(quote.deliveryDistanceKm || 0);
  const [deliveryCharge, setDeliveryCharge] = useState<number>(
    quote.deliveryType === 'DELIVERY' ? (quote.deliveryCharge || quote.defaultDeliveryCharge || 100) : 0
  );
  const [deliveryLatitude, setDeliveryLatitude] = useState<number | null>(quote.deliveryLatitude ?? null);
  const [deliveryLongitude, setDeliveryLongitude] = useState<number | null>(quote.deliveryLongitude ?? null);
  const hasSavedDeliveryAddress = Boolean(quote.deliveryAddress && quote.deliveryAddress.trim().length > 0);
  const [isEditingAddress, setIsEditingAddress] = useState<boolean>(!hasSavedDeliveryAddress);
  const [isCalculatingDistance, setIsCalculatingDistance] = useState(false);
  const [distanceError, setDistanceError] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState(quote.customerName || '');
  const [customerPhone, setCustomerPhone] = useState(quote.customerPhone || '');

  const effectiveDeliveryCharge = deliveryType === 'DELIVERY'
    ? (deliveryCharge > 0 ? deliveryCharge : (quote.defaultDeliveryCharge || 100))
    : 0;
  const displayTotalAmount = Math.max(
    0,
    Number(quote.subtotal || 0) + effectiveDeliveryCharge - Number(quote.discount || 0)
  );

  if (quote.isPaid) {
    return (
      <div className="bg-white rounded-[2rem] shadow-xl p-10 text-center border border-gray-100">
        <div className="w-20 h-20 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
          <TickCircle color="currentColor" className="w-10 h-10 text-green-600" variant="Bold" />
        </div>
        <h2 className="text-3xl font-black text-gray-900 mb-2">Order Confirmed!</h2>
        <p className="text-gray-500 mb-6">This quote has already been paid and converted to an order.</p>
        <p className="font-bold text-gray-800">Order ID: {quote.orderNumber}</p>
      </div>
    );
  }

  const handleCheckout = async () => {
    const cleanPhone = customerPhone.replace(/\D/g, '');
    if (quote.isWalkInCustomer) {
      if (!customerName.trim() || customerName.trim().length < 2) {
        alert('Please enter your full name.');
        return;
      }
      if (cleanPhone.length !== 10 || cleanPhone === '9999999999') {
        alert('Please enter a valid 10-digit mobile number.');
        return;
      }
    }
    const combinedAddress = [houseNo.trim(), deliveryAddress.trim()].filter(Boolean).join(', ');
    if (deliveryType === 'DELIVERY') {
      if (!deliveryAddress.trim()) {
        alert('Please enter or select your delivery location/address.');
        return;
      }
      if (deliveryDistanceKm > 20) {
        alert('Delivery distance exceeds 20 km. Please select Store Pickup or contact Owner Rishi Bhai at +91 97126 32132.');
        return;
      }
    }

    setIsProcessing(true);
    try {
      const res = await fetch(`/api/v1/public/quotes/${quote.orderNumber}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deliveryType,
          branchId: selectedBranchId,
          deliveryAddress: deliveryType === 'DELIVERY' ? combinedAddress : undefined,
          deliveryDistanceKm: deliveryType === 'DELIVERY' ? deliveryDistanceKm : 0,
          deliveryLatitude: deliveryType === 'DELIVERY' ? deliveryLatitude : null,
          deliveryLongitude: deliveryType === 'DELIVERY' ? deliveryLongitude : null,
          ...(quote.isWalkInCustomer ? { customerName: customerName.trim(), customerPhone: cleanPhone } : {}),
        })
      });
      
      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error || 'Checkout failed');
      }

      // Success! Redirect to Razorpay payment link
      if (data.paymentUrl) {
        window.location.href = data.paymentUrl;
      } else {
        router.refresh();
      }
    } catch (err: any) {
      alert(err.message);
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-[2rem] shadow-xl border border-gray-100 overflow-hidden">
        
        {/* Quote Header */}
        <div className="bg-[#8B1A4A] p-6 text-white text-center">
          <p className="text-xs font-bold tracking-widest uppercase text-pink-200 mb-1">Quote Reference</p>
          <h2 className="text-2xl font-black">{quote.orderNumber}</h2>
          <p className="text-sm mt-2 text-pink-100">
            {quote.isWalkInCustomer
              ? 'Enter your details below to complete payment'
              : <>Prepared for <span className="font-bold text-white">{quote.customerName}</span></>}
          </p>
        </div>

        {/* Items List */}
        <div className="p-6 space-y-6">
          <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest flex items-center gap-2">
            <Bag color="currentColor" className="w-4 h-4" /> Order Items
          </h3>
          
          {quote.items.map((item: any) => (
            <div key={item.id} className="flex flex-col sm:flex-row gap-4 p-4 bg-gray-50 rounded-2xl border border-gray-100">
              {item.designImage ? (
                <img src={item.designImage} alt="Cake" className="w-full sm:w-24 h-40 sm:h-24 object-cover rounded-xl shadow-sm" />
              ) : (
                <div className="w-full sm:w-24 h-40 sm:h-24 bg-gray-200 rounded-xl flex items-center justify-center">
                  <Reserve color="currentColor" className="w-8 h-8 text-gray-400" />
                </div>
              )}
              
              <div className="flex-1">
                <div className="flex justify-between items-start">
                  <h4 className="text-lg font-black text-gray-900">{item.name}</h4>
                  <p className="text-lg font-black text-[#8B1A4A]">₹{item.price.toFixed(2)}</p>
                </div>
                
                <div className="text-sm text-gray-500 mt-1 font-medium">
                  {item.quantity} × {item.weight && Number(item.weight) > 0 && !item.name?.toLowerCase().includes('bouquet') && !item.name?.toLowerCase().includes('puff') ? `${item.weight}kg ` : ''}{item.flavor && item.flavor !== 'Classic' ? `• ${item.flavor}` : ''}
                </div>
                
                {item.messageOnCake && (
                  <div className="mt-3 bg-white px-3 py-2 rounded-lg border border-gray-100 text-sm">
                    <span className="text-xs font-bold text-gray-400 uppercase mr-2">Message:</span>
                    <span className="font-serif italic text-gray-800">"{item.messageOnCake}"</span>
                  </div>
                )}

                {item.referenceImages.length > 0 && (
                  <div className="mt-4">
                    <p className="text-xs font-bold text-gray-400 uppercase mb-2">Reference Images</p>
                    <div className="flex gap-2 overflow-x-auto pb-2">
                      {item.referenceImages.map((img: string, idx: number) => (
                        <img key={idx} src={img} alt="Ref" className="w-16 h-16 object-cover rounded-lg border border-gray-200" />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Delivery Details */}
        <div className="p-6 border-t border-gray-100 bg-gray-50/50">
          <h3 className="text-sm font-bold text-gray-400 uppercase tracking-widest flex items-center gap-2 mb-4">
            <Location color="currentColor" className="w-4 h-4" /> Delivery Information
          </h3>
          
          <div className="bg-white p-4 rounded-xl border border-gray-200 space-y-4">
            {quote.isWalkInCustomer && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-gray-100">
                <div>
                  <label className="text-xs font-bold text-gray-500 uppercase tracking-wider block mb-1">Your Name *</label>
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Full Name"
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-[#8B1A4A] focus:ring-1 focus:ring-[#8B1A4A]"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-gray-500 uppercase tracking-wider block mb-1">WhatsApp / Mobile Number *</label>
                  <input
                    type="tel"
                    maxLength={10}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="10-digit mobile number"
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-[#8B1A4A] focus:ring-1 focus:ring-[#8B1A4A]"
                  />
                </div>
              </div>
            )}
            {/* Pickup vs Home Delivery Toggle */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-gray-500 uppercase tracking-wider block">
                Select Order Method *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setDeliveryType('PICKUP');
                    setDistanceError(null);
                  }}
                  className={`p-4 rounded-xl border-2 text-left transition-all flex items-start gap-3 ${
                    deliveryType === 'PICKUP'
                      ? 'border-[#8B1A4A] bg-[#8B1A4A]/5 shadow-sm'
                      : 'border-gray-200 hover:border-gray-300 bg-white'
                  }`}
                >
                  <div className={`p-2.5 rounded-full shrink-0 ${deliveryType === 'PICKUP' ? 'bg-[#8B1A4A] text-white' : 'bg-gray-100 text-gray-600'}`}>
                    <Shop color="currentColor" className="w-5 h-5" variant={deliveryType === 'PICKUP' ? 'Bold' : 'Outline'} />
                  </div>
                  <div>
                    <p className={`font-bold text-sm ${deliveryType === 'PICKUP' ? 'text-[#8B1A4A]' : 'text-gray-900'}`}>Store Pickup</p>
                    <p className="text-xs text-gray-500 mt-0.5">Pick up from branch (Free)</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDeliveryType('DELIVERY');
                    if (deliveryCharge <= 0) {
                      setDeliveryCharge(quote.defaultDeliveryCharge || 100);
                    }
                  }}
                  className={`p-4 rounded-xl border-2 text-left transition-all flex items-start gap-3 ${
                    deliveryType === 'DELIVERY'
                      ? 'border-[#8B1A4A] bg-[#8B1A4A]/5 shadow-sm'
                      : 'border-gray-200 hover:border-gray-300 bg-white'
                  }`}
                >
                  <div className={`p-2.5 rounded-full shrink-0 ${deliveryType === 'DELIVERY' ? 'bg-[#8B1A4A] text-white' : 'bg-gray-100 text-gray-600'}`}>
                    <Location color="currentColor" className="w-5 h-5" variant={deliveryType === 'DELIVERY' ? 'Bold' : 'Outline'} />
                  </div>
                  <div>
                    <p className={`font-bold text-sm ${deliveryType === 'DELIVERY' ? 'text-[#8B1A4A]' : 'text-gray-900'}`}>Home Delivery</p>
                    <p className="text-xs text-gray-500 mt-0.5">Delivered to your address</p>
                  </div>
                </button>
              </div>
            </div>

            {deliveryType === 'PICKUP' ? (
              <div className="space-y-2 pt-1">
                {Array.isArray(quote.branches) && quote.branches.length > 0 && (
                  <div>
                    <label className="text-xs font-bold text-gray-500 uppercase tracking-wider block mb-1">
                      Pickup Branch
                    </label>
                    <select
                      value={selectedBranchId}
                      onChange={(e) => setSelectedBranchId(e.target.value)}
                      className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-sm font-medium text-gray-900 focus:outline-none focus:border-[#8B1A4A] focus:ring-1 focus:ring-[#8B1A4A]"
                    >
                      {quote.branches.map((b: any) => (
                        <option key={b.id} value={b.id}>
                          {b.name}{b.address ? ` — ${b.address}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <p className="text-xs text-gray-500">You will pick up this order directly from the selected Gopal Cake Shop branch.</p>
              </div>
            ) : !isEditingAddress && deliveryAddress.trim() ? (
              <div className="space-y-3 pt-1">
                <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-black uppercase tracking-wider text-emerald-700 flex items-center gap-1.5">
                        ✓ Saved Delivery Address
                      </p>
                      <p className="text-sm font-semibold text-gray-900 mt-1 leading-relaxed">
                        {deliveryAddress}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsEditingAddress(true)}
                      className="shrink-0 text-xs font-bold text-[#8B1A4A] bg-white border border-[#8B1A4A]/30 hover:bg-[#8B1A4A]/5 px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
                    >
                      Change
                    </button>
                  </div>
                  {deliveryDistanceKm > 0 && deliveryDistanceKm <= 20 && (
                    <p className="text-xs text-emerald-800 font-medium pt-1 border-t border-emerald-200/70">
                      Distance: {deliveryDistanceKm.toFixed(1)} km • Delivery fee: ₹{effectiveDeliveryCharge}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-4 pt-1">
                {hasSavedDeliveryAddress && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        setDeliveryAddress(quote.deliveryAddress || '');
                        setDeliveryDistanceKm(quote.deliveryDistanceKm || 0);
                        setDeliveryCharge(quote.deliveryCharge || quote.defaultDeliveryCharge || 100);
                        setDeliveryLatitude(quote.deliveryLatitude ?? null);
                        setDeliveryLongitude(quote.deliveryLongitude ?? null);
                        setIsEditingAddress(false);
                      }}
                      className="text-xs font-bold text-gray-500 hover:text-gray-800 underline cursor-pointer"
                    >
                      ← Use Saved Address
                    </button>
                  </div>
                )}
                <div>
                  <label className="text-xs font-bold text-gray-500 uppercase tracking-wider block mb-1">
                    House / Flat No. / Building (Optional)
                  </label>
                  <input
                    type="text"
                    value={houseNo}
                    onChange={(e) => setHouseNo(e.target.value)}
                    placeholder="e.g. Block A, Flat 402"
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-[#8B1A4A] focus:ring-1 focus:ring-[#8B1A4A]"
                  />
                </div>

                <div className="relative z-40">
                  <GoogleAddressPicker
                    onAddressChange={(address) => setDeliveryAddress(address)}
                    onDistancesCalculated={(distances, error) => {
                      if (error) {
                        setDistanceError(error);
                      } else if (distances.length > 0) {
                        setDistanceError(null);
                        const mainBranch = distances.find((d) => d.branch.includes('Uma') || (d as any).isMain) || distances[0];
                        const mainDist = mainBranch.distanceKm;
                        setDeliveryDistanceKm(mainDist);
                        setDeliveryCharge(calculateQuoteDeliveryCharge(mainDist));
                      }
                    }}
                    onCalculating={(calculating) => setIsCalculatingDistance(calculating)}
                    onLocationSelected={(lat, lng) => {
                      setDeliveryLatitude(lat);
                      setDeliveryLongitude(lng);
                    }}
                  />
                </div>

                {isCalculatingDistance && (
                  <p className="text-xs text-gray-500 font-medium">Calculating delivery distance and fee...</p>
                )}

                {distanceError && (
                  <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">{distanceError}</p>
                )}

                {deliveryDistanceKm > 0 && deliveryDistanceKm <= 20 && (
                  <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5 font-medium">
                    Estimated distance: {deliveryDistanceKm.toFixed(1)} km • Delivery fee: ₹{effectiveDeliveryCharge}
                  </p>
                )}

                {deliveryDistanceKm > 20 && (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 space-y-1">
                    <p className="font-bold">Delivery location is {deliveryDistanceKm.toFixed(1)} km away (beyond 20 km limit).</p>
                    <p>Please select Store Pickup or contact Owner Rishi Bhai at +91 97126 32132 for outstation delivery.</p>
                  </div>
                )}

                <div>
                  <label className="text-xs font-bold text-gray-500 uppercase tracking-wider block mb-1">
                    Full Delivery Address & Landmark *
                  </label>
                  <textarea
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.target.value)}
                    placeholder="Full address with landmark..."
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg p-3 text-sm focus:outline-none focus:border-[#8B1A4A] focus:ring-1 focus:ring-[#8B1A4A] transition-all min-h-[75px]"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Summary & Payment */}
        <div className="p-6 border-t border-gray-100">
          <div className="space-y-3 mb-6 text-sm text-gray-600 font-medium">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>₹{quote.subtotal.toFixed(2)}</span>
            </div>
            {quote.discount > 0 && (
              <div className="flex justify-between text-green-600">
                <span>Discount</span>
                <span>-₹{quote.discount.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>{deliveryType === 'PICKUP' ? 'Store Pickup' : 'Delivery Charge'}</span>
              <span>₹{effectiveDeliveryCharge.toFixed(2)}</span>
            </div>
            <div className="flex justify-between items-center pt-4 border-t border-gray-100 mt-4">
              <span className="text-lg font-black text-gray-900">Total Amount</span>
              <span className="text-3xl font-black text-[#8B1A4A]">₹{displayTotalAmount.toFixed(2)}</span>
            </div>
          </div>

          <button
            onClick={handleCheckout}
            disabled={isProcessing || isCalculatingDistance || (deliveryType === 'DELIVERY' && (!deliveryAddress.trim() || deliveryDistanceKm > 20))}
            className="w-full py-5 bg-[#8B1A4A] hover:bg-[#6c1439] text-white rounded-2xl font-bold uppercase tracking-widest text-sm shadow-xl hover:shadow-2xl transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 group"
          >
            {isProcessing ? 'Processing Secure Payment...' : (
              <>Pay ₹{displayTotalAmount.toFixed(2)} <ArrowRight2 color="currentColor" className="w-5 h-5 group-hover:translate-x-1 transition-transform" /></>
            )}
          </button>
          <p className="text-center text-xs text-gray-400 mt-4 uppercase tracking-widest font-bold">Secure Payment Gateway</p>
        </div>

      </div>
    </div>
  );
}
