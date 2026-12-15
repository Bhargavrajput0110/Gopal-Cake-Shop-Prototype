'use client'

import { useState, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { motion, AnimatePresence } from 'framer-motion'
import { Notification, TickCircle, CloseCircle, InfoCircle, Warning2 } from 'iconsax-react'
import { fetchClient } from '@/lib/api/client'
import { useSSE } from '@/hooks/useSSE'

type InAppNotification = {
  id: string
  title: string
  message: string
  isRead: boolean
  isDismissed: boolean
  priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'
  linkUrl?: string | null
  createdAt: string
}

const priorityIcon = (p: InAppNotification['priority']) => {
  if (p === 'URGENT' || p === 'HIGH') return <Warning2 color="currentColor" className="w-4 h-4 text-rose-500 shrink-0" />
  if (p === 'NORMAL') return <InfoCircle color="currentColor" className="w-4 h-4 text-blue-500 shrink-0" />
  return <TickCircle color="currentColor" className="w-4 h-4 text-emerald-500 shrink-0" />
}

export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const queryClient = useQueryClient()
  const router = useRouter()

  const { data } = useQuery({
    queryKey: ['notifications-inbox'],
    queryFn: () =>
      fetchClient<{ success: boolean; data: InAppNotification[] }>(
        '/notifications/inbox?unreadOnly=false'
      ),
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  })

  const notifications = data?.data ?? []
  const unreadCount = notifications.filter((n) => !n.isRead && !n.isDismissed).length
  const prevUnreadRef = useRef<number | null>(null)

  // Play a gentle chime when new unread notifications arrive
  useEffect(() => {
    if (prevUnreadRef.current !== null && unreadCount > prevUnreadRef.current) {
      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
        if (AudioCtx) {
          const ctx = new AudioCtx()
          if (ctx.state === 'running') {
            const osc = ctx.createOscillator()
            const gain = ctx.createGain()
            osc.type = 'sine'
            osc.frequency.setValueAtTime(880, ctx.currentTime)
            gain.gain.setValueAtTime(0.08, ctx.currentTime)
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25)
            osc.connect(gain)
            gain.connect(ctx.destination)
            osc.start()
            osc.stop(ctx.currentTime + 0.25)
          }
        }
      } catch {}
    }
    prevUnreadRef.current = unreadCount
  }, [unreadCount])

  const { mutate: markRead } = useMutation({
    mutationFn: (id: string) =>
      fetchClient(`/notifications/inbox/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'READ' }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications-inbox'] }),
  })

  const { mutate: dismiss } = useMutation({
    mutationFn: (id: string) =>
      fetchClient(`/notifications/inbox/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'DISMISS' }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications-inbox'] }),
  })

  const { mutate: markAllReadMutate } = useMutation({
    mutationFn: () =>
      fetchClient(`/notifications/inbox`, {
        method: 'PATCH',
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications-inbox'] }),
  })

  // Close panel on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    if (open) document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  // Auto mark-all-read after 2.5s of viewing the open panel so unread highlights remain visible first
  useEffect(() => {
    if (!open || unreadCount <= 0) return
    const timer = setTimeout(() => {
      markAllReadMutate()
    }, 2500)
    return () => clearTimeout(timer)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, unreadCount])

  // Connect to SSE stream — auto-reconnects on drop
  useSSE({
    onNotification: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications-inbox'] })
    },
  })

  const markAllRead = () => {
    markAllReadMutate()
  }

  return (
    <div className="relative" ref={panelRef}>
      {/* Bell Button */}
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative p-2.5 bg-card shadow-sm border border-border rounded-full text-primary hover:bg-primary hover:text-white transition-all flex items-center justify-center"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        id="notification-bell-btn"
      >
        <Notification className="w-5 h-5" variant="Bold" color="currentColor" />
        <AnimatePresence>
          {unreadCount > 0 && (
            <motion.span
              key="badge"
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0 }}
              className="absolute -top-1 -right-1 min-w-[20px] h-[20px] bg-rose-600 text-white text-[10px] font-black rounded-full flex items-center justify-center px-1 border-2 border-white shadow-sm"
            >
              {unreadCount > 99 ? '99+' : unreadCount}
            </motion.span>
          )}
        </AnimatePresence>
      </button>

      {/* Dropdown Panel */}
      <AnimatePresence>
        {open && (
          <motion.div
            key="panel"
            initial={{ opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed left-4 right-4 top-[70px] w-auto sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96 bg-card rounded-2xl shadow-2xl border border-border/60 z-[100] overflow-hidden"
            id="notification-panel"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-border/40 bg-secondary/30">
              <span className="font-bold text-sm text-foreground">Notifications</span>
              {unreadCount > 0 && (
                <button
                  onClick={markAllRead}
                  className="text-[10px] font-bold uppercase tracking-widest text-primary hover:text-primary/70 transition-colors"
                >
                  Mark all read
                </button>
              )}
            </div>

            {/* List */}
            <div className="max-h-[380px] overflow-y-auto divide-y divide-border/30">
              {notifications.filter((n) => !n.isDismissed).length === 0 ? (
                <div className="py-12 flex flex-col items-center gap-3 text-muted-foreground">
                  <Notification color="currentColor" className="w-8 h-8 opacity-30" />
                  <p className="text-sm font-medium">All caught up!</p>
                </div>
              ) : (
                notifications
                  .filter((n) => !n.isDismissed)
                  .map((n) => (
                    <div
                      key={n.id}
                      onClick={(e) => {
                        if (n.linkUrl) {
                          router.push(n.linkUrl);
                          setOpen(false);
                        }
                      }}
                      className={`flex gap-3 px-4 py-3 hover:bg-secondary/20 transition-colors cursor-pointer ${!n.isRead ? 'bg-primary/5' : ''}`}
                    >
                      {priorityIcon(n.priority)}
                      <div className="flex-1 min-w-0">
                        <p className={`text-sm leading-snug ${!n.isRead ? 'font-semibold text-foreground' : 'font-medium text-foreground/80'}`}>
                          {n.title}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{n.message}</p>
                        <p className="text-[10px] text-muted-foreground/60 mt-1">
                          {new Date(n.createdAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true })}
                        </p>
                      </div>
                      <div className="flex flex-col gap-1 shrink-0">
                        {!n.isRead && (
                          <button
                            onClick={(e) => { e.stopPropagation(); markRead(n.id); }}
                            className="p-1 text-primary hover:bg-primary/10 rounded transition-colors"
                            title="Mark as read"
                          >
                            <TickCircle color="currentColor" className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          onClick={(e) => { e.stopPropagation(); dismiss(n.id); }}
                          className="p-1 text-muted-foreground hover:bg-secondary rounded transition-colors"
                          title="Dismiss"
                        >
                          <CloseCircle color="currentColor" className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
