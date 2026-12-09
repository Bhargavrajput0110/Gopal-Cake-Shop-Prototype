import * as React from 'react'
import { DriverOrderDTO } from '@/dtos/OrderSchemas'
import { Button } from '@/components/ui/button'
import { Call, Location, ArrowRight, Clock, Shop, User, Box, TickCircle } from "iconsax-react"

import { formatTime, formatDate, formatDayLabel } from '@/lib/formatTime'

interface TaskCardProps {
  task: DriverOrderDTO
  onAction: (action: string, extraData?: any) => void
}

export function TaskCard({ task: item, onAction }: TaskCardProps) {
  const [isProcessing, setIsProcessing] = React.useState(false)

  const handleActionClick = (action: string, extraData?: any) => {
    if (isProcessing) return
    setIsProcessing(true)
    onAction(action, extraData)
    setTimeout(() => setIsProcessing(false), 2000)
  }

  const isLate = new Date(item.timeTarget).getTime() < Date.now()
  const isPending = !['DELIVERED', 'FAILED_DELIVERY', 'COMPLETED'].includes(item.status)
  const isCustomerDelivery = item.taskType === 'CUSTOMER_DELIVERY' || !item.taskType // fallback
  const isVendorPickup = item.taskType === 'VENDOR_PICKUP'
  const isBranchTransfer = item.taskType === 'BRANCH_TRANSFER'

  // Format times
  const deliveryTime = new Date(item.timeTarget).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })

  const handleNavigate = () => {
    if (item.googleMapsUrl) {
      window.open(item.googleMapsUrl, '_blank')
      return;
    }
    const destination = (item.status === 'PICKED_UP' || item.status === 'ON_THE_WAY' || item.status === 'OUT_FOR_DELIVERY' || item.status === 'DELIVERING_TO_BRANCH') 
      ? (item.dropoffLocation || item.formattedAddress)
      : (item.pickupLocation || item.formattedAddress)
      
    const encodedAddress = encodeURIComponent(destination || 'Gopal Cake Shop')
    window.open(`https://www.google.com/maps/dir/?api=1&destination=${encodedAddress}`, '_blank')
  }

  const handleCall = () => {
    if (item.customerPhone) window.open(`tel:${item.customerPhone}`, '_self')
  }

  // Icons and Titles based on taskType
  let TaskIcon = Box
  let taskTitle = 'Task'
  
  if (isCustomerDelivery) { TaskIcon = User; taskTitle = 'Customer Delivery'; }
  if (isVendorPickup) { TaskIcon = Shop; taskTitle = 'Vendor Pickup'; }
  if (isBranchTransfer) { TaskIcon = ArrowRight; taskTitle = 'Branch Transfer'; }

  // Action Buttons logic mapped to state machine
  const renderActionButtons = () => {
    if (!isPending) return null;

    if (!item.assignedDriverId) {
      return (
        <Button 
          disabled={isProcessing}
          className="h-14 rounded-full w-full font-bold uppercase tracking-[0.2em] shadow-md hover:shadow-lg transition-all bg-[var(--foreground)] hover:bg-black/90 text-[var(--background)] disabled:opacity-50"
          onClick={() => handleActionClick('ACCEPTED')}
        >
          {isProcessing ? 'Processing...' : 'Accept Task'}
        </Button>
      )
    }

    // IF TASK IS ALREADY PICKED UP / OUT FOR DELIVERY -> SHOW "DELIVERED"
    if (['PICKED_UP', 'DELIVERING_TO_BRANCH', 'OUT_FOR_DELIVERY', 'ON_THE_WAY', 'ON_THE_WAY_TO_VENDOR'].includes(item.status)) {
      return (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            {isCustomerDelivery && (
              <Button 
                variant="outline" 
                className="h-14 rounded-full flex gap-2 items-center justify-center border-border/40 bg-white shadow-sm hover:bg-secondary/5 transition-all text-foreground/70"
                onClick={handleCall}
              >
                <Call color="currentColor" className="w-4 h-4" />
                <span className="text-[10px] font-bold uppercase tracking-widest">Call</span>
              </Button>
            )}
            <Button 
              variant="outline" 
              className={`h-14 rounded-full flex gap-2 items-center justify-center bg-white shadow-sm transition-all border-secondary/30 text-secondary hover:bg-secondary hover:text-white ${!isCustomerDelivery ? 'col-span-2' : ''}`}
              onClick={handleNavigate}
            >
              <Location color="currentColor" className="w-4 h-4" />
              <span className="text-[10px] font-bold uppercase tracking-widest">Navigate</span>
            </Button>
          </div>
          <Button 
            disabled={isProcessing}
            className="h-14 rounded-full w-full font-bold uppercase tracking-[0.2em] shadow-md hover:shadow-lg transition-all bg-emerald-500 hover:bg-emerald-600 text-white flex justify-center items-center gap-2 disabled:opacity-50"
            onClick={() => handleActionClick('DELIVERED')}
          >
            <TickCircle color="currentColor" className="w-5 h-5" /> {isProcessing ? 'Updating...' : 'Delivered'}
          </Button>
          {isCustomerDelivery && (
            <Button
              variant="outline"
              disabled={isProcessing}
              className="h-11 rounded-full w-full font-bold text-[10px] uppercase tracking-widest border-rose-200 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
              onClick={() => handleActionClick('FAILED_DELIVERY')}
            >
              Report Failed Delivery
            </Button>
          )}
        </div>
      )
    }

    // DEFAULT FOR ASSIGNED TASK BEFORE PICKUP -> SHOW "MARK PICKED UP" DIRECTLY!
    return (
      <div className="grid grid-cols-2 gap-3">
        <Button 
          variant="outline" 
          className="h-14 rounded-full flex gap-2 items-center justify-center bg-white shadow-sm transition-all border-secondary/30 text-secondary hover:bg-secondary hover:text-white"
          onClick={handleNavigate}
        >
          <Location color="currentColor" className="w-4 h-4" />
          <span className="text-[10px] font-bold uppercase tracking-widest">Navigate</span>
        </Button>
        <Button 
          disabled={isProcessing}
          className="h-14 rounded-full flex gap-2 items-center justify-center bg-amber-500 hover:bg-amber-600 text-white shadow-md transition-all disabled:opacity-50"
          onClick={() => handleActionClick('PICKED_UP')}
        >
          <span className="text-[10px] font-bold uppercase tracking-widest">{isProcessing ? 'Updating...' : 'Mark Picked Up'}</span>
        </Button>
      </div>
    )
  }

  const borderColor = !isPending ? 'border-emerald-200 shadow-[0_8px_32px_0_rgba(16,185,129,0.08)]' :
                      isLate ? 'border-rose-300 shadow-[0_8px_32px_0_rgba(225,29,72,0.1)]' : 'border-white shadow-[0_8px_32px_0_rgba(74,59,53,0.05)] hover:shadow-[0_16px_48px_0_rgba(74,59,53,0.08)]'

  return (
    <div className={`bg-white/80 backdrop-blur-md rounded-[2rem] border transition-all duration-500 overflow-hidden ${borderColor}`}>
      
      {/* Header Banner */}
      <div className="px-4 py-3 sm:px-6 sm:py-4 flex justify-between items-center bg-[#FCF9F2] border-b border-border/40">
        <div className="flex flex-col">
          <span className="font-serif text-xl sm:text-2xl font-black leading-none">{item.orderNumber}</span>
          <span className="text-[9px] sm:text-[10px] font-bold opacity-70 uppercase tracking-[0.2em] mt-1 flex items-center gap-1.5 text-primary">
            <TaskIcon className="w-3.5 h-3.5" /> {taskTitle}
          </span>
        </div>
        <div className="text-right flex flex-col items-end">
          <span className="font-serif text-base sm:text-xl font-black leading-none flex items-center gap-1.5 text-gray-900">
            <Clock color="currentColor" className="w-3.5 h-3.5 sm:w-4 sm:h-4 opacity-70 text-amber-600"/> {formatTime(item.timeTarget)}
          </span>
          <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-wider text-amber-700 bg-amber-100/70 px-2 py-0.5 rounded-md mt-1 border border-amber-200/80">
            📅 {formatDayLabel(item.timeTarget)} ({formatDate(item.timeTarget)})
          </span>
          <span className="text-[7px] sm:text-[8px] font-bold opacity-70 uppercase tracking-[0.2em] mt-0.5 text-foreground/50">DUE DATE & TIME</span>
        </div>
      </div>

      <div className="p-4 sm:p-6 space-y-4 sm:space-y-6">
        
        {/* Status indicator */}
        <div className="flex justify-between items-center text-xs font-bold uppercase tracking-widest text-foreground/70 bg-secondary/5 px-3 py-1.5 sm:px-4 sm:py-2 rounded-xl border border-secondary/10">
          <span>Status</span>
          <span className="text-primary">{item.status.replace(/_/g, ' ')}</span>
        </div>

        {/* Routing Information */}
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-4">
             <div className="w-2 h-2 rounded-full bg-secondary mt-2 shrink-0"></div>
             <div>
                <span className="text-[9px] uppercase tracking-widest text-foreground/50 font-bold">Pickup From</span>
                <p className="font-serif font-bold text-lg leading-tight">{item.pickupLocation}</p>
             </div>
          </div>
          <div className="pl-1"><div className="w-0.5 h-4 bg-border/60 ml-0.5"></div></div>
          <div className="flex items-start gap-4">
             <div className="w-2.5 h-2.5 rounded-full bg-emerald-500 mt-2 shrink-0 shadow-xs"></div>
             <div className="flex-1 min-w-0">
                <span className="text-[9px] uppercase tracking-widest text-foreground/50 font-bold block">
                  {isCustomerDelivery ? 'Deliver to Customer' : 'Dropoff To'}
                </span>
                
                {isCustomerDelivery && item.customerName && (
                  <p className="font-serif font-black text-lg text-slate-900 leading-tight mt-0.5">
                    {item.customerName}
                  </p>
                )}

                {/* Customer Full Delivery Address */}
                {(item.formattedAddress || item.dropoffLocation) && (
                  <div className="mt-1.5 p-2.5 bg-emerald-50/70 border border-emerald-200/80 rounded-xl text-emerald-950">
                    <div className="flex items-start gap-1.5">
                      <Location color="currentColor" className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <span className="text-[9px] font-black uppercase tracking-wider text-emerald-700 block leading-tight">
                          Customer Address
                        </span>
                        <p className="font-bold text-xs sm:text-sm text-slate-900 leading-snug mt-0.5 break-words">
                          {item.formattedAddress || item.dropoffLocation}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {!item.formattedAddress && !isCustomerDelivery && (
                  <p className="font-serif font-bold text-lg leading-tight mt-0.5">{item.dropoffLocation}</p>
                )}

                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                  {item.distanceKm != null && item.distanceKm > 0 && (
                    <span className="bg-slate-100 text-slate-700 font-bold text-[11px] px-2 py-0.5 rounded-md border border-slate-200">
                      📍 {item.distanceKm.toFixed(1)} km away
                    </span>
                  )}
                  {item.customerPhone && (
                    <a
                      href={`tel:${item.customerPhone}`}
                      onClick={(e) => e.stopPropagation()}
                      className="text-[11px] font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2 py-0.5 rounded-md flex items-center gap-1"
                    >
                      <Call color="currentColor" className="w-3 h-3" /> {item.customerPhone}
                    </a>
                  )}
                </div>
             </div>
          </div>
        </div>

        {/* Financials / Cash Collection */}
        {!isVendorPickup && !isBranchTransfer && item.financialStatus && (
          <div className={`px-4 py-3 rounded-xl border flex justify-between items-center shadow-sm ${item.financialStatus !== 'PAID' ? 'bg-rose-50 border-rose-100' : 'bg-emerald-50 border-emerald-100'}`}>
            <span className={`text-[10px] font-bold uppercase tracking-widest ${item.financialStatus !== 'PAID' ? 'text-rose-600' : 'text-emerald-600'}`}>Payment</span>
            {item.financialStatus !== 'PAID' ? (
              <span className="text-[12px] font-black text-rose-700 bg-rose-200/50 px-2 py-1 rounded flex items-center gap-1 shadow-sm">
                COLLECT ₹{item.pendingBalance || 0}
              </span>
            ) : (
              <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-[0.2em] bg-emerald-100/50 px-2 py-1 rounded">
                PAID ONLINE
              </span>
            )}
          </div>
        )}

        {/* Notes */}
        {item.notes && (
          <div className="bg-amber-50 px-4 py-3 rounded-xl border border-amber-100 shadow-sm">
            <span className="text-[9px] font-bold text-amber-700 uppercase tracking-widest block mb-1">Notes</span>
            <p className="font-serif italic text-amber-900/80">{item.notes}</p>
          </div>
        )}

        {/* Action Buttons */}
        <div className="pt-2">
          {renderActionButtons()}
        </div>

      </div>
    </div>
  )
}
