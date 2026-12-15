"use client"

import { AppSidebar, AppTopbar, ADMIN_NAV_CONFIG, MANAGER_NAV_CONFIG } from "@/components/navigation"
import { PushNotificationManager } from "@/components/notifications/PushNotificationManager"
import { SessionProvider, useSession } from "next-auth/react"
import { usePathname } from "next/navigation"

function AdminLayoutShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const { data: session, status } = useSession()
  const role = ((session?.user as any)?.role || "").toUpperCase()

  // POS create page needs full-screen — no padding, no sidebar interference
  const isPOSPage = pathname === "/admin/orders/create"
  const isInventoryRoute = pathname?.startsWith("/admin/inventory")

  // Never show full Admin Panel sidebar to non-ADMIN users (e.g. Inventory Manager / Sales / Chef on /admin/inventory)
  const useInventoryManagerNav =
    role !== "ADMIN" && (role === "MANAGER" || isInventoryRoute || status === "loading")
  const activeNavConfig = useInventoryManagerNav ? MANAGER_NAV_CONFIG : ADMIN_NAV_CONFIG

  return (
    <div className="min-h-screen mesh-bg">
      {!isPOSPage && <AppSidebar config={activeNavConfig} />}
      <div className={isPOSPage ? "flex flex-col min-h-screen" : "md:pl-64 flex flex-col min-h-screen"}>
        {!isPOSPage && (
          <AppTopbar
            config={activeNavConfig}
            searchPlaceholder={
              useInventoryManagerNav
                ? "Inventory Manager Portal"
                : "Search orders, products, customers..."
            }
          />
        )}
        <main className={isPOSPage ? "flex-1 overflow-hidden" : "flex-1 p-2 sm:p-6 lg:p-8"}>
          {children}
        </main>
      </div>
    </div>
  )
}

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <SessionProvider refetchInterval={300} refetchOnWindowFocus={false}>
      <PushNotificationManager />
      <AdminLayoutShell>{children}</AdminLayoutShell>
    </SessionProvider>
  )
}
