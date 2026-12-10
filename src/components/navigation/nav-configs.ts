/**
 * Navigation configurations for each ERP portal.
 * Each config drives AppSidebar, MobileNav, and AppTopbar — no duplication.
 */

import { Category, Bag, Profile2User, Shop, Setting2, Box, Tag, People, TruckFast, Notification, Chart, Clock, Star1, ClipboardText, Car, Card, AddCircle, Activity, Reserve, BoxTick, ArrowSwapHorizontal, Gallery, Coffee, Cake, Lovely, ScanBarcode, Receipt21 } from "iconsax-react"
import type { AppConfig } from "./navigation.types"

import { signOut } from "next-auth/react"
import { authSignOut } from "@/lib/authUtils";

const SIGN_OUT = async () => {
  try {
    await authSignOut("/login")
  } catch (e) {
    window.location.href = "/login"
  }
}

// ─── Admin ────────────────────────────────────────────────────────────────────
export const ADMIN_NAV_CONFIG: AppConfig = {
  appName: "Gopal Cake Shop",
  appSubtitle: "Admin Panel",
  rootHref: "/admin",
  user: { name: "Rishi Bhai", role: "Admin", initials: "R" },
  
  nav: [
    {
      label: "Management",
      items: [
        { name: "Dashboard",     href: "/admin",                icon: Category },
        { name: "Orders",        href: "/admin/orders",         icon: Bag },
        { name: "Transfers",     href: "/admin/transfers",      icon: ArrowSwapHorizontal },
        { name: "Products",      href: "/admin/products",       icon: Box },
        { name: "Categories",    href: "/admin/categories",     icon: Tag },
        { name: "Design Library",href: "/admin/design-library", icon: Star1 },
        { name: "Hot Bakes",     href: "/admin/hot-bakes",      icon: Coffee },
        { name: "Fresh Cakes",   href: "/admin/fresh-cakes",    icon: Cake },
        { name: "Bouquets",      href: "/admin/bouquets",       icon: Lovely },
        { name: "Users",         href: "/admin/users",          icon: Profile2User },
        { name: "Customers",     href: "/admin/customers",      icon: People },
        { name: "Drivers",       href: "/admin/drivers",        icon: TruckFast },
        { name: "Media",         href: "/admin/media",          icon: Gallery },
        { name: "Reviews",       href: "/admin/reviews",        icon: Star1 },
        { name: "Inventory & Barcode", href: "/admin/inventory", icon: ScanBarcode },
        { name: "Notifications", href: "/admin/notifications",  icon: Notification },
        { name: "Analytics",     href: "/admin/analytics",      icon: Chart },
        { name: "Accounts & Ledger", href: "/admin/accounts",   icon: Card },
        { name: "Settings",      href: "/admin/settings",       icon: Setting2 },
      ],
    },
  ],
}

// ─── Sales ───────────────────────────────────────────────────────────────────
export const SALES_NAV_CONFIG: AppConfig = {
  appName: "Gopal Bakery",
  appSubtitle: "Sales Desk",
  rootHref: "/sales",
  
  nav: [
    {
      items: [
        { name: "Command Center",        href: "/sales",          icon: Activity },
        { name: "Orders",                href: "/sales/orders",   icon: ClipboardText },
        { name: "POS Terminal",          href: "/sales/pos",       icon: Shop },
        { name: "Purchase Bills",        href: "/sales/purchases", icon: Receipt21 },
        { name: "Live Inventory",        href: "/admin/inventory", icon: ScanBarcode },
        { name: "Delivery Assignment",   href: "/sales/delivery", icon: Car },
        { name: "Vendor Dispatch",       href: "/sales/vendors",  icon: TruckFast },
        { name: "Payments",              href: "/sales/payments", icon: Card },
        { name: "Transfers",             href: "/sales/transfers",icon: ArrowSwapHorizontal },
      ],
    },
  ],
}

// ─── Inventory Manager ───────────────────────────────────────────────────────
export const MANAGER_NAV_CONFIG: AppConfig = {
  appName: "Gopal Cake Shop",
  appSubtitle: "Inventory Manager",
  rootHref: "/admin/inventory",
  user: { name: "Inventory Manager", role: "Inventory Manager", initials: "IM" },
  
  nav: [
    {
      label: "Inventory",
      items: [
        { name: "Bakery Inventory",    href: "/admin/inventory", icon: ScanBarcode },
        { name: "Purchase Bills",      href: "/sales/purchases", icon: Receipt21 },
      ],
    },
    {
      label: "Sales Tasks",
      items: [
        { name: "Sales Overview",      href: "/sales",           icon: Activity },
        { name: "Orders",              href: "/sales/orders",    icon: ClipboardText },
        { name: "POS Terminal",        href: "/sales/pos",       icon: Shop },
        { name: "Delivery Assignment", href: "/sales/delivery",  icon: Car },
        { name: "Vendor Dispatch",     href: "/sales/vendors",   icon: TruckFast },
        { name: "Payments",            href: "/sales/payments",  icon: Card },
        { name: "Transfers",           href: "/sales/transfers", icon: ArrowSwapHorizontal },
      ],
    },
  ],
}

// ─── Chef ─────────────────────────────────────────────────────────────────────
export const CHEF_NAV_CONFIG: AppConfig = {
  appName: "Kitchen Display",
  appSubtitle: "Chef Station",
  rootHref: "/chef",
  user: { name: "Kitchen Chef", role: "Chef", initials: "KC" },
  
  nav: [
    {
      items: [
        { name: "Order Queue", href: "/chef", icon: ClipboardText },
      ],
    },
  ],
}

// ─── Delivery / Driver ───────────────────────────────────────────────────────
export const DELIVERY_NAV_CONFIG: AppConfig = {
  appName: "Driver App",
  appSubtitle: "Delivery Portal",
  rootHref: "/driver",
  user: { name: "Delivery Driver", role: "Driver", initials: "DD" },
  
  nav: [
    {
      items: [
        { name: "My Deliveries", href: "/driver", icon: Car },
      ],
    },
  ],
}

// ─── Vendor ──────────────────────────────────────────────────────────────────
export const VENDOR_NAV_CONFIG: AppConfig = {
  appName: "Vendor Portal",
  appSubtitle: "Tasks",
  rootHref: "/vendor",
  user: { name: "Vendor Partner", role: "Vendor", initials: "VP" },
  
  nav: [
    {
      items: [
        { name: "My Tasks", href: "/vendor", icon: ClipboardText },
      ],
    },
  ],
}
