"use client"

import { useSession, signOut } from "next-auth/react"
import { SearchNormal1 } from "iconsax-react"
import { cn } from "@/lib/utils"
import { MobileNav } from "./MobileNav"
import type { AppConfig } from "./navigation.types"
import { NotificationBell } from "@/components/layout/NotificationBell"
import { authSignOut } from "@/lib/authUtils";

interface AppTopbarProps {
  config: AppConfig
  /** Optional: show the global search bar (default: true) */
  showSearch?: boolean
  /** Optional: search placeholder text */
  searchPlaceholder?: string
  /** Optional: override topbar className */
  className?: string
}

export function AppTopbar({
  config,
  showSearch = true,
  searchPlaceholder = "Search...",
  className,
}: AppTopbarProps) {
  const sessionObj = useSession ? useSession() : null
  const session = sessionObj?.data
  const isSessionLoading = sessionObj?.status === "loading" || !session?.user
  const displayName = session?.user?.name || ''
  const rawRole = (session?.user as any)?.role || ''
  const isInvMgr = String(rawRole).toUpperCase() === 'MANAGER'
  const displayRole = isInvMgr ? 'Inventory Manager' : rawRole
  const mobileDisplayRole = isInvMgr ? 'Inv. Mgr' : rawRole
  const displayInitials = displayName
    ? displayName.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase()
    : ''

  return (
    <header
      className={cn(
        "h-16 glass-panel border-b-0 border-l-0 border-r-0 sticky top-0 z-20 flex items-center justify-between gap-2 px-3 sm:px-6 shrink-0 max-w-full overflow-x-clip",
        className
      )}
    >
      <div className="flex items-center gap-3 sm:gap-4 shrink-0 sm:flex-1 min-w-0">
        {/* Mobile hamburger */}
        <div className="shrink-0">
          <MobileNav config={config} />
        </div>

        {/* Search */}
        {showSearch && (
          <div className="relative w-full max-w-md hidden sm:block">
            <SearchNormal1 color="currentColor" className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
            <input
              type="search"
              placeholder={searchPlaceholder}
              className="w-full pl-9 pr-4 py-2 rounded-lg border border-input bg-background/50 focus:bg-background focus:ring-2 focus:ring-primary/50 text-sm transition-all outline-none"
            />
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 sm:gap-4 min-w-0">
        {/* Live Notification Bell */}
        <div className="shrink-0">
          <NotificationBell />
        </div>

        {/* User avatar and Auth Info */}
        <div className="flex items-center gap-2 sm:gap-3 border-l border-border pl-2.5 sm:pl-4 min-w-0">
          {isSessionLoading ? (
            <div className="flex items-center gap-2 animate-pulse" aria-label="Loading profile">
              <div className="hidden sm:block h-8 w-8 rounded-full bg-muted shrink-0" />
              <div className="flex flex-col gap-1.5">
                <div className="h-3 w-20 sm:w-28 rounded bg-muted" />
                <div className="h-2.5 w-14 rounded bg-muted/70" />
              </div>
            </div>
          ) : (
            <>
              <div
                className="hidden sm:flex h-8 w-8 rounded-full bg-primary/20 border border-primary/30 items-center justify-center text-primary font-bold text-sm shrink-0"
                title={displayName}
              >
                {displayInitials}
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider sm:tracking-widest text-foreground flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <span className="truncate max-w-[115px] sm:max-w-[200px]">{displayName}</span>
                  {displayRole && (
                    <span className="bg-[var(--brand-champagne)]/10 text-[var(--brand-champagne)] border border-[var(--brand-champagne)]/20 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider sm:tracking-widest shrink-0 shadow-sm whitespace-nowrap">
                      <span className="sm:hidden">{mobileDisplayRole}</span>
                      <span className="hidden sm:inline">{displayRole}</span>
                    </span>
                  )}
                </span>
                <button onClick={() => { authSignOut("/login") }} className="text-[9px] font-bold text-muted-foreground hover:text-rose-600 transition-colors uppercase tracking-[0.2em] cursor-pointer text-left w-max">
                  Sign Out
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  )
}
