// Force cache invalidation
'use client'

import React, { useState, useEffect, useCallback } from "react"
import { getISTDateKey, shiftISTDateKey, formatTime } from "@/lib/formatTime"
import Link from "next/link"
import { Moneys, Bag, Clock, Box, TruckFast, Timer, Reserve, CloseCircle, TrendUp, Location, TickCircle, DocumentDownload, Activity, Receipt21, Refresh2, Wallet, Call } from "iconsax-react"
import {
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
  CartesianGrid,
} from "recharts"

type MetricVariant = "default" | "blue" | "red" | "green" | "orange" | "amber"

const VARIANT_STYLES: Record<
  MetricVariant,
  { card: string; value: string; iconBg: string; iconText: string }
> = {
  default: {
    card: "border-[#E8D5C4] dark:border-zinc-800 bg-white dark:bg-zinc-900",
    value: "text-foreground",
    iconBg: "bg-[#FAF5EE] dark:bg-zinc-800",
    iconText: "text-[#8B5E3C] dark:text-amber-300",
  },
  blue: {
    card: "border-blue-200/80 dark:border-blue-900/60 bg-blue-50/40 dark:bg-blue-950/20",
    value: "text-blue-700 dark:text-blue-400",
    iconBg: "bg-blue-100 dark:bg-blue-900/50",
    iconText: "text-blue-600 dark:text-blue-300",
  },
  red: {
    card: "border-rose-200/80 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20",
    value: "text-rose-700 dark:text-rose-400",
    iconBg: "bg-rose-100 dark:bg-rose-900/50",
    iconText: "text-rose-600 dark:text-rose-300",
  },
  green: {
    card: "border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20",
    value: "text-emerald-700 dark:text-emerald-400",
    iconBg: "bg-emerald-100 dark:bg-emerald-900/50",
    iconText: "text-emerald-600 dark:text-emerald-300",
  },
  orange: {
    card: "border-orange-200/80 dark:border-orange-900/60 bg-orange-50/40 dark:bg-orange-950/20",
    value: "text-orange-700 dark:text-orange-400",
    iconBg: "bg-orange-100 dark:bg-orange-900/50",
    iconText: "text-orange-600 dark:text-orange-300",
  },
  amber: {
    card: "border-amber-200/80 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/20",
    value: "text-amber-700 dark:text-amber-400",
    iconBg: "bg-amber-100 dark:bg-amber-900/50",
    iconText: "text-amber-600 dark:text-amber-300",
  },
}

interface MetricCardProps {
  title: string
  subtitle?: string
  value: number | string
  icon: React.ComponentType<any>
  colorVariant?: MetricVariant
  href?: string
  loading?: boolean
}

const MetricCard = ({
  title,
  subtitle,
  value,
  icon: Icon,
  colorVariant = "default",
  href,
  loading = false,
}: MetricCardProps) => {
  const styles = VARIANT_STYLES[colorVariant]

  const content = (
    <div
      className={`p-4 sm:p-5 rounded-2xl border shadow-xs transition-all hover:shadow-md hover:-translate-y-0.5 flex items-center justify-between gap-3 h-full ${styles.card}`}
    >
      <div className="min-w-0">
        <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider truncate">
          {title}
        </p>
        <h3 className={`text-2xl sm:text-3xl font-black tracking-tight mt-1 ${styles.value}`}>
          {loading ? "—" : value}
        </h3>
        {subtitle && (
          <p className="text-[10px] text-muted-foreground mt-0.5 truncate">{subtitle}</p>
        )}
      </div>
      <div
        className={`w-10 h-10 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center shrink-0 ${styles.iconBg} ${styles.iconText}`}
      >
        <Icon size={20} variant="Bold" color="currentColor" />
      </div>
    </div>
  )

  return href ? <Link href={href}>{content}</Link> : content
}

export default function OwnerDashboard() {
  const [selectedBranch, setSelectedBranch] = useState<string>("All")
  const [isBalanceModalOpen, setIsBalanceModalOpen] = useState(false)
  const [isExportOpen, setIsExportOpen] = useState(false)
  const [exportFrom, setExportFrom] = useState("")
  const [exportTo, setExportTo] = useState(() => getISTDateKey())
  const [exportBranch, setExportBranch] = useState("All")
  const [isExporting, setIsExporting] = useState(false)
  const [apiData, setApiData] = useState<any>(null)
  const [loadingAnalytics, setLoadingAnalytics] = useState(true)
  const [dashboardDate, setDashboardDate] = useState<string>(() => getISTDateKey())
  const [collectingOrderId, setCollectingOrderId] = useState<string | null>(null)
  const [collectAmount, setCollectAmount] = useState<string>("")
  const [collectDiscount, setCollectDiscount] = useState<string>("")
  const [collectMethod, setCollectMethod] = useState<"CASH" | "UPI" | "PENDING" | "CARD">("CASH")
  const [isCollecting, setIsCollecting] = useState(false)
  const [paymentToast, setPaymentToast] = useState<string | null>(null)
  const [zoomedImage, setZoomedImage] = useState<string | null>(null)
  const branches = ["All", "Khanderao", "Uma", "Warasiya", "Ellora"]

  const fetchAnalytics = useCallback(async () => {
    try {
      setLoadingAnalytics(true)
      const params = new URLSearchParams()
      if (dashboardDate) params.set("date", dashboardDate)
      if (selectedBranch !== "All") {
        const bMap: Record<string, string> = {
          Khanderao: "khanderao",
          Uma: "uma",
          Warasiya: "varasiya",
          Ellora: "elora",
        }
        params.set("branchId", bMap[selectedBranch] || selectedBranch)
      }
      const query = params.toString()
      const url = `/api/v1/admin/analytics${query ? `?${query}` : ""}`
      const r = await fetch(url)
      const data = await r.json()
      if (data.success) {
        setApiData(data.data)
      }
    } catch {
      // non-blocking
    } finally {
      setLoadingAnalytics(false)
    }
  }, [selectedBranch, dashboardDate])

  useEffect(() => {
    fetchAnalytics()
  }, [fetchAnalytics])

  const handleExportPDF = async () => {
    setIsExporting(true)
    try {
      const bMap: any = { 'Khanderao': 'khanderao', 'Uma': 'uma', 'Warasiya': 'varasiya', 'Ellora': 'elora' }
      const params = new URLSearchParams({ upToDate: exportTo })
      if (exportFrom) params.set('fromDate', exportFrom)
      if (exportBranch !== 'All') params.set('branchId', bMap[exportBranch] || exportBranch)
      
      const res = await fetch(`/api/v1/admin/export-report?${params}`)
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'Failed to load data')
      const d = json.data

      const fmt = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
      const esc = (v: unknown) =>
        String(v ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;')
      const dateRange = exportFrom
        ? `${esc(exportFrom)} to ${esc(exportTo)}`
        : `Till ${esc(exportTo)}`

      const productRows = d.topProducts.map((p: any) => `
        <tr>
          <td>${esc(p.name)}</td>
          <td>${esc(p.category)}</td>
          <td style="text-align:center">${Number(p.qty || 0)}</td>
          <td style="text-align:right">${fmt(Number(p.revenue || 0))}</td>
        </tr>`).join('')

      const categoryRows = d.salesByCategory.map((c: any) => `
        <tr>
          <td>${esc(c.name)}</td>
          <td style="text-align:center">${Number(c.qty || 0)}</td>
          <td style="text-align:right">${fmt(Number(c.revenue || 0))}</td>
        </tr>`).join('')

      const branchRows = d.branchBreakdown.map((b: any) => `
        <tr>
          <td>${esc(b.branchName)}</td>
          <td style="text-align:center">${Number(b.totalOrders || 0)}</td>
          <td style="text-align:right">${fmt(Number(b.revenue || 0))}</td>
        </tr>`).join('')

      const balanceRows = d.pendingBalances.slice(0, 30).map((o: any) => `
        <tr>
          <td>${esc(o.orderNumber)}</td>
          <td>${esc(o.customerName)}</td>
          <td>${esc(o.customerPhone)}</td>
          <td>${esc(o.branchName)}</td>
          <td style="text-align:right">${fmt(Number(o.totalAmount || 0))}</td>
          <td style="text-align:right">${fmt(Number(o.paidAmount || 0))}</td>
          <td style="text-align:right; color:#c0392b; font-weight:bold">${fmt(Number(o.balanceDue || 0))}</td>
        </tr>`).join('')

      const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Gopal Cake Shop — Report ${dateRange}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: 'Georgia', serif; color: #1a0a00; background: #fff; padding: 32px; font-size: 13px; }
  .header { border-bottom: 3px solid #8B1A4A; padding-bottom: 20px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-end; }
  .header h1 { font-size: 32px; color: #8B1A4A; font-weight: 900; letter-spacing: -1px; }
  .header .meta { text-align: right; font-size: 11px; color: #666; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-bottom: 32px; }
  .kpi { border: 1px solid #e0c8b0; border-radius: 12px; padding: 16px; background: #fdf7f0; }
  .kpi label { font-size: 10px; text-transform: uppercase; letter-spacing: .12em; color: #9b7b56; font-weight: 700; display: block; margin-bottom: 4px; }
  .kpi .val { font-size: 24px; font-weight: 900; color: #1a0a00; }
  .kpi.highlight .val { color: #8B1A4A; }
  h2 { font-size: 16px; font-weight: 800; color: #8B1A4A; margin: 0 0 12px; text-transform: uppercase; letter-spacing: .06em; padding-bottom: 6px; border-bottom: 1px solid #e0c8b0; }
  .section { margin-bottom: 36px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  thead tr { background: #8B1A4A; color: #fff; }
  thead th { padding: 8px 10px; text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .08em; }
  tbody tr:nth-child(even) { background: #fdf7f0; }
  tbody td { padding: 7px 10px; border-bottom: 1px solid #eddfc8; }
  .footer { border-top: 2px solid #8B1A4A; padding-top: 16px; display: flex; justify-content: space-between; font-size: 11px; color: #999; margin-top: 32px; }
  @media print { body { padding: 16px; } }
</style>
</head>
<body>
<div class="header">
  <div>
    <h1>Gopal Cake Shop</h1>
    <div style="font-size:13px; color:#666; margin-top:4px">Business Report — ${dateRange}</div>
    <div style="font-size:11px; color:#aaa; margin-top:2px">Branch: ${exportBranch}</div>
  </div>
  <div class="meta">
    <div>Generated: ${new Date().toLocaleString('en-IN')}</div>
    <div>By: Gopal Cake Shop Admin Panel</div>
  </div>
</div>

<div class="kpi-grid">
  <div class="kpi highlight"><label>Total Revenue</label><div class="val">${fmt(d.summary.totalRevenue)}</div></div>
  <div class="kpi"><label>Total Orders</label><div class="val">${d.summary.totalOrders}</div></div>
  <div class="kpi"><label>Avg. Order Value</label><div class="val">${fmt(d.summary.avgOrderValue)}</div></div>
  <div class="kpi highlight"><label>Balance Due</label><div class="val">${fmt(d.summary.totalBalanceDue)}</div></div>
</div>

<div class="section">
  <h2>Branch-Wise Performance</h2>
  <table><thead><tr><th>Branch</th><th>Orders</th><th style="text-align:right">Revenue</th></tr></thead>
  <tbody>${branchRows || '<tr><td colspan="3" style="text-align:center; color:#999">No data</td></tr>'}</tbody></table>
</div>

<div class="section">
  <h2>Top 20 Products by Revenue</h2>
  <table><thead><tr><th>Product</th><th>Category</th><th style="text-align:center">Units Sold</th><th style="text-align:right">Revenue</th></tr></thead>
  <tbody>${productRows || '<tr><td colspan="4" style="text-align:center; color:#999">No data</td></tr>'}</tbody></table>
</div>

<div class="section">
  <h2>Sales by Category</h2>
  <table><thead><tr><th>Category</th><th style="text-align:center">Units Sold</th><th style="text-align:right">Revenue</th></tr></thead>
  <tbody>${categoryRows || '<tr><td colspan="3" style="text-align:center; color:#999">No data</td></tr>'}</tbody></table>
</div>

${ d.pendingBalances.length > 0 ? `
<div class="section">
  <h2>Pending Balances (Unpaid / Partial)</h2>
  <table><thead><tr><th>Order #</th><th>Customer</th><th>Phone</th><th>Branch</th><th style="text-align:right">Total</th><th style="text-align:right">Paid</th><th style="text-align:right">Due</th></tr></thead>
  <tbody>${balanceRows}</tbody></table>
</div>` : '' }

<div class="footer">
  <div>Gopal Cake Shop — Confidential Business Report</div>
  <div>Printed on ${new Date().toLocaleDateString('en-IN')}</div>
</div>
<script>window.onload = () => window.print()<\/script>
</body></html>`

      const win = window.open('', '_blank')
      if (win) {
        win.document.write(html)
        win.document.close()
      }
      setIsExportOpen(false)
    } catch (err: any) {
      alert('Export failed: ' + (err.message || 'Unknown error'))
    } finally {
      setIsExporting(false)
    }
  }

  const todayIso = getISTDateKey()
  const yesterdayIso = shiftISTDateKey(todayIso, -1)

  const handleAdminCollectPayment = async (orderId: string) => {
    const isPendingSelected = collectMethod === "PENDING"
    const amt = isPendingSelected ? 0 : (parseFloat(collectAmount || "0") || 0)
    const disc = parseFloat(collectDiscount || "0") || 0
    if (amt <= 0 && disc <= 0) {
      if (isPendingSelected) {
        setCollectingOrderId(null)
        setCollectDiscount("")
        setPaymentToast("Order kept as Pending Payment.")
        setTimeout(() => setPaymentToast(null), 2500)
        return
      }
      alert("Enter a payment amount or discount")
      return
    }
    setIsCollecting(true)
    try {
      const res = await fetch(`/api/v1/orders/${orderId}/payments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: amt, discount: disc, method: isPendingSelected ? "CASH" : collectMethod }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || data.message || "Failed to record payment")
      }
      setCollectingOrderId(null)
      setCollectAmount("")
      setCollectDiscount("")
      setCollectMethod("CASH")
      const toastText =
        amt > 0 && disc > 0
          ? `Applied ₹${Math.round(disc)} discount & collected ₹${Math.round(amt)} (${collectMethod})!`
          : disc > 0
          ? `Applied ₹${Math.round(disc)} discount!`
          : `Recorded ₹${Math.round(amt).toLocaleString("en-IN")} (${collectMethod}) payment!`
      setPaymentToast(toastText)
      setTimeout(() => setPaymentToast(null), 3500)
      await fetchAnalytics()
    } catch (err: any) {
      alert(err?.message || "Failed to record payment")
    } finally {
      setIsCollecting(false)
    }
  }

  const kpis = {
    todaysSales: apiData?.todaysSales ?? apiData?.totalSales ?? 0,
    totalOrders: apiData?.totalOrders ?? apiData?.ordersToday ?? 0,
    completedOrders: apiData?.completedOrders ?? ((apiData?.ordersByStatus?.COMPLETED || 0) + (apiData?.ordersByStatus?.DELIVERED || 0)),
    pendingOrders: apiData?.pendingOrders ?? 0,
    readyOrders: apiData?.readyOrders ?? (apiData?.ordersByStatus?.READY_FOR_PICKUP || 0),
    activeOrdersPreparing: apiData?.averageQueueLength ?? 0,
    pendingDelivery: apiData?.pendingDelivery ?? 0,
    activeDeliveries: apiData?.activeDeliveries ?? (apiData?.ordersByStatus?.ON_THE_WAY || 0),
    delayedOrders: apiData?.lateOrdersCount ?? 0,
    balanceDue: apiData?.balanceDue ?? 0,
    pendingBalancesCount: Array.isArray(apiData?.pendingBalances) ? apiData.pendingBalances.length : 0,
    revenueTrend: apiData?.revenueTrend || [],
    salesByProduct: Array.isArray(apiData?.salesByProduct) ? apiData.salesByProduct : [],
    averageOrderValue: apiData?.summary?.averageOrderValue ?? 0,
  }

  // Chart Data: Revenue Trend (Last 7 Days)
  const trendData = kpis.revenueTrend.map((pt: any) => ({
    dateLabel: new Date(pt.date).toLocaleDateString("en-IN", { weekday: "short", day: "numeric" }),
    revenue: pt.revenue,
  }))

  const formattedCustomDate = dashboardDate
    ? new Date(`${dashboardDate}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })
    : ""

  return (
    <div className="min-h-screen bg-[var(--background)]">
      <div className="space-y-5 p-3 sm:p-6 lg:p-8 pb-20 max-w-7xl mx-auto">

        {/* 1. Clean Top Header & Aligned Actions (No horizontal clipping) */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#E8D5C4]/70 dark:border-zinc-800 pb-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold uppercase tracking-wider">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              <span>Live Overview</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black font-display tracking-tight text-foreground leading-tight">
              Command Center
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground">
              Daily sales, active kitchen orders, deliveries &amp; pending balances across Gopal Cake Shop.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 print:hidden">
            <button
              type="button"
              onClick={fetchAnalytics}
              disabled={loadingAnalytics}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-card hover:bg-[#FAF5EE] text-foreground text-xs font-bold border border-[#E8D5C4] dark:border-zinc-700 transition-all active:scale-95"
              title="Refresh live numbers"
            >
              <Refresh2 size={15} color="currentColor" className={loadingAnalytics ? "animate-spin" : ""} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={() => setIsExportOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-card hover:bg-[#FAF5EE] text-foreground text-xs font-bold border border-[#E8D5C4] dark:border-zinc-700 transition-all active:scale-95"
            >
              <DocumentDownload size={16} variant="Bold" color="currentColor" />
              <span>Export Report</span>
            </button>

            <Link
              href="/admin/orders/create"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[var(--brand-deep-rose)] hover:bg-[#882450] text-white text-xs font-bold shadow-md shadow-[var(--brand-deep-rose)]/20 transition-all active:scale-95"
            >
              <Box size={16} variant="Bold" color="currentColor" />
              <span>+ Create Order</span>
            </Link>
          </div>
        </div>

        {/* 2. Symmetrical Filter Dock: All Branches Visible + Crisp Date Switcher */}
        <div className="p-3 sm:p-4 rounded-2xl bg-card border border-[#E8D5C4]/90 dark:border-zinc-800 shadow-xs space-y-3 print:hidden">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            {/* Branch Pills (Wrap cleanly on phones without clipping Warasiya/Ellora) */}
            <div className="flex flex-wrap items-center gap-1.5">
              {branches.map((branch) => {
                const active = selectedBranch === branch
                return (
                  <button
                    key={branch}
                    type="button"
                    onClick={() => setSelectedBranch(branch)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all border ${
                      active
                        ? "bg-[#3E2723] text-white border-[#3E2723] shadow-2xs"
                        : "bg-[#FAF5EE] dark:bg-zinc-900 text-foreground border-[#E8D5C4]/80 dark:border-zinc-800 hover:border-[#3E2723]/50"
                    }`}
                  >
                    {branch === "All" ? "All Branches" : branch}
                  </button>
                )
              })}
            </div>

            {/* Readable Segmented Date Filter (No blank empty date pill) */}
            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#FAF5EE] dark:bg-zinc-900 border border-[#E8D5C4]/80 dark:border-zinc-800 self-start lg:self-auto">
              <button
                type="button"
                onClick={() => setDashboardDate("")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  dashboardDate === ""
                    ? "bg-[var(--brand-deep-rose)] text-white shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                All Time
              </button>
              <button
                type="button"
                onClick={() => setDashboardDate(todayIso)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  dashboardDate === todayIso
                    ? "bg-[var(--brand-deep-rose)] text-white shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setDashboardDate(yesterdayIso)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  dashboardDate === yesterdayIso
                    ? "bg-[var(--brand-deep-rose)] text-white shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Yesterday
              </button>
              <label
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                  dashboardDate !== "" && dashboardDate !== todayIso
                    ? "bg-[var(--brand-deep-rose)] text-white shadow-2xs"
                    : "text-foreground hover:bg-white/70 dark:hover:bg-zinc-800"
                }`}
              >
                <span>📅 {formattedCustomDate || "Pick Date"}</span>
                <input
                  type="date"
                  value={dashboardDate}
                  onChange={(e) => setDashboardDate(e.target.value)}
                  className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                  title="Pick a date"
                />
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/40 text-xs text-muted-foreground">
            <span>
              Showing <strong className="text-foreground">{selectedBranch === "All" ? "All Branches" : `${selectedBranch} Branch`}</strong>
              {" · "}
              <strong className="text-foreground">
                {dashboardDate === "" ? "All Time" : dashboardDate === todayIso ? "Today" : formattedCustomDate}
              </strong>
            </span>
            {!loadingAnalytics && apiData && (
              <span className="font-bold text-foreground">
                {kpis.totalOrders} {kpis.totalOrders === 1 ? "Order" : "Orders"}
              </span>
            )}
          </div>
        </div>

        {/* Empty State Help if Filtered Date Has 0 Orders */}
        {!loadingAnalytics && apiData && apiData.totalOrders === 0 && (
          <div className="px-4 py-3 rounded-2xl bg-[#FAF5EE] dark:bg-zinc-900 border border-[#E8D5C4] dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs text-foreground">
            <span>
              ℹ️ No orders for <strong>{selectedBranch === "All" ? "All Branches" : `${selectedBranch} Branch`}</strong>{" "}
              {dashboardDate ? `on ${formattedCustomDate}` : "yet"}.
            </span>
            {dashboardDate && (
              <button
                type="button"
                onClick={() => setDashboardDate("")}
                className="px-3 py-1.5 rounded-xl bg-[var(--brand-deep-rose)] text-white font-bold text-xs shadow-2xs"
              >
                Show All Time Orders
              </button>
            )}
          </div>
        )}

        {/* 3. Two Hero Financial Cards (High-Contrast Buttons on Mobile & Desktop) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Total Sales / Revenue */}
          <div className="rounded-3xl p-5 sm:p-6 bg-gradient-to-br from-[#FFF9ED] via-[#FFFDF7] to-white dark:from-zinc-900 dark:via-zinc-900 dark:to-zinc-950 border border-[#E8D5C4] dark:border-zinc-800 shadow-sm flex items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Total Revenue
              </p>
              <h2 className="text-3xl sm:text-4xl font-display font-black tracking-tight text-foreground">
                {loadingAnalytics ? "—" : `₹${kpis.todaysSales.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`}
              </h2>
              <p className="text-xs text-muted-foreground">
                {kpis.totalOrders} orders
                {kpis.averageOrderValue > 0
                  ? ` · Avg ₹${Math.round(kpis.averageOrderValue).toLocaleString("en-IN")}`
                  : ""}
              </p>
            </div>
            <div className="flex flex-col items-end gap-2 shrink-0">
              <span className="w-11 h-11 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
                <Moneys size={22} variant="Bold" color="currentColor" />
              </span>
              <Link
                href="/admin/orders"
                className="px-3 py-1.5 rounded-xl bg-white dark:bg-zinc-800 border border-[#E8D5C4] dark:border-zinc-700 hover:border-[var(--brand-deep-rose)] text-xs font-bold text-foreground shadow-2xs"
              >
                View Orders →
              </Link>
            </div>
          </div>

          {/* Total Balance Due (Solid contrast pill button — never white-on-white!) */}
          <button
            type="button"
            onClick={() => setIsBalanceModalOpen(true)}
            className="text-left cursor-pointer bg-gradient-to-br from-[var(--brand-deep-rose)] to-rose-900 rounded-3xl p-5 sm:p-6 shadow-md text-white relative overflow-hidden group hover:shadow-lg transition-all flex items-center justify-between gap-4"
          >
            <div className="space-y-1 relative z-10">
              <p className="text-[11px] font-bold uppercase tracking-wider text-rose-100">
                Total Balance Due
              </p>
              <h2 className="text-3xl sm:text-4xl font-display font-black tracking-tight text-white">
                {loadingAnalytics ? "—" : `₹${kpis.balanceDue.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`}
              </h2>
              <p className="text-xs text-rose-100/90">
                {kpis.pendingBalancesCount === 0
                  ? "No unpaid balances"
                  : `${kpis.pendingBalancesCount} pending payment${kpis.pendingBalancesCount === 1 ? "" : "s"}`}
              </p>
            </div>

            <div className="relative z-10 flex flex-col items-end gap-2 shrink-0">
              <span className="w-11 h-11 rounded-2xl bg-rose-950/40 text-white flex items-center justify-center border border-rose-300/30">
                <Receipt21 size={22} variant="Bold" color="currentColor" />
              </span>
              <span className="px-3.5 py-1.5 rounded-xl bg-white text-[var(--brand-deep-rose)] font-black text-xs shadow-sm group-hover:bg-rose-50 transition-colors">
                View All Dues →
              </span>
            </div>
          </button>
        </div>

        {/* Payment Confirmation Toast */}
        {paymentToast && (
          <div className="fixed top-20 right-4 z-[100] bg-emerald-600 text-white px-5 py-3 rounded-2xl shadow-xl font-bold text-xs uppercase tracking-wider flex items-center gap-2">
            <TickCircle color="currentColor" className="w-5 h-5" variant="Bold" />
            {paymentToast}
          </div>
        )}

        {/* 3b. Direct Pending Payments Panel (Same as Sales Overview — inline Collect Cash/UPI/Card) */}
        <div
          id="admin-pending-payments"
          className={`rounded-3xl p-5 sm:p-6 border transition-all ${
            kpis.pendingBalancesCount > 0
              ? "bg-amber-50/70 dark:bg-amber-950/20 border-amber-300/80 dark:border-amber-800/60 shadow-xs"
              : "bg-card border-[#E8D5C4]/90 dark:border-zinc-800 shadow-2xs"
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-amber-200/70 dark:border-zinc-800 pb-4 mb-5">
            <div className="flex items-center gap-3">
              <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
                kpis.pendingBalancesCount > 0
                  ? "bg-amber-500/15 text-amber-700 border-amber-300"
                  : "bg-emerald-500/10 text-emerald-600 border-emerald-200"
              }`}>
                <Wallet color="currentColor" className="w-6 h-6" variant="Bold" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-display text-xl sm:text-2xl font-black text-foreground">
                    Pending Payments
                  </h3>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-[#3E2723] text-white">
                    {selectedBranch === "All" ? "All Branches" : selectedBranch} · {dashboardDate === "" ? "All Time" : dashboardDate === todayIso ? "Today" : dashboardDate === yesterdayIso ? "Yesterday" : formattedCustomDate}
                  </span>
                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                    kpis.pendingBalancesCount > 0
                      ? "bg-amber-200 text-amber-900"
                      : "bg-emerald-100 text-emerald-800"
                  }`}>
                    {kpis.pendingBalancesCount} {kpis.pendingBalancesCount === 1 ? "Order" : "Orders"} Due
                  </span>
                </div>
                <p className="text-xs text-muted-foreground font-medium mt-0.5">
                  Orders with remaining balance to collect for the selected branch &amp; date.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-between sm:justify-end gap-4">
              <div className="text-left sm:text-right">
                <p className="text-[10px] font-black uppercase tracking-widest text-amber-800/80">Total Due</p>
                <p className={`text-2xl sm:text-3xl font-display font-black ${
                  kpis.balanceDue > 0 ? "text-amber-700" : "text-emerald-600"
                }`}>
                  {loadingAnalytics ? "—" : `₹${Math.round(kpis.balanceDue).toLocaleString("en-IN")}`}
                </p>
              </div>
              <Link
                href="/sales/payments"
                className="px-4 py-2 bg-white hover:bg-amber-100/70 text-[#3E2723] border border-amber-300 rounded-xl text-xs font-bold transition-colors shrink-0"
              >
                Full Log →
              </Link>
            </div>
          </div>

          {loadingAnalytics ? (
            <div className="py-8 text-center text-xs font-bold uppercase tracking-widest text-muted-foreground animate-pulse">
              Loading pending payments...
            </div>
          ) : !apiData?.pendingBalances?.length ? (
            <div className="py-5 text-center flex flex-col items-center justify-center gap-1.5">
              <TickCircle color="currentColor" className="w-8 h-8 text-emerald-500" variant="Bold" />
              <p className="font-bold text-sm text-emerald-800">
                All orders for {dashboardDate === "" ? "All Time" : dashboardDate === todayIso ? "Today" : dashboardDate === yesterdayIso ? "Yesterday" : formattedCustomDate} are fully paid!
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {apiData.pendingBalances.slice(0, 12).map((item: any, idx: number) => {
                const isEditing = collectingOrderId === item.orderId
                return (
                  <div
                    key={item.orderId || idx}
                    className="bg-white dark:bg-zinc-900 rounded-2xl p-4 border border-amber-200/80 dark:border-zinc-800 shadow-xs flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-display font-black text-base text-[#3E2723] dark:text-foreground">
                            #{item.orderNumber}
                          </span>
                          {item.status && (
                            <span className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-amber-100 text-amber-900">
                              {String(item.status).replace(/_/g, " ")}
                            </span>
                          )}
                        </div>
                        {item.targetDate && (
                          <span className="text-[10px] font-bold text-muted-foreground shrink-0">
                            {formatTime(item.targetDate)}
                          </span>
                        )}
                      </div>

                      {Array.isArray(item.images) && item.images.length > 0 && (
                        <div className="flex gap-2 overflow-x-auto pb-2 mb-2">
                          {item.images.slice(0, 4).map((img: string, imgIdx: number) => (
                            <button
                              key={imgIdx}
                              type="button"
                              onClick={() => setZoomedImage(img)}
                              className="w-16 h-16 rounded-xl overflow-hidden border border-amber-200 shrink-0 hover:opacity-90 cursor-pointer"
                              title="Tap to view cake photo"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={img} alt="Cake" className="w-full h-full object-cover" />
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 text-xs mb-1">
                        <span className="font-bold text-foreground truncate">{item.customerName || "Customer"}</span>
                        {item.customerPhone && item.customerPhone !== "N/A" && (
                          <a
                            href={`tel:${item.customerPhone}`}
                            className="text-blue-600 hover:underline font-bold flex items-center gap-1 shrink-0"
                          >
                            <Call color="currentColor" className="w-3.5 h-3.5" />
                            {item.customerPhone}
                          </a>
                        )}
                      </div>
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-3">
                        {item.branchName}
                      </p>

                      <div className="grid grid-cols-3 gap-2 bg-[#FFF9F2] dark:bg-zinc-800/60 border border-amber-100 dark:border-zinc-700 rounded-xl p-2.5 text-center">
                        <div>
                          <p className="text-[9px] font-bold uppercase text-muted-foreground">Total</p>
                          <p className="text-xs font-black text-foreground">₹{Math.round(item.totalAmount || 0)}</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-bold uppercase text-muted-foreground">Paid</p>
                          <p className="text-xs font-black text-emerald-700">₹{Math.round(item.paidAmount || 0)}</p>
                        </div>
                        <div>
                          <p className="text-[9px] font-bold uppercase text-amber-800">Pending</p>
                          <p className="text-sm font-black text-rose-600">₹{Math.round(item.balanceDue || 0)}</p>
                        </div>
                      </div>
                      {Number(item.discount || 0) > 0 && (
                        <div className="mt-2 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-black">
                          🏷️ Discount Given: -₹{Math.round(Number(item.discount || 0))}
                        </div>
                      )}
                    </div>

                    {isEditing && item.orderId ? (
                      <div className="space-y-2 pt-2 border-t border-amber-100">
                        <div className="flex items-center gap-2">
                          <label className="text-[10px] font-black uppercase text-emerald-800 shrink-0">🏷️ Discount ₹</label>
                          <input
                            type="number"
                            min="0"
                            max={Math.round(item.balanceDue || 0)}
                            step="1"
                            value={collectDiscount}
                            onChange={(e) => {
                              const val = e.target.value
                              setCollectDiscount(val)
                              if (collectMethod !== "PENDING") {
                                const discNum = Math.max(0, Math.min(Number(item.balanceDue || 0), parseFloat(val) || 0))
                                setCollectAmount(String(Math.max(0, Math.round(Number(item.balanceDue || 0) - discNum))))
                              }
                            }}
                            placeholder="0"
                            className="flex-1 px-2.5 py-1.5 text-xs font-bold border border-emerald-300 rounded-lg bg-emerald-50/40 outline-none focus:ring-2 focus:ring-emerald-400"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          {collectMethod !== "PENDING" && (
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={collectAmount}
                              onChange={(e) => setCollectAmount(e.target.value)}
                              placeholder="Collect ₹"
                              className="flex-1 px-3 py-1.5 text-xs font-bold border border-amber-300 rounded-lg bg-white outline-none focus:ring-2 focus:ring-amber-400"
                            />
                          )}
                          <select
                            value={collectMethod}
                            onChange={(e) => {
                              const m = e.target.value as "CASH" | "UPI" | "PENDING" | "CARD"
                              setCollectMethod(m)
                              if (m === "PENDING") {
                                setCollectAmount("0")
                              } else {
                                const discNum = Math.max(0, Math.min(Number(item.balanceDue || 0), parseFloat(collectDiscount) || 0))
                                setCollectAmount(String(Math.max(0, Math.round(Number(item.balanceDue || 0) - discNum))))
                              }
                            }}
                            className={`${collectMethod === "PENDING" ? "flex-1" : ""} px-2.5 py-1.5 text-xs font-bold border border-amber-300 rounded-lg bg-white outline-none`}
                          >
                            <option value="CASH">Cash</option>
                            <option value="UPI">UPI</option>
                            <option value="PENDING">Pending</option>
                            <option value="CARD">Card</option>
                          </select>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={isCollecting}
                            onClick={() => handleAdminCollectPayment(item.orderId)}
                            className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-wider disabled:opacity-50 cursor-pointer"
                          >
                            {isCollecting
                              ? "Saving..."
                              : (parseFloat(collectAmount || "0") || 0) > 0
                              ? "Confirm Paid"
                              : "Apply Discount"}
                          </button>
                          <button
                            type="button"
                            disabled={isCollecting}
                            onClick={() => {
                              setCollectingOrderId(null)
                              setCollectDiscount("")
                            }}
                            className="px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : item.orderId ? (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setCollectingOrderId(item.orderId)
                            setCollectDiscount("")
                            setCollectAmount(String(Math.round(item.balanceDue || 0)))
                            setCollectMethod("CASH")
                          }}
                          className="flex-1 py-2.5 rounded-xl bg-[#3E2723] hover:bg-[#2c1c19] text-white text-xs font-black uppercase tracking-wider transition-colors cursor-pointer"
                        >
                          Collect ₹{Math.round(item.balanceDue || 0)}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCollectingOrderId(item.orderId)
                            setCollectDiscount("")
                            setCollectAmount("0")
                            setCollectMethod("PENDING")
                          }}
                          className="px-3 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-black uppercase tracking-wider transition-colors cursor-pointer shrink-0"
                          title="Edit / Add Discount"
                        >
                          🏷️ Discount
                        </button>
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          )}

          {apiData?.pendingBalances?.length > 12 && (
            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => setIsBalanceModalOpen(true)}
                className="px-5 py-2 rounded-xl bg-white border border-amber-300 text-amber-900 font-bold text-xs hover:bg-amber-100 cursor-pointer"
              >
                Show All {apiData.pendingBalances.length} Pending Payments →
              </button>
            </div>
          )}
        </div>

        {/* 4. Live Order Pipeline KPIs (8 Live DB Cards — Zero Hardcoded Stubs, Zero Blank Icons) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <MetricCard
            title="Total Orders"
            subtitle="Booked in range"
            value={kpis.totalOrders}
            icon={Bag}
            colorVariant="default"
            href="/admin/orders"
            loading={loadingAnalytics}
          />
          <MetricCard
            title="In Kitchen"
            subtitle="Waiting / baking"
            value={kpis.pendingOrders}
            icon={Clock}
            colorVariant="red"
            href="/admin/orders"
            loading={loadingAnalytics}
          />
          <MetricCard
            title="Ready Counter"
            subtitle="Ready for pickup"
            value={kpis.readyOrders}
            icon={Reserve}
            colorVariant="green"
            href="/admin/orders"
            loading={loadingAnalytics}
          />
          <MetricCard
            title="Completed"
            subtitle="Delivered / billed"
            value={kpis.completedOrders}
            icon={TickCircle}
            colorVariant="blue"
            href="/admin/orders"
            loading={loadingAnalytics}
          />
          <MetricCard
            title="Pending Dispatch"
            subtitle="Need driver"
            value={kpis.pendingDelivery}
            icon={TruckFast}
            colorVariant="orange"
            href="/admin/drivers"
            loading={loadingAnalytics}
          />
          <MetricCard
            title="Out for Delivery"
            subtitle="On the road"
            value={kpis.activeDeliveries}
            icon={Location}
            colorVariant="amber"
            href="/admin/drivers"
            loading={loadingAnalytics}
          />
          <MetricCard
            title="Kitchen Queue"
            subtitle="Accepted / decorating"
            value={kpis.activeOrdersPreparing}
            icon={Activity}
            colorVariant="blue"
            loading={loadingAnalytics}
          />
          <MetricCard
            title="Delayed Orders"
            subtitle="Past target time"
            value={kpis.delayedOrders}
            icon={Timer}
            colorVariant="red"
            loading={loadingAnalytics}
          />
        </div>

        {/* 5. Quick Portal Actions Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 print:hidden">
          <Link
            href="/admin/inventory"
            className="p-3.5 rounded-2xl bg-card border border-[#E8D5C4]/90 dark:border-zinc-800 hover:border-[var(--brand-deep-rose)] shadow-2xs flex items-center gap-2.5 text-xs font-bold text-foreground transition-all"
          >
            <span className="text-lg">📦</span>
            <span>Stock &amp; Inventory</span>
          </Link>
          <Link
            href="/admin/accounts"
            className="p-3.5 rounded-2xl bg-card border border-[#E8D5C4]/90 dark:border-zinc-800 hover:border-[var(--brand-deep-rose)] shadow-2xs flex items-center gap-2.5 text-xs font-bold text-foreground transition-all"
          >
            <span className="text-lg">🧾</span>
            <span>Suppliers &amp; Bills</span>
          </Link>
          <Link
            href="/admin/transfers"
            className="p-3.5 rounded-2xl bg-card border border-[#E8D5C4]/90 dark:border-zinc-800 hover:border-[var(--brand-deep-rose)] shadow-2xs flex items-center gap-2.5 text-xs font-bold text-foreground transition-all"
          >
            <span className="text-lg">🔄</span>
            <span>Order Transfers</span>
          </Link>
          <Link
            href="/admin/analytics"
            className="p-3.5 rounded-2xl bg-card border border-[#E8D5C4]/90 dark:border-zinc-800 hover:border-[var(--brand-deep-rose)] shadow-2xs flex items-center gap-2.5 text-xs font-bold text-foreground transition-all"
          >
            <span className="text-lg">📈</span>
            <span>Detailed Analytics</span>
          </Link>
        </div>

        {/* 6. 7-Day Revenue Chart + Top Selling Items */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 bg-card border border-[#E8D5C4]/90 dark:border-zinc-800 rounded-3xl p-5 sm:p-6 shadow-xs flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-5">
              <div>
                <h3 className="font-display text-xl sm:text-2xl font-bold text-foreground">
                  7-Day Revenue Trend
                </h3>
                <p className="text-xs text-muted-foreground">
                  Daily booked order value ({selectedBranch === "All" ? "All Branches" : selectedBranch})
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-[#FAF5EE] dark:bg-zinc-800 text-[11px] font-bold text-foreground border border-[#E8D5C4]/80 dark:border-zinc-700 inline-flex items-center gap-1">
                <TrendUp size={13} color="currentColor" />
                <span>7 Days</span>
              </span>
            </div>
            <div className="h-[260px] sm:h-[300px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trendData} margin={{ top: 10, right: 10, left: -16, bottom: 0 }}>
                  <defs>
                    <linearGradient id="colorRev" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#A03060" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#A03060" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(74,59,53,0.1)" />
                  <XAxis
                    dataKey="dateLabel"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 10, fill: "rgba(74,59,53,0.65)", fontWeight: "bold" }}
                    dy={8}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 10, fill: "rgba(74,59,53,0.65)", fontWeight: "bold" }}
                    tickFormatter={(val) => (val >= 1000 ? `₹${Math.round(val / 1000)}k` : `₹${val}`)}
                  />
                  <Tooltip
                    formatter={(val: any) => [`₹${Number(val).toLocaleString("en-IN")}`, "Revenue"]}
                    contentStyle={{
                      backgroundColor: "rgba(255,255,255,0.96)",
                      borderRadius: "14px",
                      border: "1px solid #E8D5C4",
                      boxShadow: "0 8px 24px rgba(74,59,53,0.12)",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="#A03060"
                    strokeWidth={3}
                    fillOpacity={1}
                    fill="url(#colorRev)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Top Products Panel */}
          <div className="bg-card border border-[#E8D5C4]/90 dark:border-zinc-800 rounded-3xl p-5 sm:p-6 shadow-xs flex flex-col justify-between gap-4">
            <div>
              <h3 className="font-display text-xl font-bold text-foreground">Top Selling Items</h3>
              <p className="text-xs text-muted-foreground mt-0.5">Best performers in selected range</p>
            </div>

            {kpis.salesByProduct.length === 0 ? (
              <div className="py-10 text-center text-xs text-muted-foreground">
                No item sales recorded in this range.
              </div>
            ) : (
              <div className="space-y-2.5 flex-1">
                {kpis.salesByProduct.slice(0, 6).map((item: any, idx: number) => (
                  <div
                    key={item.productName || idx}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-[#FAF5EE]/70 dark:bg-zinc-900 border border-[#E8D5C4]/60 dark:border-zinc-800 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-foreground truncate">
                        {idx + 1}. {item.productName}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {item.count} {item.count === 1 ? "unit" : "units"} sold
                      </div>
                    </div>
                    <span className="font-black text-foreground shrink-0">
                      ₹{Number(item.revenue || 0).toLocaleString("en-IN")}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

      </div>

      {/* Export PDF Modal */}
      {isExportOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-white rounded-[2rem] w-full max-w-lg shadow-2xl overflow-hidden border border-border">
            <div className="p-6 border-b border-border bg-rose-50 flex items-center justify-between">
              <div>
                <span className="text-[9px] font-bold text-rose-600 uppercase tracking-widest block mb-1">📊 Report Export</span>
                <h3 className="font-display text-2xl font-bold">Export Business Report</h3>
              </div>
              <button onClick={() => setIsExportOpen(false)} className="p-2 hover:bg-rose-100 rounded-full transition-colors text-rose-500">
                <CloseCircle className="w-6 h-6" color="currentColor" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <p className="text-sm text-muted-foreground font-ui">Generate a full PDF report of all orders, revenue, top products, category breakdown, and pending balances for the selected date range.</p>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-foreground/50 uppercase tracking-widest">From Date (optional)</label>
                  <input type="date" value={exportFrom} onChange={e => setExportFrom(e.target.value)} className="w-full bg-muted/20 border border-border rounded-xl px-3 py-2.5 text-sm font-ui focus:outline-none focus:border-rose-400 transition-colors" />
                  <p className="text-[9px] text-muted-foreground">Leave blank for all-time</p>
                </div>
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-foreground/50 uppercase tracking-widest">Up To Date *</label>
                  <input type="date" value={exportTo} onChange={e => setExportTo(e.target.value)} max={new Date().toISOString().split('T')[0]} className="w-full bg-muted/20 border border-border rounded-xl px-3 py-2.5 text-sm font-ui focus:outline-none focus:border-rose-400 transition-colors" />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-black text-foreground/50 uppercase tracking-widest">Branch Filter</label>
                <div className="flex flex-wrap gap-2">
                  {['All', 'Khanderao', 'Uma', 'Warasiya', 'Ellora'].map(b => (
                    <button key={b} onClick={() => setExportBranch(b)} className={`px-4 py-2 rounded-full text-[10px] font-black uppercase tracking-widest border transition-all ${ exportBranch === b ? 'bg-[var(--brand-deep-rose)] text-white border-[var(--brand-deep-rose)]' : 'bg-white border-border text-muted-foreground hover:border-[var(--brand-deep-rose)]/50' }`}>{b}</button>
                  ))}
                </div>
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800 font-ui">
                📄 The PDF will include: Revenue Summary, Branch Performance, Top 20 Products, Category Sales, and Pending Balances.
              </div>
            </div>

            <div className="p-6 border-t border-border flex flex-col sm:flex-row gap-2.5">
              <button onClick={() => setIsExportOpen(false)} className="py-3 px-4 rounded-xl border border-border text-sm font-bold hover:bg-muted transition-colors">Cancel</button>
              <button
                onClick={handleExportPDF}
                disabled={isExporting || !exportTo}
                className="flex-1 py-3 px-4 rounded-xl bg-[var(--brand-deep-rose)] hover:bg-rose-800 text-white text-xs sm:text-sm font-black uppercase tracking-wider shadow-lg transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {isExporting ? (
                  <><span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin inline-block"></span> Generating...</>
                ) : (
                  <><DocumentDownload className="w-4 h-4" color="currentColor" /> Download PDF</>
                )}
              </button>
              
              <button
                onClick={async () => {
                  try {
                    setIsExporting(true)
                    const bMap: any = { 'Khanderao': 'khanderao', 'Uma': 'uma', 'Warasiya': 'varasiya', 'Ellora': 'elora' }
                    const params = new URLSearchParams({ upToDate: exportTo })
                    if (exportFrom) params.set('fromDate', exportFrom)
                    if (exportBranch !== 'All') params.set('branchId', bMap[exportBranch] || exportBranch)
                    params.set('format', 'csv')
                    
                    window.open(`/api/v1/admin/export-report?${params}`, '_blank')
                    setIsExportOpen(false)
                  } catch (err) {
                    alert('Failed to generate CSV')
                  } finally {
                    setIsExporting(false)
                  }
                }}
                disabled={isExporting || !exportTo}
                className="flex-1 py-3 rounded-xl border border-[var(--brand-deep-rose)] text-[var(--brand-deep-rose)] text-sm font-black uppercase tracking-widest hover:bg-rose-50 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              >
                Download CSV
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Balance Due Modal */}
      {isBalanceModalOpen && (
        <div 
          onClick={() => setIsBalanceModalOpen(false)}
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[2rem] w-full max-w-2xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden border border-border"
          >
            <div className="p-6 border-b border-border flex justify-between items-center bg-rose-50/50">
              <div>
                <h3 className="font-display text-2xl font-black text-[#3E2723]">Outstanding Balances</h3>
                <p className="text-xs font-ui uppercase tracking-wider text-rose-600 font-bold mt-1">
                  Total Dues: ₹{kpis.balanceDue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                </p>
              </div>
              <button 
                onClick={() => setIsBalanceModalOpen(false)} 
                className="px-4 py-2 bg-white border border-gray-200 hover:bg-gray-100 text-gray-800 font-bold rounded-xl shadow-sm text-xs font-ui uppercase tracking-wider flex items-center gap-1.5 transition-all active:scale-95"
              >
                <CloseCircle className="w-4 h-4 text-rose-600" color="currentColor" />
                <span>Close</span>
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1 space-y-4">
              {apiData?.pendingBalances?.length ? apiData.pendingBalances.map((item: any, idx: number) => {
                const isEditing = collectingOrderId === item.orderId
                return (
                  <div key={item.orderId || idx} className="p-4 border border-border rounded-2xl hover:bg-gray-50 transition-colors space-y-3">
                    <div className="flex justify-between items-center gap-3">
                      <div>
                        <span className="font-bold font-ui text-[10px] uppercase tracking-wider text-[var(--brand-deep-rose)]">{item.orderNumber}</span>
                        <h4 className="font-bold text-sm mt-0.5">{item.customerName || 'Unknown Customer'}</h4>
                        <p className="text-xs text-muted-foreground">{item.customerPhone || 'N/A'} • {item.branchName}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-display font-bold text-lg text-rose-600">₹{item.balanceDue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                        <div className="flex items-center justify-end gap-2 mt-1">
                          {item.orderId && !isEditing && (
                            <button
                              type="button"
                              onClick={() => {
                                setCollectingOrderId(item.orderId)
                                setCollectAmount(String(Math.round(item.balanceDue || 0)))
                                setCollectMethod("CASH")
                              }}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-black uppercase tracking-wider cursor-pointer"
                            >
                              Collect
                            </button>
                          )}
                          <a href="/admin/orders" className="text-[10px] font-bold uppercase tracking-wider text-[#C5A059] hover:underline">View &rarr;</a>
                        </div>
                      </div>
                    </div>
                    {isEditing && item.orderId && (
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/60">
                        <input
                          type="number"
                          min="1"
                          value={collectAmount}
                          onChange={(e) => setCollectAmount(e.target.value)}
                          className="w-28 px-2.5 py-1.5 text-xs font-bold border border-border rounded-lg bg-white"
                          placeholder="Amount"
                        />
                        <select
                          value={collectMethod}
                          onChange={(e) => setCollectMethod(e.target.value as "CASH" | "UPI" | "CARD")}
                          className="px-2.5 py-1.5 text-xs font-bold border border-border rounded-lg bg-white"
                        >
                          <option value="CASH">Cash</option>
                          <option value="UPI">UPI</option>
                          <option value="CARD">Card</option>
                        </select>
                        <button
                          type="button"
                          disabled={isCollecting}
                          onClick={() => handleAdminCollectPayment(item.orderId)}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black uppercase tracking-wider disabled:opacity-50 cursor-pointer"
                        >
                          {isCollecting ? "Saving..." : "Confirm Paid"}
                        </button>
                        <button
                          type="button"
                          disabled={isCollecting}
                          onClick={() => setCollectingOrderId(null)}
                          className="px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                )
              }) : (
                <div className="text-center py-12 text-muted-foreground font-ui">
                  <TickCircle className="w-10 h-10 mx-auto mb-2 text-emerald-500" color="currentColor" />
                  <p className="font-bold text-sm">No outstanding balances found.</p>
                </div>
              )}
            </div>
            <div className="p-4 border-t border-border bg-gray-50 flex justify-end">
              <button
                onClick={() => setIsBalanceModalOpen(false)}
                className="px-6 py-2.5 bg-[#3E2723] text-white rounded-xl font-bold text-xs uppercase tracking-wider hover:bg-[#3E2723]/90 transition-transform active:scale-95"
              >
                &larr; Back to Dashboard
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Fullscreen Cake Image Preview */}
      {zoomedImage && (
        <div
          onClick={() => setZoomedImage(null)}
          className="fixed inset-0 z-[120] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoomedImage} alt="Cake Preview" className="max-w-full max-h-[90vh] object-contain rounded-2xl shadow-2xl" />
        </div>
      )}
    </div>
  )
}
