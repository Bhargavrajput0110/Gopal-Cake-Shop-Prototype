'use client'

import * as React from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { fetchClient } from '@/lib/api/client'
import { DriverOrderDTO } from '@/dtos/OrderSchemas'
import { useDriverStore } from './DriverState'
import { TaskCard } from './components/TaskCard'
import { ProofOfDeliveryModal } from './components/ProofOfDeliveryModal'
import { FailureReasonModal } from './components/FailureReasonModal'
import { WifiSquare, Wifi, Refresh, BoxTick, User, Shop, ArrowRight, TickCircle, Car } from "iconsax-react"
import { motion, AnimatePresence } from 'framer-motion'
import { useSession } from 'next-auth/react'
import confetti from 'canvas-confetti'
import { useOrders } from '@/context/OrderContext'

import { BackButton } from '@/components/ui/BackButton'
import { getISTDateKey, shiftISTDateKey } from '@/lib/formatTime'
import { supabase } from '@/lib/supabase'

export default function DriverDashboard() {
  const { updateOrderStatus } = useOrders()
  const { data: session, status: sessionStatus } = useSession()
  const { 
    tasks, 
    setTasks, 
    offlineQueue, 
    queueAction, 
    isOnline, 
    setOnlineStatus, 
    syncQueue,
    optimisticUpdateTask,
    activeDriver,
    setActiveDriver
  } = useDriverStore()

  React.useEffect(() => {
    if (session?.user && (!activeDriver || activeDriver.id !== session.user.id)) {
      setActiveDriver({ id: session.user.id, name: session.user.name || 'Driver' })
    }
  }, [session, activeDriver, setActiveDriver])

  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = React.useState<'AVAILABLE' | 'PENDING' | 'COMPLETED'>('PENDING')
  const hasAutoSelectedTab = React.useRef(false)
  const [toastMessage, setToastMessage] = React.useState<string | null>(null)
  const [isManualRefreshing, setIsManualRefreshing] = React.useState(false)
  
  const [selectedDate, setSelectedDate] = React.useState<string>(() => getISTDateKey())
  React.useEffect(() => {
    setSelectedDate(getISTDateKey())
  }, [])
  
  // Modal state
  const [activeTask, setActiveTask] = React.useState<DriverOrderDTO | null>(null)
  const [modalType, setModalType] = React.useState<'DELIVERED' | 'FAILED_DELIVERY' | null>(null)

  // Network listener
  React.useEffect(() => {
    const handleOnline = () => {
      setOnlineStatus(true)
      syncQueue().then(() => queryClient.invalidateQueries({ queryKey: ['driver-tasks'] }))
    }
    const handleOffline = () => setOnlineStatus(false)

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [setOnlineStatus, syncQueue, queryClient])

  // Fetch initial data
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['driver-tasks', activeDriver?.id, selectedDate],
    queryFn: () => fetchClient<{ success: boolean, data: DriverOrderDTO[] }>(`/driver/deliveries?driverId=${activeDriver?.id}&date=${selectedDate}&_t=${Date.now()}`),
    refetchInterval: isOnline ? 20000 : false,
    refetchOnWindowFocus: true,
    enabled: isOnline && !!activeDriver
  })

  // Live Supabase Realtime updates so new ready orders / driver assignments appear within ~1 second
  React.useEffect(() => {
    if (!activeDriver?.id || !isOnline) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const triggerRefresh = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ['driver-tasks', activeDriver.id] })
      }, 600)
    }

    const channel = supabase
      .channel(`driver-live-${activeDriver.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'Order' }, triggerRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'BranchTransfer' }, triggerRefresh)
      .subscribe()

    return () => {
      if (timer) clearTimeout(timer)
      supabase.removeChannel(channel)
    }
  }, [activeDriver?.id, isOnline, queryClient])

  const handleManualRefresh = async () => {
    setIsManualRefreshing(true)
    try {
      await refetch()
      setToastMessage('Tasks refreshed!')
      setTimeout(() => setToastMessage(null), 2000)
    } finally {
      setIsManualRefreshing(false)
    }
  }

  const previousTaskIds = React.useRef<Set<string>>(new Set())

  const playNewTaskChime = () => {
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      const ctx = new AudioContextClass();
      
      const playChimeTone = (freq: number, startTime: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(ctx.destination);
        osc.frequency.value = freq; osc.type = "sine";
        gain.gain.setValueAtTime(0.3, startTime);
        gain.gain.exponentialRampToValueAtTime(0.01, startTime + 0.6);
        osc.start(startTime); osc.stop(startTime + 0.6);
      };
      
      // Happy notification double-chime (D5 then F#5)
      playChimeTone(587.33, ctx.currentTime); 
      playChimeTone(739.99, ctx.currentTime + 0.2); 
    } catch (e) {
      console.log('Audio playback failed', e);
    }
  }

  React.useEffect(() => {
    let newTasksList = [];
    if (data && data.success && data.data) {
      newTasksList = data.data;
    } else if (data && Array.isArray(data)) {
      newTasksList = data as any;
    }
    
    setTasks(newTasksList);
    
    if (newTasksList.length > 0) {
      const currentTaskIds = new Set<string>(newTasksList.map((t: any) => String(t.id)));
      
      // If we already loaded tasks previously, check for new ones
      if (previousTaskIds.current.size > 0) {
        const hasNewTask = newTasksList.some((t: any) => !previousTaskIds.current.has(t.id));
        if (hasNewTask) {
          playNewTaskChime();
          if ('Notification' in window && Notification.permission === 'granted') {
            const title = 'New Task Available!';
            const options = { body: 'A new delivery, pickup, or transfer task has been added to your queue.' };
            if ('serviceWorker' in navigator) {
              navigator.serviceWorker.ready.then(reg => reg.showNotification(title, options));
            } else {
              new Notification(title, options);
            }
          }
        }
      }
      
      previousTaskIds.current = currentTaskIds;
    }
  }, [data, setTasks])

  // Modals state
  const [activeExtraData, setActiveExtraData] = React.useState<any>(null)

  const handleAction = (item: DriverOrderDTO, action: string, extraData?: any) => {
    if (action === 'DELIVERED' || action === 'FAILED_DELIVERY') {
      setActiveTask(item)
      setModalType(action)
      setActiveExtraData(extraData)
      return
    }

    processAction(item, action, extraData)
  }

  const processAction = async (item: DriverOrderDTO, action: string, extraData?: any) => {
    const timestamp = new Date().toISOString()

    const isBranchTransferTask = item.id.startsWith('transfer-')
    const isVendorTask = item.id.startsWith('vendor-')
    // Strip prefix to get real DB id
    const realId = item.id
      .replace('transfer-', '')
      .replace('vendor-', '')
      .replace('delivery-', '')
      .replace('task-', '')

    const payload = { orderId: realId, action, timestamp, ...extraData }

    // State machine logic
    let newStatus = item.status
    let newDriverId = item.assignedDriverId
    if (action === 'ACCEPTED') {
      newStatus = 'ACCEPTED'
      newDriverId = activeDriver?.id || null // Assign to me!
    }
    if (action === 'START_TRIP') newStatus = item.taskType === 'VENDOR_PICKUP' ? 'ON_THE_WAY_TO_VENDOR' : 'ON_THE_WAY'
    if (action === 'PICKED_UP') newStatus = item.taskType === 'CUSTOMER_DELIVERY' ? 'OUT_FOR_DELIVERY' : (item.taskType === 'VENDOR_PICKUP' ? 'DELIVERING_TO_BRANCH' : 'DELIVERING_TO_BRANCH')
    if (action === 'DELIVERED') {
      newStatus = isBranchTransferTask ? 'COMPLETED' : 'DELIVERED'
      confetti({
        particleCount: 150,
        spread: 80,
        origin: { y: 0.6 },
        colors: ['#10B981', '#C5A059', '#F59E0B']
      })
    }
    if (action === 'FAILED_DELIVERY') newStatus = 'FAILED_DELIVERY'

    optimisticUpdateTask(item.id, { status: newStatus as any, assignedDriverId: newDriverId })

    if (!isOnline) {
      queueAction(payload)
      setToastMessage(`Action queued (Offline mode)`);
      setTimeout(() => setToastMessage(null), 3000);
    } else {
      try {
        if (isBranchTransferTask) {
          // Branch transfer: route to the correct endpoint based on the action
          if (action === 'DELIVERED') {
            // Driver has physically delivered the cake to the original pickup branch (e.g. Varasiya).
            // This marks the transfer RECEIVED and moves the order back to the pickup branch.
            await fetchClient(`/driver/deliveries/${realId}/branch-delivered`, {
              method: 'PATCH',
              body: JSON.stringify({ action, timestamp, driverId: activeDriver?.id })
            })
          } else if (action === 'START_TRIP' || action === 'PICKED_UP') {
            // Driver has picked up the cake and is heading to the destination branch.
            // Mark the transfer as IN_TRANSIT without moving the order yet.
            await fetchClient(`/driver/deliveries/${realId}/branch-transit`, {
              method: 'PATCH',
              body: JSON.stringify({ action, timestamp, driverId: activeDriver?.id })
            })
          } else if (action === 'ACCEPTED') {
            // Driver accepted the transfer task — assign driver in DB
            await fetchClient(`/driver/deliveries/${realId}/branch-accept`, {
              method: 'PATCH',
              body: JSON.stringify({ action, timestamp, driverId: activeDriver?.id })
            })
          }
        } else if (isVendorTask) {
          await fetchClient(`/driver/deliveries/${realId}/vendor-status`, {
            method: 'PATCH',
            body: JSON.stringify(payload)
          })
        } else {
          // Route all driver delivery actions through /driver/deliveries/[orderId]/status
          // so COD/UPI paymentMethod, cashCollected, proofUrl, and state machine transitions are persisted atomically.
          await fetchClient(`/driver/deliveries/${realId}/status`, {
            method: 'PATCH',
            body: JSON.stringify(payload)
          })
        }
        queryClient.invalidateQueries({ queryKey: ['driver-tasks', activeDriver?.id] })
        setToastMessage(`Task successfully updated!`);
        setTimeout(() => setToastMessage(null), 3000);
      } catch (err: any) {
        console.error("Action failed:", err);
        const errMsg = err?.message || String(err);
        const status = err?.status || err?.statusCode;
        const isClientRejection =
          status === 400 ||
          status === 403 ||
          status === 404 ||
          status === 409 ||
          /CONCURRENCY_ERROR|Conflict|Invalid|Forbidden|Cannot|already|outside driver/i.test(errMsg);
        if (isClientRejection) {
          setToastMessage(errMsg.length < 100 ? errMsg : `Order status already updated. Refreshing...`);
          queryClient.invalidateQueries({ queryKey: ['driver-tasks', activeDriver?.id] });
        } else {
          queueAction(payload);
          setToastMessage(`Action queued (Network error)`);
        }
        setTimeout(() => setToastMessage(null), 3000);
      }
    }

    setModalType(null)
    setActiveTask(null)
  }

  // Derived state
  const DONE_STATUSES = ['DELIVERED', 'FAILED_DELIVERY', 'COMPLETED']
  const availableTasks = tasks.filter(t => !t.assignedDriverId && !DONE_STATUSES.includes(t.status))
  const myTasks = tasks.filter(t => activeDriver && t.assignedDriverId === activeDriver.id)
  
  const pendingTasks = myTasks.filter(d => !DONE_STATUSES.includes(d.status))
  // Completed = ALL done tasks (including vendor pickups which have no assignedDriverId)
  const completedTasks = tasks.filter(d => DONE_STATUSES.includes(d.status))

  // On initial load, if the driver has no assigned tasks yet but there are open-pool tasks waiting,
  // auto-switch to Available so they immediately see orders instead of an empty "Standby" screen.
  React.useEffect(() => {
    if (!hasAutoSelectedTab.current && data) {
      hasAutoSelectedTab.current = true
      if (pendingTasks.length === 0 && availableTasks.length > 0) {
        setActiveTab('AVAILABLE')
      }
    }
  }, [data, pendingTasks.length, availableTasks.length])
  
  // TODAY'S TASK COUNTS: from ALL tasks (not just mine) to show full day workload
  const allActiveTasks = tasks.filter(t => !['DELIVERED', 'FAILED_DELIVERY', 'COMPLETED'].includes(t.status))
  const customerCount = allActiveTasks.filter(t => t.taskType === 'CUSTOMER_DELIVERY').length
  const vendorCount = allActiveTasks.filter(t => t.taskType === 'VENDOR_PICKUP').length
  const branchCount = allActiveTasks.filter(t => t.taskType === 'BRANCH_TRANSFER').length

  // Wait until the live session matches activeDriver so a previous driver's cached name/tasks never flash on shared phones
  if (sessionStatus === 'loading' || !activeDriver || (session?.user?.id && activeDriver.id !== session.user.id)) {
    return (
      <div className="h-full bg-background flex flex-col items-center justify-center p-6">
        <div className="w-12 h-12 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin mb-4"></div>
        <p className="text-muted-foreground font-bold">Loading profile...</p>
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto bg-background pb-20 relative">
      {/* Toast Notification */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -50, x: "-50%" }}
            animate={{ opacity: 1, y: 0, x: "-50%" }}
            exit={{ opacity: 0, y: -20, x: "-50%" }}
            className="fixed top-24 left-1/2 z-[100] w-[90%] max-w-[400px] bg-white border border-emerald-100 shadow-[0_8px_32px_rgba(16,185,129,0.15)] rounded-2xl px-6 py-4 flex items-center gap-3"
          >
            <TickCircle color="currentColor" className="w-6 h-6 text-emerald-500 shrink-0" />
            <span className="font-bold text-emerald-900 text-sm leading-tight">{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>
      
      {/* Header */}
      <header className="bg-white/80 md:backdrop-blur-md border-b border-border/60 px-4 py-3 sm:p-6 sticky top-0 z-20 flex justify-between items-center shadow-xs">
        <div>
          <h1 className="font-serif text-xl sm:text-3xl font-bold tracking-tight text-foreground leading-none">Driver Tasks</h1>
          <p className="text-[9px] sm:text-[10px] font-sans font-bold text-primary uppercase tracking-[0.2em] mt-0.5 sm:mt-1">Driving as {activeDriver.name}</p>
        </div>
        <div className="flex items-center gap-2 sm:gap-4">
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={isManualRefreshing}
            className="bg-muted/80 hover:bg-muted text-foreground px-2.5 py-1.5 rounded-full border border-border flex items-center gap-1 text-[9px] sm:text-[10px] font-bold uppercase tracking-wider shadow-xs active:scale-95 transition-transform"
            title="Refresh Tasks"
          >
            <Refresh color="currentColor" className={`w-3 h-3 ${isManualRefreshing ? 'animate-spin text-primary' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          {offlineQueue.length > 0 && (
            <span className="bg-amber-100 text-amber-700 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-[8px] sm:text-[9px] font-bold uppercase tracking-widest flex items-center gap-1 shadow-xs border border-amber-200">
              <Refresh color="currentColor" className="w-2.5 h-2.5 sm:w-3 sm:h-3 animate-spin" /> {offlineQueue.length} Pending
            </span>
          )}
          {isOnline ? (
            <span className="text-emerald-600 bg-emerald-50 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full border border-emerald-100 flex items-center gap-1 text-[8px] sm:text-[9px] font-bold uppercase tracking-widest shadow-xs">
              <Wifi color="currentColor" className="w-2.5 h-2.5 sm:w-3 sm:h-3" /> Online
            </span>
          ) : (
            <span className="text-rose-600 bg-rose-50 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full border border-rose-100 flex items-center gap-1 text-[8px] sm:text-[9px] font-bold uppercase tracking-widest shadow-xs">
              <WifiSquare color="currentColor" className="w-2.5 h-2.5 sm:w-3 sm:h-3" /> Offline
            </span>
          )}
        </div>
      </header>

      {/* Date Filter & Summary Ribbon */}
      <div className="px-3 sm:px-6 pt-3 pb-1">
        <div className="flex items-center justify-between gap-2 overflow-x-auto pb-1.5 scrollbar-hide">
          <div className="flex items-center gap-1.5 shrink-0">
            <button 
              onClick={() => setSelectedDate(getISTDateKey())}
              className={`px-3 py-1.5 rounded-full font-bold text-[11px] sm:text-xs whitespace-nowrap transition-all ${selectedDate === getISTDateKey() ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}
            >
              Today
            </button>
            <button 
              onClick={() => setSelectedDate(shiftISTDateKey(getISTDateKey(), 1))}
              className={`px-3 py-1.5 rounded-full font-bold text-[11px] sm:text-xs whitespace-nowrap transition-all ${selectedDate === shiftISTDateKey(getISTDateKey(), 1) ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-muted text-muted-foreground hover:bg-muted/80'}`}
            >
              Tomorrow
            </button>
            <input 
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="px-2.5 py-1 rounded-full font-bold text-[11px] sm:text-xs bg-muted text-muted-foreground border-none outline-none focus:ring-1 focus:ring-primary/40"
            />
          </div>
        </div>
      </div>

      {/* Summary Pills — Swipeable on mobile */}
      <div className="px-3 sm:px-6 pt-1 pb-1">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-hide">
           <div className="flex items-center gap-1 bg-blue-600 border border-blue-700 px-2.5 py-1 rounded-lg text-white font-black text-[9px] sm:text-[10px] uppercase tracking-wider shrink-0 shadow-xs">
              <Shop color="currentColor" className="w-3 h-3" /> Vendors ({vendorCount})
           </div>
           <div className="flex items-center gap-1 bg-purple-600 border border-purple-700 px-2.5 py-1 rounded-lg text-white font-black text-[9px] sm:text-[10px] uppercase tracking-wider shrink-0 shadow-xs">
              <User color="currentColor" className="w-3 h-3" /> Customers ({customerCount})
           </div>
           <div className="flex items-center gap-1 bg-orange-500 border border-orange-600 px-2.5 py-1 rounded-lg text-white font-black text-[9px] sm:text-[10px] uppercase tracking-wider shrink-0 shadow-xs">
              <ArrowRight color="currentColor" className="w-3 h-3" /> Transfers ({branchCount})
           </div>
           <div className="flex items-center gap-1 bg-emerald-500 border border-emerald-600 px-2.5 py-1 rounded-lg text-white font-black text-[9px] sm:text-[10px] uppercase tracking-wider shrink-0 shadow-xs">
              <TickCircle color="currentColor" className="w-3 h-3" /> Done ({completedTasks.length})
           </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="px-3 sm:px-6 py-2 flex gap-1.5 sm:gap-3">
        <button 
          onClick={() => setActiveTab('AVAILABLE')}
          className={`flex-1 py-2 sm:py-3 px-1.5 rounded-xl sm:rounded-full font-bold text-[10px] sm:text-[11px] uppercase tracking-wider transition-all duration-200 shadow-xs flex items-center justify-center gap-1 ${activeTab === 'AVAILABLE' ? 'bg-amber-500 text-white border border-amber-600' : 'bg-white text-foreground/70 border border-border/80 hover:border-secondary/20 hover:text-secondary'}`}
        >
          <span>Available</span>
          <span className="opacity-90">({availableTasks.length})</span>
        </button>
        <button 
          onClick={() => setActiveTab('PENDING')}
          className={`flex-1 py-2 sm:py-3 px-1.5 rounded-xl sm:rounded-full font-bold text-[10px] sm:text-[11px] uppercase tracking-wider transition-all duration-200 shadow-xs flex items-center justify-center gap-1 ${activeTab === 'PENDING' ? 'bg-primary text-primary-foreground border border-primary/20' : 'bg-white text-foreground/70 border border-border/80 hover:border-secondary/20 hover:text-secondary'}`}
        >
          <span>My Tasks</span>
          <span className="opacity-90">({pendingTasks.length})</span>
        </button>
        <button 
          onClick={() => setActiveTab('COMPLETED')}
          className={`flex-1 py-2 sm:py-3 px-1.5 rounded-xl sm:rounded-full font-bold text-[10px] sm:text-[11px] uppercase tracking-wider transition-all duration-200 shadow-xs flex items-center justify-center gap-1 ${activeTab === 'COMPLETED' ? 'bg-emerald-500 text-white border border-emerald-600' : 'bg-white text-foreground/70 border border-border/80 hover:border-secondary/20 hover:text-secondary'}`}
        >
          <span>Done</span>
          <span className="opacity-90">({completedTasks.length})</span>
        </button>
      </div>

      {/* List */}
      <div className="px-3 sm:px-6 py-2 space-y-3 sm:space-y-4">
        {isLoading && tasks.length === 0 ? (
          <div className="text-center p-8 text-muted-foreground font-bold">Loading route...</div>
        ) : activeTab === 'AVAILABLE' ? (
          availableTasks.length > 0 ? (
            availableTasks.map(item => (
              <TaskCard key={item.id} task={item} onAction={(action, extraData) => handleAction(item, action, extraData)} />
            ))
          ) : (
            <motion.div initial={{opacity:0, scale:0.95}} animate={{opacity:1, scale:1}} className="text-center p-12 bg-white/60 rounded-3xl border border-dashed border-secondary/30 flex flex-col items-center shadow-sm">
              <BoxTick color="currentColor" className="w-16 h-16 text-secondary/30 mb-3" />
              <p className="font-serif font-black text-2xl text-secondary">No open tasks</p>
              <p className="text-xs font-bold uppercase tracking-widest text-secondary/70 mt-1">Everything is assigned!</p>
            </motion.div>
          )
        ) : activeTab === 'PENDING' ? (
          pendingTasks.length > 0 ? (
            pendingTasks.map(item => (
              <TaskCard key={item.id} task={item} onAction={(action, extraData) => handleAction(item, action, extraData)} />
            ))
          ) : (
            <motion.div initial={{opacity:0, scale:0.95}} animate={{opacity:1, scale:1}} className="text-center p-12 bg-white/60 rounded-3xl border border-dashed border-emerald-500/30 flex flex-col items-center shadow-sm mt-4">
              <Car color="currentColor" className="w-16 h-16 text-emerald-500/30 mb-3" />
              <p className="font-serif font-black text-2xl text-emerald-900">Standby</p>
              <p className="text-xs font-bold uppercase tracking-widest text-emerald-700/70 mt-1">No pending tasks right now.</p>
              {availableTasks.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('AVAILABLE')}
                  className="mt-4 px-5 py-2.5 rounded-full bg-amber-500 hover:bg-amber-600 text-white font-black text-xs uppercase tracking-wider shadow-md active:scale-95 transition-transform"
                >
                  View {availableTasks.length} Available {availableTasks.length === 1 ? 'Order' : 'Orders'} →
                </button>
              )}
            </motion.div>
          )
        ) : (
          completedTasks.length > 0 ? (
            completedTasks.map(item => (
              <TaskCard key={item.id} task={item} onAction={() => {}} />
            ))
          ) : (
            <motion.div initial={{opacity:0, scale:0.95}} animate={{opacity:1, scale:1}} className="text-center p-12 bg-white/60 rounded-3xl border border-dashed border-foreground/10 flex flex-col items-center shadow-sm mt-4">
              <TickCircle color="currentColor" className="w-16 h-16 text-foreground/20 mb-3" />
              <p className="font-serif font-black text-2xl text-foreground/60">No History</p>
              <p className="text-xs font-bold uppercase tracking-widest text-foreground/40 mt-1">You haven't completed tasks today.</p>
            </motion.div>
          )
        )}
      </div>

      {/* Modals */}
      {modalType === 'DELIVERED' && activeTask && (
        <ProofOfDeliveryModal
          expectedAmount={activeTask.pendingBalance || 0}
          paymentStatus={activeTask.pendingBalance && activeTask.pendingBalance > 0 ? 'COD' : 'PAID'}
          onClose={() => setModalType(null)}
          onConfirm={(cash, notes, paymentMethod, proofUrl) =>
            processAction(activeTask, 'DELIVERED', {
              cashCollected: cash,
              notes,
              paymentMethod: paymentMethod || 'CASH',
              proofUrl,
            })
          }
        />
      )}

      {modalType === 'FAILED_DELIVERY' && activeTask && (
        <FailureReasonModal
          onClose={() => setModalType(null)}
          onConfirm={(reason, notes) => processAction(activeTask, 'FAILED_DELIVERY', { failureReason: reason, notes })}
        />
      )}
    </div>
  )
}
