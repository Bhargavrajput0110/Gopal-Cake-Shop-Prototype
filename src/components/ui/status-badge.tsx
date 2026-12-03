import * as React from "react"
import { TickCircle, Danger, Clock, CloseCircle, Box, TruckFast, Warning2 } from "iconsax-react"

export type BadgeStatus = 
  | "active" 
  | "out_of_stock" 
  | "inactive"
  | "pending"
  | "processing"
  | "DELIVERED"
  | "CANCELLED"
  | "delayed"
  | "warning"
  | "danger"

interface StatusBadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  status: BadgeStatus
  label?: string
}

export function StatusBadge({ status, label, className, ...props }: StatusBadgeProps) {
  const config: Record<string, { bg: string; text: string; border: string; icon: React.ComponentType<any>; defaultLabel: string }> = {
    active: { bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200", icon: TickCircle, defaultLabel: "ACTIVE" },
    DELIVERED: { bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200", icon: TickCircle, defaultLabel: "DELIVERED" },
    
    out_of_stock: { bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200", icon: Warning2, defaultLabel: "OUT OF STOCK" },
    delayed: { bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200", icon: Warning2, defaultLabel: "DELAYED" },
    warning: { bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200", icon: Warning2, defaultLabel: "SUSPENDED" },
    
    inactive: { bg: "bg-rose-50", text: "text-rose-700", border: "border-rose-200", icon: CloseCircle, defaultLabel: "INACTIVE" },
    CANCELLED: { bg: "bg-rose-50", text: "text-rose-700", border: "border-rose-200", icon: CloseCircle, defaultLabel: "CANCELLED" },
    danger: { bg: "bg-rose-50", text: "text-rose-700", border: "border-rose-200", icon: Danger, defaultLabel: "LOCKED" },
    
    pending: { bg: "bg-blue-50", text: "text-blue-700", border: "border-blue-200", icon: Clock, defaultLabel: "PENDING" },
    processing: { bg: "bg-purple-50", text: "text-purple-700", border: "border-purple-200", icon: Box, defaultLabel: "PROCESSING" },
  }

  const { bg, text, border, icon: Icon, defaultLabel } = config[status] || config.inactive
  const displayLabel = label || defaultLabel

  return (
    <span 
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-bold tracking-wide whitespace-nowrap ${bg} ${text} ${border} ${className || ""}`}
      {...props}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" color="currentColor" variant="Bold" />
      <span>{displayLabel}</span>
    </span>
  )
}
