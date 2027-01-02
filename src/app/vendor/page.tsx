"use client";
import { useEffect, useRef, useState } from "react";
import { formatTime, formatDate, formatDayLabel, getISTDateKey, shiftISTDateKey } from "@/lib/formatTime";
import { TickCircle, Refresh2, Gallery, Location, Danger, CloseSquare, Clock, DocumentDownload, Maximize, Flash, Play, BagTick, DocumentUpload, Copy, TickSquare } from "iconsax-react";
import { motion, AnimatePresence } from "framer-motion";
import CloudinaryUploader from "@/components/ui/CloudinaryUploader";
import { useSession } from "next-auth/react";
import { authSignOut } from "@/lib/authUtils";
import { useRouter } from "next/navigation";

// Custom Hook for SLA Countdown
const useSLA = (timeTarget: string | undefined, isCompleted: boolean) => {
  const [timeLeftStr, setTimeLeftStr] = useState("");
  const [isUrgent, setIsUrgent] = useState(false);

  useEffect(() => {
    if (!timeTarget || isCompleted) {
      if (isCompleted) setTimeLeftStr("Delivered");
      return;
    }

    const updateSLA = () => {
      const now = new Date().getTime();
      const target = new Date(timeTarget).getTime();
      const msLeft = target - now;
      
      if (msLeft <= 0) {
        setTimeLeftStr("LATE");
        setIsUrgent(true);
      } else {
        const minLeft = Math.floor(msLeft / 60000);
        if (minLeft < 120) { // Under 2 hours is urgent for vendors
          setIsUrgent(true);
        } else {
          setIsUrgent(false);
        }

        if (minLeft < 60) {
          setTimeLeftStr(`Due in ${minLeft}m`);
        } else {
          const h = Math.floor(minLeft / 60);
          const m = minLeft % 60;
          setTimeLeftStr(`Due in ${h}h ${m}m`);
        }
      }
    };

    updateSLA();
    const interval = setInterval(updateSLA, 60000); 
    return () => clearInterval(interval);
  }, [timeTarget, isCompleted]);

  return { timeLeftStr, isUrgent };
};

// Synthesize Zomato/Blinkit style audio chime sound
function playOrderChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
    osc1.frequency.setValueAtTime(880, ctx.currentTime + 0.15); // A5
    gain1.gain.setValueAtTime(0.3, ctx.currentTime);
    gain1.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start();
    osc1.stop(ctx.currentTime + 0.6);
  } catch (e) {
    console.error(e);
  }
}

function triggerPhoneNotification(orderNumber: string, productName: string, instructions: string) {
  if (typeof window !== 'undefined' && 'Notification' in window) {
    const title = `🔔 New Order Assignment! #${orderNumber}`;
    const options = {
      body: `${productName} — "${instructions || 'Custom task assigned'}"`,
      icon: '/images/gopal-cakes-logo.png',
      tag: orderNumber
    };

    const showNotif = () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.ready.then(reg => reg.showNotification(title, options));
      } else {
        new Notification(title, options);
      }
    };

    if (Notification.permission === 'granted') {
      showNotif();
    } else if (Notification.permission !== 'denied') {
      Notification.requestPermission().then(permission => {
        if (permission === 'granted') {
          showNotif();
        }
      });
    }
  }
}

export default function VendorTasks() {
  const { data: session, status } = useSession();
  const router = useRouter();

  const [tasks, setTasks] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [activeVendor, setActiveVendor] = useState<{id: string, name: string, type: string} | null>(null);
  const [fullscreenImage, setFullscreenImage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'ACTIVE' | 'COMPLETED'>('ACTIVE');
  const [dateFilter, setDateFilter] = useState<'TODAY' | 'TOMORROW' | 'ALL'>('ALL');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(true);
  const prevTaskIdsRef = useRef<string[]>([]);
  const fetchSeqRef = useRef(0);
  const mutationSeqRef = useRef(0);
  const inFlightMutationsRef = useRef(0);
  const updatingTaskIdsRef = useRef<Set<string>>(new Set());
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login");
    } else if (session?.user) {
      setActiveVendor({
        id: session.user.id,
        name: session.user.name || "Vendor Studio",
        type: session.user.role || "Vendor Partner"
      });
      // Request phone notification permission on load
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission();
      }
    }
  }, [session, status, router]);

  const fetchTasks = async (showLoading = false, force = false) => {
    // Never let a background poll run while a mutation is in flight
    if (!force && inFlightMutationsRef.current > 0) return;
    if (force && abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    const mySeq = ++fetchSeqRef.current;
    const myMutationSeq = mutationSeqRef.current;

    if (showLoading) setIsLoading(true);
    try {
      const res = await fetch(`/api/v1/vendor/tasks?_t=${Date.now()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const json = await res.json();

      // Discard stale poll if a newer fetch or mutation occurred while this GET was in flight
      if (
        mySeq !== fetchSeqRef.current ||
        myMutationSeq !== mutationSeqRef.current ||
        inFlightMutationsRef.current > 0
      ) {
        return;
      }

      if (json.success) {
        // Check for new tasks to trigger chime and push notification (uses live refs to avoid stale polling closure)
        const currentIds = json.data.map((item: any) => item.id);
        const prevIds = prevTaskIdsRef.current;
        
        if (prevIds.length > 0) {
          const newTasks = json.data.filter((item: any) => !prevIds.includes(item.id));
          if (newTasks.length > 0) {
            if (soundEnabledRef.current) playOrderChime();
            const firstNew = newTasks[0];
            triggerPhoneNotification(
              firstNew.order?.orderNumber || 'Task',
              firstNew.productName || firstNew.parentItem?.productName || 'New Task',
              firstNew.instructions || firstNew.notes || ''
            );
            setToastMessage(`🔔 NEW ORDER ASSIGNED TO YOUR STUDIO!`);
          }
        }
        prevTaskIdsRef.current = currentIds;

        // Map backend schema to UI format
        const mapped = json.data.map((item: any) => {
          const imgUrl = item.parentItem?.designImageUrl || item.designImageUrl || item.image || item.order?.items?.[0]?.designImageUrl || item.order?.items?.[0]?.image || "";
          return {
            id: item.id,
            vendorId: item.assignedVendor?.id || "UNKNOWN",
            instructions: item.instructions || item.notes || "",
            designImageUrl: imgUrl,
            order: {
              orderNumber: item.order?.orderNumber || "Task",
              branch: { name: item.order?.branch?.name || "Kitchen" },
              targetDate: item.order?.targetDate
            },
            productName: item.productName || item.parentItem?.productName || "Custom Fulfillment Task",
            quantity: item.quantity || 1,
            status: item.status,
            parentItem: {
              productName: item.parentItem?.productName || item.productName || "Custom Task",
              notes: item.instructions || item.notes || item.parentItem?.notes || "",
              designImageUrl: imgUrl,
              gallery: (item.parentItem?.gallery && item.parentItem.gallery.length > 0)
                ? item.parentItem.gallery
                : (item.parentItem?.media && item.parentItem.media.length > 0)
                ? item.parentItem.media.map((m: any) => m.url)
                : (item.media && item.media.length > 0)
                ? item.media.map((m: any) => m.url)
                : null
            }
          };
        });
        setTasks(mapped);
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      console.error(e);
      if (showLoading) setToastMessage("Failed to load tasks");
    } finally {
      if (mySeq === fetchSeqRef.current && abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (showLoading) setIsLoading(false);
    }
  };

  useEffect(() => {
    if (activeVendor) {
      fetchTasks(true);
      // Auto poll every 15 seconds only while tab is visible
      const interval = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        fetchTasks(false);
      }, 15000);
      const onVisibility = () => {
        if (!document.hidden) fetchTasks(false);
      };
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibility);
      }
      return () => {
        clearInterval(interval);
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', onVisibility);
        }
      };
    }
  }, [activeVendor]);

  const onUpdate = async (id: string, action: string, mediaUrl?: string) => {
    // Synchronous ref lock prevents rapid double-taps on phones
    if (updatingTaskIdsRef.current.has(id)) return;
    updatingTaskIdsRef.current.add(id);
    mutationSeqRef.current += 1;
    inFlightMutationsRef.current += 1;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    const nextStatus = action === 'ACCEPTED' ? 'accepted' : action === 'MAKING' ? 'in_production' : 'ready';
    setTasks(prev => prev.map(t => t.id === id ? { ...t, status: nextStatus } : t));

    try {
      const res = await fetch(`/api/v1/vendor/tasks/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action, mediaUrl })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || "Failed to update status");

      if (action === 'READY_FOR_PICKUP') {
        setToastMessage(`Masterpiece submitted successfully!`);
      } else {
        setToastMessage(action === 'ACCEPTED' ? `Assignment Accepted.` : `Production Started.`);
      }
    } catch (e) {
      console.error(e);
      setToastMessage("Failed to update status");
    } finally {
      updatingTaskIdsRef.current.delete(id);
      inFlightMutationsRef.current = Math.max(0, inFlightMutationsRef.current - 1);
      // Force-sync authoritative server state so stale polls can never snap the card back
      await fetchTasks(false, true);
      setTimeout(() => setToastMessage(null), 3000);
    }
  };

  if (status === 'loading' || isLoading || !activeVendor) {
    return (
      <div className="flex flex-col justify-center items-center min-h-[70vh] bg-gray-50">
        <Refresh2 color="currentColor" className="animate-spin w-10 h-10 text-amber-600 mb-3" />
        <span className="font-ui text-xs font-bold uppercase tracking-widest text-gray-500">Loading Studio Tasks...</span>
      </div>
    );
  }

  // ── Date filter helpers (IST-accurate) ───────────────────────────────────────
  const todayStr    = getISTDateKey();
  const tomorrowStr = shiftISTDateKey(todayStr, 1);

  const myTasks = tasks;
  const COMPLETED_STATUSES = ['completed', 'delivered', 'ready', 'ready_for_pickup'];
  const isTaskCompleted = (status?: string) => COMPLETED_STATUSES.includes((status || '').toLowerCase());
  const tabFiltered = myTasks.filter(t =>
    activeTab === 'ACTIVE' ? !isTaskCompleted(t.status) : isTaskCompleted(t.status)
  );

  const displayedTasks = tabFiltered.filter(t => {
    if (dateFilter === 'ALL') return true;
    const targetDate = t.order?.targetDate;
    if (!targetDate) return dateFilter === 'TODAY'; // no date → show only on TODAY
    const taskDateStr = getISTDateKey(targetDate);
    return dateFilter === 'TODAY' ? taskDateStr === todayStr : taskDateStr === tomorrowStr;
  }).sort((a, b) => {
    const timeA = a.order?.targetDate ? new Date(a.order.targetDate).getTime() : 0;
    const timeB = b.order?.targetDate ? new Date(b.order.targetDate).getTime() : 0;
    return timeA - timeB;
  });

  // STUDIO DASHBOARD
  return (
    <div className="min-h-screen bg-gray-50 pb-32">
      
      {/* Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -50, x: "-50%" }}
            animate={{ opacity: 1, y: 0, x: "-50%" }}
            exit={{ opacity: 0, y: -20, x: "-50%" }}
            className="fixed top-6 left-1/2 z-[100] bg-gray-900 shadow-2xl rounded-2xl px-6 py-4 flex items-center gap-3"
          >
            <TickCircle color="currentColor" className="w-6 h-6 text-emerald-400" />
            <span className="font-ui text-[10px] uppercase tracking-widest font-black text-white">{toastMessage}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header (Chef-Style Compact Sticky Bar) */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-40 shadow-xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex justify-between items-center gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-display text-xl sm:text-2xl font-black text-gray-900">{activeVendor.name}</h1>
              <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-black uppercase tracking-wider">
                {activeVendor.type === 'VENDOR_FLORIST' ? '🌸 Florist' : activeVendor.type === 'VENDOR_PHOTO' ? '📸 Photo Print' : activeVendor.type === 'VENDOR_ACRYLIC' ? '✨ Acrylic' : activeVendor.type}
              </span>
            </div>
            {/* Live KPI Strip */}
            <div className="flex items-center gap-3 mt-1.5 text-[11px] font-bold">
              <span className="text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                Pending: {tasks.filter(t => !['accepted','chef_accepted','making','in_production','ready','ready_for_pickup','completed','delivered'].includes((t.status||'').toLowerCase())).length}
              </span>
              <span className="text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md border border-indigo-200">
                Working: {tasks.filter(t => ['accepted','chef_accepted','making','in_production'].includes((t.status||'').toLowerCase())).length}
              </span>
              <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                Ready: {tasks.filter(t => ['ready','ready_for_pickup'].includes((t.status||'').toLowerCase())).length}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => fetchTasks(true, true)}
              className="p-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl transition-colors"
              title="Refresh tasks"
            >
              <Refresh2 color="currentColor" className="w-4 h-4" />
            </button>
            <button 
              onClick={() => {
                authSignOut("/login")
                document.cookie = "e2e-bypass-auth=; path=/; max-age=0";
                router.push("/login");
              }}
              className="px-4 py-2.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl font-ui text-[10px] uppercase tracking-wider font-black transition-colors"
            >
              Sign Out
            </button>
          </div>
        </div>
        
        {/* Tabs + Date Filter Pills (Compact Single Bar) */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 bg-gray-50/80">
          <div className="flex items-center gap-1.5">
            <button 
              onClick={() => setActiveTab('ACTIVE')}
              className={`px-3.5 py-1.5 rounded-lg text-[10px] uppercase tracking-wider font-black transition-all ${activeTab === 'ACTIVE' ? 'bg-gray-900 text-white shadow-sm' : 'bg-white border border-gray-200 text-gray-500 hover:text-gray-800'}`}
            >
              Active Queue
            </button>
            <button 
              onClick={() => setActiveTab('COMPLETED')}
              className={`px-3.5 py-1.5 rounded-lg text-[10px] uppercase tracking-wider font-black transition-all ${activeTab === 'COMPLETED' ? 'bg-gray-900 text-white shadow-sm' : 'bg-white border border-gray-200 text-gray-500 hover:text-gray-800'}`}
            >
              Completed
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {(['ALL', 'TODAY', 'TOMORROW'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setDateFilter(f)}
                className={`px-3 py-1.5 rounded-full font-ui text-[10px] uppercase tracking-wider font-black transition-all ${
                  dateFilter === f
                    ? f === 'TODAY'
                      ? 'bg-amber-500 text-white shadow-sm'
                      : f === 'TOMORROW'
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-white border border-gray-200 text-gray-600 hover:border-gray-400'
                }`}
              >
                {f === 'ALL' ? `📋 All (${displayedTasks.length})` : f === 'TODAY' ? "📅 Today" : "⏭️ Tomorrow"}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Task Board (Chef-Style 2-Column Responsive Grid) */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-6 pb-16">
        {displayedTasks.length === 0 ? (
          <div className="py-24 flex flex-col items-center justify-center text-center">
            <div className="w-20 h-20 bg-emerald-50 text-emerald-500 rounded-full flex items-center justify-center mb-4">
              <TickCircle color="currentColor" className="w-10 h-10" />
            </div>
            <h2 className="font-display font-black text-3xl text-gray-900 mb-1">Queue Clear</h2>
            <p className="font-editorial italic text-gray-500 text-lg">
              {activeTab === 'ACTIVE' ? 'No pending assignments for this filter.' : 'No completed history yet.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {displayedTasks.map((task) => {
              const o = task.order || {};
              const p = task.parentItem || {};
              
              let statusLabel = 'Pending Review';
              let btnAction = 'ACCEPTED';
              let btnLabel = 'ACCEPT ASSIGNMENT';
              let btnColor = 'bg-gray-900 text-white hover:bg-gray-800';
              
              const s = (task.status || '').toLowerCase();
              
              if (s === 'accepted' || s === 'chef_accepted') {
                statusLabel = 'Accepted';
                btnAction = 'MAKING';
                btnLabel = 'START PRODUCTION';
                btnColor = 'bg-indigo-600 text-white hover:bg-indigo-700';
              } else if (s === 'making' || s === 'in_production') {
                statusLabel = 'In Production';
                btnAction = 'READY_FOR_PICKUP';
                btnLabel = 'MARK AS READY';
                btnColor = 'bg-emerald-500 text-white hover:bg-emerald-600 shadow-[0_0_20px_rgba(16,185,129,0.3)]';
              } else if (s === 'ready' || s === 'ready_for_pickup') {
                statusLabel = 'Ready for Pickup';
                btnAction = '';
                btnLabel = '✓ READY FOR PICKUP';
                btnColor = 'bg-emerald-100 text-emerald-800 font-bold border border-emerald-300 cursor-default';
              } else if (s === 'completed' || s === 'delivered') {
                statusLabel = 'Completed';
                btnAction = '';
                btnLabel = 'DELIVERED';
                btnColor = 'bg-gray-100 text-gray-400 cursor-not-allowed';
              }

              return (
                <TaskCard 
                  key={task.id} 
                  task={task} 
                  o={o} 
                  p={p} 
                  statusLabel={statusLabel}
                  btnAction={btnAction}
                  btnLabel={btnLabel}
                  btnColor={btnColor}
                  onUpdate={onUpdate}
                  onImageClick={setFullscreenImage}
                  isCompleted={isTaskCompleted(task.status)}
                  isPhotographer={activeVendor.type === 'VENDOR_PHOTO'}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Fullscreen Image Modal */}
      <AnimatePresence>
        {fullscreenImage && (
          <motion.div initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} className="fixed inset-0 bg-black/95 backdrop-blur-md z-[100] flex items-center justify-center p-4">
            <button onClick={() => setFullscreenImage(null)} className="absolute top-6 right-6 p-4 bg-white/10 rounded-full hover:bg-white/20 text-white transition-colors"><CloseSquare color="currentColor" className="w-8 h-8"/></button>
            <motion.img 
              initial={{scale:0.9, opacity:0}} animate={{scale:1, opacity:1}} exit={{scale:0.9, opacity:0}}
              src={fullscreenImage} 
              alt="Reference Fullscreen" 
              className="max-w-full max-h-[90vh] object-contain rounded-xl shadow-2xl" 
            />
            <button
              type="button"
              onClick={() => {
                if (!fullscreenImage) return;
                const a = document.createElement('a');
                a.href = fullscreenImage;
                a.download = `reference-${Date.now()}.jpg`;
                a.target = '_blank';
                a.rel = 'noopener noreferrer';
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
              }}
              className="absolute bottom-10 px-8 py-4 bg-white text-gray-900 rounded-full font-ui text-[11px] uppercase tracking-widest font-black shadow-2xl flex items-center gap-2 hover:bg-gray-100"
            >
              <DocumentDownload color="currentColor" className="w-5 h-5"/> Download Image
            </button>
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}

// Sub-component for the Task Card to isolate SLA hook
function TaskCard({ task, o, p, statusLabel, btnAction, btnLabel, btnColor, onUpdate, onImageClick, isCompleted, isPhotographer }: any) {
  const { timeLeftStr, isUrgent } = useSLA(o.targetDate, isCompleted);
  const targetDate = o.targetDate ? new Date(o.targetDate) : new Date();
  const [copied, setCopied] = useState(false);

  const s = (task.status || '').toLowerCase();
  
  // Progress Step index (0: Pending, 1: Accepted, 2: Making, 3: Ready/Completed)
  let stepIndex = 0;
  if (s === 'accepted' || s === 'chef_accepted') stepIndex = 1;
  if (s === 'making' || s === 'in_production') stepIndex = 2;
  if (s === 'ready' || s === 'ready_for_pickup' || s === 'completed' || s === 'delivered') stepIndex = 3;

  const copyOrderId = () => {
    if (o.orderNumber) {
      navigator.clipboard.writeText(o.orderNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const [isUpdating, setIsUpdating] = useState(false);
  const isUpdatingRef = useRef(false);
  const [proofUrl, setProofUrl] = useState<string | undefined>(undefined);

  const handleUpdate = async () => {
    if (isUpdatingRef.current || isUpdating || isCompleted) return;
    isUpdatingRef.current = true;
    setIsUpdating(true);
    try {
      await onUpdate(task.id, btnAction, proofUrl);
    } finally {
      isUpdatingRef.current = false;
      setIsUpdating(false);
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0, y: 16 }} 
      animate={{ opacity: 1, y: 0 }} 
      className={`bg-white rounded-2xl shadow-sm border ${isCompleted ? 'border-gray-200 opacity-80' : 'border-gray-200 hover:border-amber-400/60 hover:shadow-md'} transition-all duration-300 overflow-hidden flex flex-col group`}
    >
      {/* Visual Reference (Top Banner — Chef Card Style) */}
      <div className="w-full bg-gray-900/5 relative overflow-hidden flex flex-col min-h-[210px] border-b border-gray-100">
        {p.gallery && p.gallery.length > 0 ? (
           <div className="flex-1 flex flex-col p-6 bg-slate-950 text-white min-h-[340px]">
             <div className="flex justify-between items-center mb-4">
               <div>
                 <h3 className="font-display font-black text-lg text-amber-300">Design & Print Assets</h3>
                 <p className="font-ui text-[9px] text-gray-400 font-bold uppercase tracking-widest">Cake Design + Customer Photo</p>
               </div>
               <span className="px-3 py-1 bg-amber-400/20 border border-amber-400/30 rounded-full font-ui text-[9px] uppercase tracking-widest font-black text-amber-300">
                 {p.gallery.length} Assets
               </span>
             </div>
             
             <div className="grid grid-cols-2 gap-3 mb-4">
                {p.gallery.map((img: string, idx: number) => {
                  const isCakeDesign = idx === 0 && (p.designImageUrl || task.designImageUrl);
                  const label = isCakeDesign ? "🎂 Cake Design" : "📸 Customer Photo (Print)";
                  return (
                    <div key={idx} className={`relative overflow-hidden rounded-xl shadow-md border group/img ${isCakeDesign ? 'border-amber-400/30' : 'border-blue-400/30'} ${p.gallery.length === 1 || (idx === 0 && p.gallery.length % 2 !== 0) ? 'col-span-2 aspect-[4/3]' : 'aspect-square'}`}>
                      <img src={img} alt={`Asset ${idx}`} className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover/img:scale-110" />
                      <div className="absolute inset-0 bg-black/60 opacity-0 group-hover/img:opacity-100 transition-opacity flex flex-col items-center justify-center gap-2">
                        <button onClick={() => onImageClick(img)} className="p-3 bg-white/20 backdrop-blur-md rounded-full text-white hover:bg-white/40 transition-colors shadow-lg" title="View Fullscreen">
                          <Maximize color="currentColor" className="w-5 h-5" />
                        </button>
                        {!isCakeDesign && (
                          <a
                            href={img}
                            download={`customer-photo-${idx}.jpg`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="p-2.5 bg-blue-500/80 backdrop-blur-md rounded-full text-white hover:bg-blue-500 transition-colors shadow-lg"
                            title="Download this photo"
                          >
                            <DocumentDownload color="currentColor" className="w-4 h-4" />
                          </a>
                        )}
                        <span className="font-ui text-[8px] font-black uppercase tracking-widest text-amber-300">{label}</span>
                      </div>
                      <div className={`absolute top-2 left-2 px-2.5 py-1 backdrop-blur-md rounded-lg font-ui text-[8px] font-black border ${isCakeDesign ? 'bg-black/70 text-amber-300 border-amber-400/30' : 'bg-blue-900/80 text-blue-200 border-blue-400/30'}`}>
                        {label}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Download Buttons Row */}
              <div className="mt-auto flex flex-col gap-2">
                {/* Download ALL Customer Photos (excludes Cake Design) */}
                {p.gallery.filter((_: string, i: number) => !(i === 0 && (p.designImageUrl || task.designImageUrl))).length > 0 && (
                  <button
                    onClick={async () => {
                      const customerPhotos = p.gallery.filter((_: string, i: number) => !(i === 0 && (p.designImageUrl || task.designImageUrl)));
                      for (let i = 0; i < customerPhotos.length; i++) {
                        const url = customerPhotos[i];
                        try {
                          const res = await fetch(url);
                          const blob = await res.blob();
                          const a = document.createElement('a');
                          a.href = URL.createObjectURL(blob);
                          a.download = `customer-photo-${i + 1}.jpg`;
                          document.body.appendChild(a);
                          a.click();
                          document.body.removeChild(a);
                          URL.revokeObjectURL(a.href);
                          // Small delay between downloads so browser doesn't block
                          if (i < customerPhotos.length - 1) await new Promise(r => setTimeout(r, 400));
                        } catch {
                          window.open(url, '_blank');
                        }
                      }
                    }}
                    className="w-full py-3.5 bg-blue-500 hover:bg-blue-600 text-white rounded-xl font-ui text-[10px] uppercase tracking-widest font-black flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-lg"
                  >
                    <DocumentDownload color="currentColor" className="w-4 h-4" />
                    Download All Customer Photos ({p.gallery.filter((_: string, i: number) => !(i === 0 && (p.designImageUrl || task.designImageUrl))).length})
                  </button>
                )}
                {/* Also keep individual cake design download */}
                {(p.designImageUrl || task.designImageUrl) && (
                  <a
                    href={p.designImageUrl || task.designImageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-2.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-400/30 rounded-xl font-ui text-[9px] uppercase tracking-widest font-black flex items-center justify-center gap-2 transition-all active:scale-[0.98]"
                  >
                    <DocumentDownload color="currentColor" className="w-3.5 h-3.5" />
                    View Cake Design Reference
                  </a>
                )}
              </div>
           </div>
        ) : (p.designImageUrl || task.designImageUrl || task.image || p.image || p.gallery?.[0]) ? (
          <div className="relative flex-1 flex items-center justify-center group/img min-h-[340px] bg-black">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.designImageUrl || task.designImageUrl || task.image || p.image || p.gallery?.[0]} alt="Reference" className="absolute inset-0 w-full h-full object-cover opacity-90 transition-transform duration-1000 group-hover/img:scale-105" />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/30" />
            
            {/* Hover Action */}
            <div className="absolute inset-0 opacity-0 group-hover/img:opacity-100 transition-opacity flex items-center justify-center gap-4 z-10">
              <button onClick={() => onImageClick(p.designImageUrl || task.designImageUrl || task.image || p.image || p.gallery?.[0])} className="p-4 bg-white/20 backdrop-blur-md rounded-full text-white hover:bg-white/40 transition-colors shadow-2xl border border-white/40" title="View Fullscreen">
                <Maximize color="currentColor" className="w-6 h-6" />
              </button>
            </div>
            
            <div className="absolute bottom-4 left-6 right-6 flex justify-between items-center z-10">
              <span className="font-ui text-[9px] uppercase tracking-widest font-black text-amber-300 bg-black/60 px-3 py-1 rounded-full backdrop-blur-md border border-amber-400/30">
                {task.productName?.toLowerCase().includes('flower') || task.productName?.toLowerCase().includes('bouquet') || p.productName?.toLowerCase().includes('bouquet') || task.assignedVendor?.role === 'VENDOR_FLORIST' || task.vendorType === 'flower'
                  ? '🌸 Bouquet & Floral Reference'
                  : '🎂 Design & Reference Photo'
                }
              </span>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col justify-center p-8 bg-gradient-to-br from-slate-900 via-purple-950 to-slate-900 text-white relative overflow-hidden min-h-[340px]">
            <div className="absolute top-0 right-0 w-48 h-48 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
            <div className="w-12 h-12 bg-amber-400/10 border border-amber-400/20 rounded-2xl flex items-center justify-center mb-4 text-amber-300 font-bold text-xl">
              📝
            </div>
            <span className="font-ui text-[9px] uppercase tracking-widest font-black text-amber-400 mb-1">Requirement Specification</span>
            <h3 className="font-display font-black text-2xl text-white mb-3">{p.productName || task.productName}</h3>
            <div className="bg-white/10 border border-white/15 p-4 rounded-xl mb-4 backdrop-blur-md">
              <p className="font-ui text-[8px] uppercase tracking-widest font-black text-purple-300 mb-1">Custom Notes</p>
              <p className="font-editorial italic text-amber-200 text-sm font-bold leading-relaxed whitespace-pre-wrap">
                {task.instructions || p.notes 
                  ? `"${task.instructions || p.notes}"`
                  : <span className="text-white/50 not-italic font-normal text-xs">No special instructions added.</span>
                }
              </p>
            </div>
            <p className="font-ui text-[9px] font-bold text-gray-400">No reference image attached. Fulfill according to text specification above.</p>
          </div>
        )}
      </div>

      {/* Details (Compact Chef-Style Body) */}
      <div className="p-5 flex flex-col flex-1 justify-between">
        
        {/* Step Progress Bar */}
        <div className="mb-6 bg-gray-50 border border-gray-200/80 p-3 rounded-2xl">
          <div className="flex justify-between items-center text-[9px] font-black uppercase tracking-widest mb-2 px-1">
            <span className={stepIndex >= 1 ? 'text-amber-700' : 'text-gray-400'}>1. Accepted</span>
            <span className={stepIndex >= 2 ? 'text-indigo-700' : 'text-gray-400'}>2. Production</span>
            <span className={stepIndex >= 3 ? 'text-emerald-700' : 'text-gray-400'}>3. Ready</span>
          </div>
          <div className="w-full bg-gray-200 h-2 rounded-full overflow-hidden flex">
            <div className={`h-full transition-all duration-500 ${stepIndex >= 1 ? 'bg-amber-500 w-1/3' : 'w-0'}`} />
            <div className={`h-full transition-all duration-500 ${stepIndex >= 2 ? 'bg-indigo-600 w-1/3' : 'w-0'}`} />
            <div className={`h-full transition-all duration-500 ${stepIndex >= 3 ? 'bg-emerald-500 w-1/3' : 'w-0'}`} />
          </div>
        </div>

        {/* Order ID & Title */}
        <div className="flex justify-between items-start mb-6 gap-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="font-mono text-xs font-black text-indigo-700 bg-indigo-50 border border-indigo-200/80 px-2.5 py-1 rounded-lg">
                #{o.orderNumber || 'Task'}
              </span>
              {o.orderNumber && (
                <button 
                  onClick={copyOrderId} 
                  className="text-gray-400 hover:text-indigo-600 transition-colors p-1"
                  title="Copy Order ID"
                >
                  {copied ? <TickSquare color="currentColor" className="w-4 h-4 text-emerald-600" /> : <Copy color="currentColor" className="w-4 h-4" />}
                </button>
              )}
            </div>
            <h2 className={`font-display font-black text-3xl md:text-4xl leading-tight ${isCompleted ? 'text-gray-500' : 'text-gray-900'}`}>{p.productName || task.productName}</h2>
          </div>
          {task.quantity > 1 && (
          <div className="text-right shrink-0 bg-amber-50/70 border border-amber-200/80 px-5 py-3 rounded-2xl shadow-sm">
            <p className="font-ui text-[8px] uppercase tracking-widest font-black text-amber-800 mb-0.5">Required Qty</p>
            <p className="font-display font-black text-3xl text-amber-950">{task.quantity}</p>
          </div>
          )}
        </div>

        {/* SLA & Location */}
        <div className="grid grid-cols-2 gap-4 mb-6">
          <div className={`p-4 rounded-2xl border ${isUrgent && !isCompleted ? 'bg-rose-50 border-rose-200' : isCompleted ? 'bg-emerald-50 border-emerald-100' : 'bg-amber-50/50 border-amber-200/70'}`}>
            <p className={`font-ui text-[9px] uppercase tracking-widest font-black mb-1 flex items-center gap-1.5 ${isUrgent && !isCompleted ? 'text-rose-600' : isCompleted ? 'text-emerald-600' : 'text-amber-800'}`}>
              <Clock color="currentColor" className="w-3.5 h-3.5"/> {isCompleted ? 'Delivery Status' : 'Target SLA'}
            </p>
            <p className={`font-display font-black text-xl ${isUrgent && !isCompleted ? 'text-rose-600' : isCompleted ? 'text-emerald-600' : 'text-gray-900'}`}>{timeLeftStr}</p>
            {!isCompleted && o.targetDate && (
              <p className="font-ui text-[10px] font-bold text-amber-900/80 mt-1">
                📅 {formatDayLabel(o.targetDate)} ({formatDate(o.targetDate)}) · {formatTime(o.targetDate)}
              </p>
            )}
          </div>

          <div className="p-4 rounded-2xl bg-gray-50 border border-gray-200/80">
            <p className="font-ui text-[9px] uppercase tracking-widest font-black text-gray-500 mb-1 flex items-center gap-1.5">
              <Location color="currentColor" className="w-3.5 h-3.5 text-indigo-600"/> Destination
            </p>
            <p className="font-display font-black text-lg text-gray-900 leading-tight">{o.branch?.name || 'Main Kitchen'}</p>
            <p className="font-ui text-[9px] font-bold text-gray-500 mt-1">Deliver to Decorator Counter</p>
          </div>
        </div>

        {/* Sales Instructions Box — only show if Sanket Bhai provided real instructions */}
        {!isCompleted && (task.instructions || p.notes) && (
          <div className="mb-6 p-5 bg-purple-50/80 rounded-2xl border-2 border-purple-200/80 flex gap-3.5 text-purple-950 shadow-sm">
            <Danger color="currentColor" className="w-6 h-6 text-purple-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-ui text-[9px] uppercase tracking-widest font-black text-purple-800 mb-1">
                💬 Sales Instructions & Special Requirements
              </p>
              <p className="font-editorial italic text-base text-purple-900 font-bold leading-relaxed whitespace-pre-wrap">
                &quot;{task.instructions || p.notes}&quot;
              </p>
            </div>
          </div>
        )}

        {/* Action Button + Optional Finished Photo Proof Upload */}
        <div className="pt-4 border-t border-gray-100 mt-auto space-y-3">
          {!isCompleted && btnAction === 'READY_FOR_PICKUP' && (
            <div className="p-3 rounded-2xl bg-amber-50/60 border border-amber-200/70">
              <CloudinaryUploader
                maxFiles={1}
                folder="vendor-proofs"
                label="Upload Finished Photo Proof (Optional)"
                existingImages={proofUrl ? [proofUrl] : []}
                onUploadSuccess={(urls) => setProofUrl(urls[0])}
              />
            </div>
          )}
          {s === 'ready' || s === 'ready_for_pickup' || isCompleted ? (
            <div className="w-full py-5 rounded-2xl bg-emerald-100/80 border-2 border-emerald-300 text-emerald-800 font-ui text-[11px] uppercase tracking-widest font-black flex items-center justify-center gap-2 shadow-sm">
              <TickCircle color="currentColor" className="w-5 h-5 text-emerald-600" />
              Ready for Pickup (Submitted to Branch)
            </div>
          ) : (
            <button 
              type="button"
              disabled={isCompleted || isUpdating}
              onClick={handleUpdate}
              className={`w-full py-5 rounded-2xl font-ui text-[11px] uppercase tracking-[0.2em] font-black transition-all duration-300 active:scale-[0.98] touch-manipulation select-none shadow-lg flex items-center justify-center gap-2 ${
                isUpdating ? 'opacity-50 cursor-not-allowed bg-gray-500 text-white' :
                btnAction === 'ACCEPTED' 
                  ? 'bg-amber-500 hover:bg-amber-600 text-white shadow-amber-500/20' 
                  : btnAction === 'MAKING' 
                  ? 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-600/20' 
                  : 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-emerald-500/30'
              }`}
            >
              {isUpdating ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  {btnAction === 'ACCEPTED' && <Flash color="currentColor" className="w-4 h-4" />}
                  {btnAction === 'MAKING' && <Play color="currentColor" className="w-4 h-4" />}
                  {btnAction === 'READY_FOR_PICKUP' && <BagTick color="currentColor" className="w-4 h-4" />}
                </>
              )}
              {isUpdating ? 'UPDATING...' : btnLabel}
            </button>
          )}
        </div>

      </div>
    </motion.div>
  );
}
