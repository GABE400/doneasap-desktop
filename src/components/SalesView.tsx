import { useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Calendar,
  Clock,
  CreditCard,
  Download,
  FileSpreadsheet,
  Package,
  Printer,
  Receipt,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { useAuth } from "../lib/auth-context";
import {
  listLocalProducts,
  listLocalReceipts,
  type LocalProduct,
  type LocalReceipt,
} from "../lib/db";
import { openSavedFile, revealSavedFile, saveFileToComputer } from "../lib/download";
import { PaginationBar, usePagination } from "./PaginationBar";

type PeriodKey = "today" | "yesterday" | "week" | "month" | "last_month" | "custom_month" | "all";

const QUICK_PERIOD_KEYS: Array<Exclude<PeriodKey, "custom_month">> = [
  "today",
  "yesterday",
  "week",
  "month",
  "last_month",
  "all",
];

function toMonthKey(isoDate: string): string | null {
  const dt = new Date(isoDate);
  if (Number.isNaN(dt.getTime())) return null;
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonthKey(key: string, long = false): string {
  const [yStr, mStr] = key.split("-");
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 0 || m > 11) return key;
  return new Date(y, m, 1).toLocaleDateString(undefined, {
    month: long ? "long" : "short",
    year: "numeric",
  });
}

function getLastMonthKey(): string {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
}

function getPeriodLabel(period: PeriodKey, selectedMonthKey: string): string {
  if (period === "today") return "Today";
  if (period === "yesterday") return "Yesterday";
  if (period === "week") return "Last 7 Days";
  if (period === "month") return "This Month";
  if (period === "last_month") return formatMonthKey(getLastMonthKey());
  if (period === "custom_month") return formatMonthKey(selectedMonthKey, true);
  return "All Time";
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

function isInPeriod(isoDate: string, period: PeriodKey, selectedMonthKey: string): boolean {
  if (period === "all") return true;
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return false;

  const now = new Date();
  const todayStart = startOfDay(now);

  if (period === "today") {
    return date >= todayStart;
  }
  if (period === "yesterday") {
    const yestStart = new Date(todayStart);
    yestStart.setDate(yestStart.getDate() - 1);
    return date >= yestStart && date < todayStart;
  }
  if (period === "week") {
    const weekStart = new Date(todayStart);
    weekStart.setDate(weekStart.getDate() - 6);
    return date >= weekStart;
  }
  if (period === "month") {
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return date >= monthStart;
  }
  if (period === "last_month") {
    const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    const thisStart = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    return date >= prevStart && date < thisStart;
  }
  if (period === "custom_month") {
    return toMonthKey(isoDate) === selectedMonthKey;
  }
  return true;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function csvEscape(value: string | number): string {
  const s = String(value ?? "");
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function normalizeMethod(rail?: string | null): string {
  const raw = (rail || "").trim();
  if (!raw) return "Cash";
  const lower = raw.toLowerCase();
  if (lower.includes("cash")) return "Cash";
  if (lower.includes("card") || lower.includes("pos_card") || lower.includes("visa") || lower.includes("master")) {
    return "Card";
  }
  if (lower.includes("mobile") || lower.includes("momo") || lower.includes("mpesa") || lower.includes("airtel") || lower.includes("mtn")) {
    return "Mobile Money";
  }
  if (lower.includes("bank") || lower.includes("transfer") || lower.includes("eft")) {
    return "Bank Transfer";
  }
  return raw;
}

export function SalesView() {
  const { user, baseCurrency, pendingCount, syncVersion } = useAuth();
  const [receipts, setReceipts] = useState<LocalReceipt[]>([]);
  const [products, setProducts] = useState<LocalProduct[]>([]);
  const [period, setPeriod] = useState<PeriodKey>("today");
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>(() => getLastMonthKey());
  const [notice, setNotice] = useState<{ text: string; savedPath?: string; isError?: boolean } | null>(
    null
  );

  useEffect(() => {
    listLocalReceipts(2000)
      .then((rows) => setReceipts(rows))
      .catch(() => {});
    listLocalProducts()
      .then((rows) => setProducts(rows))
      .catch(() => {});
  }, [syncVersion]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    const now = new Date();
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    for (const r of receipts) {
      const mk = toMonthKey(r.created_at);
      if (mk) set.add(mk);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [receipts]);

  const activePeriodLabel = useMemo(
    () => getPeriodLabel(period, selectedMonthKey),
    [period, selectedMonthKey]
  );

  const activeFileTag = useMemo(() => {
    if (period === "last_month") return getLastMonthKey();
    if (period === "custom_month") return selectedMonthKey;
    return `${period}-${new Date().toISOString().slice(0, 10)}`;
  }, [period, selectedMonthKey]);

  const filtered = useMemo(
    () => receipts.filter((r) => isInPeriod(r.created_at, period, selectedMonthKey)),
    [receipts, period, selectedMonthKey]
  );

  const primaryCurrency = baseCurrency || "USD";

  const productCostLookup = useMemo(() => {
    const byId = new Map<string, number>();
    const byName = new Map<string, number>();
    for (const p of products) {
      const c = Number(p.cost_price || 0);
      if (c > 0) {
        byId.set(p.id, c);
        byName.set(p.name.trim().toLowerCase(), c);
      }
    }
    return { byId, byName };
  }, [products]);

  const resolveItemCost = (it: Record<string, unknown>): number => {
    const snap = Number(it.costPrice ?? it.cost_price ?? 0);
    if (Number.isFinite(snap) && snap > 0) return snap;
    const pid = String(it.productId ?? it.product_id ?? "").trim();
    if (pid && productCostLookup.byId.has(pid)) {
      return productCostLookup.byId.get(pid) || 0;
    }
    const nm = String(it.description || "").trim().toLowerCase();
    if (nm && productCostLookup.byName.has(nm)) {
      return productCostLookup.byName.get(nm) || 0;
    }
    return 0;
  };

  const stats = useMemo(() => {
    let totalRevenue = 0;
    let totalCost = 0;
    const byCurrency = new Map<string, number>();
    const byMethod = new Map<string, { method: string; count: number; total: number }>();
    const byItem = new Map<string, { name: string; qty: number; revenue: number; cost: number; profit: number }>();
    const byBucket = new Map<string, { label: string; total: number; count: number; sortKey: number }>();

    for (const r of filtered) {
      const amt = Number(r.amount || 0);
      const curr = r.currency || primaryCurrency;
      totalRevenue += amt;
      byCurrency.set(curr, (byCurrency.get(curr) || 0) + amt);

      const method = normalizeMethod(r.rail);
      const mEntry = byMethod.get(method) || { method, count: 0, total: 0 };
      mEntry.count += 1;
      mEntry.total += amt;
      byMethod.set(method, mEntry);

      // Parse itemized line items
      if (r.items_json) {
        try {
          const parsed = JSON.parse(r.items_json);
          if (Array.isArray(parsed)) {
            for (const it of parsed) {
              const name = String(it.description || "Counter Item").trim();
              const qty = Number(it.quantity || 1);
              const unit = Number(it.unitPrice ?? it.rate ?? 0);
              const unitCost = resolveItemCost(it as Record<string, unknown>);
              const lineRev = qty * unit;
              const lineCost = qty * unitCost;
              totalCost += lineCost;
              const prev = byItem.get(name) || { name, qty: 0, revenue: 0, cost: 0, profit: 0 };
              prev.qty += qty;
              prev.revenue += lineRev;
              prev.cost += lineCost;
              prev.profit = prev.revenue - prev.cost;
              byItem.set(name, prev);
            }
          }
        } catch {
          // ignore malformed items_json
        }
      }

      // Activity bucket (hourly for today/yesterday, daily for week/month/all)
      const dt = new Date(r.created_at);
      if (!Number.isNaN(dt.getTime())) {
        if (period === "today" || period === "yesterday") {
          const hr = dt.getHours();
          const key = `${hr}`;
          const label = `${String(hr).padStart(2, "0")}:00`;
          const b = byBucket.get(key) || { label, total: 0, count: 0, sortKey: hr };
          b.total += amt;
          b.count += 1;
          byBucket.set(key, b);
        } else {
          const dayKey = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(
            dt.getDate()
          ).padStart(2, "0")}`;
          const label = dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
          const b = byBucket.get(dayKey) || {
            label,
            total: 0,
            count: 0,
            sortKey: startOfDay(dt).getTime(),
          };
          b.total += amt;
          b.count += 1;
          byBucket.set(dayKey, b);
        }
      }
    }

    const txCount = filtered.length;
    const avgSale = txCount > 0 ? totalRevenue / txCount : 0;
    const grossProfit = totalRevenue - totalCost;
    const profitMarginPct =
      totalRevenue > 0 && totalCost > 0
        ? Math.round((grossProfit / totalRevenue) * 1000) / 10
        : 0;

    const methods = Array.from(byMethod.values()).sort((a, b) => b.total - a.total);
    const allItems = Array.from(byItem.values()).sort((a, b) => b.revenue - a.revenue);
    const topItems = allItems.slice(0, 10);
    const activity = Array.from(byBucket.values())
      .sort((a, b) => a.sortKey - b.sortKey)
      .slice(-14);
    const maxActivity = activity.reduce((max, b) => Math.max(max, b.total), 0);

    return {
      totalRevenue,
      totalCost,
      grossProfit,
      profitMarginPct,
      txCount,
      avgSale,
      currencies: Array.from(byCurrency.entries()),
      methods,
      allItems,
      topItems,
      activity,
      maxActivity,
    };
  }, [filtered, period, primaryCurrency, productCostLookup]);

  const itemsPagination = usePagination(stats.allItems, {
    initialPageSize: 10,
    pageSizeOptions: [10, 25, 50],
    resetKey: `${period}:${selectedMonthKey}`,
  });

  // Month-by-Month Rollup across all local POS receipts (so cashier/owner can inspect December or any month in 1 click)
  const monthlyHistory = useMemo(() => {
    const byMonth = new Map<
      string,
      { key: string; label: string; revenue: number; cost: number; profit: number; txCount: number }
    >();

    for (const mk of availableMonths.slice(0, 12)) {
      byMonth.set(mk, {
        key: mk,
        label: formatMonthKey(mk, true),
        revenue: 0,
        cost: 0,
        profit: 0,
        txCount: 0,
      });
    }

    for (const r of receipts) {
      const mk = toMonthKey(r.created_at);
      if (!mk) continue;
      const entry = byMonth.get(mk) || {
        key: mk,
        label: formatMonthKey(mk, true),
        revenue: 0,
        cost: 0,
        profit: 0,
        txCount: 0,
      };
      const rev = Number(r.amount || 0);
      let receiptCost = 0;
      if (r.items_json) {
        try {
          const parsed = JSON.parse(r.items_json);
          if (Array.isArray(parsed)) {
            for (const it of parsed) {
              const qty = Number(it.quantity || 1);
              receiptCost += qty * resolveItemCost(it as Record<string, unknown>);
            }
          }
        } catch {
          // ignore
        }
      }
      entry.revenue += rev;
      entry.cost += receiptCost;
      entry.profit = entry.revenue - entry.cost;
      entry.txCount += 1;
      byMonth.set(mk, entry);
    }

    return Array.from(byMonth.values()).sort((a, b) => b.key.localeCompare(a.key));
  }, [receipts, availableMonths, productCostLookup]);

  const orgName = user?.organizationName || "DoneAsap POS";

  const flashNotice = (text: string, savedPath?: string, isError = false) => {
    setNotice({ text, savedPath, isError });
    setTimeout(() => setNotice(null), 8000);
  };

  const buildZReportHtml = () => {
    const generatedAt = new Date().toLocaleString();
    const methodRows = stats.methods
      .map(
        (m) => `
        <tr>
          <td>${escapeHtml(m.method)} (${m.count})</td>
          <td style="text-align:right;font-weight:700">${escapeHtml(primaryCurrency)} ${m.total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
        </tr>`
      )
      .join("");

    const itemRows = stats.topItems
      .map(
        (it) => `
        <tr>
          <td>${escapeHtml(it.name)} × ${it.qty}</td>
          <td style="text-align:right">${escapeHtml(primaryCurrency)} ${it.revenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
        </tr>`
      )
      .join("");

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Z-Report — ${escapeHtml(activePeriodLabel)}</title>
  <style>
    body { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #f8fafc; color: #0f172a; margin: 0; padding: 24px; }
    .sheet { max-width: 380px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; }
    h1 { font-size: 16px; margin: 0 0 4px; text-align: center; text-transform: uppercase; }
    .sub { font-size: 11px; color: #475569; text-align: center; margin-bottom: 12px; }
    .divider { border-top: 1px dashed #94a3b8; margin: 12px 0; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    td { padding: 4px 0; vertical-align: top; }
    .section { font-size: 11px; font-weight: 700; text-transform: uppercase; color: #334155; margin: 8px 0 4px; }
    .total { font-size: 16px; font-weight: 800; }
    @media print { body { background: #fff; padding: 0; } .sheet { border: none; border-radius: 0; max-width: 80mm; padding: 4mm; } }
  </style>
</head>
<body>
  <div class="sheet">
    <h1>${escapeHtml(orgName)}</h1>
    <div class="sub">POS Sales Summary (Z-Report)<br/>Period: ${escapeHtml(activePeriodLabel)}<br/>Generated: ${escapeHtml(generatedAt)}</div>
    <div class="divider"></div>
    <table>
      <tr><td>Total Sales</td><td style="text-align:right" class="total">${escapeHtml(primaryCurrency)} ${stats.totalRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>
      ${
        stats.totalCost > 0
          ? `<tr><td>Order Cost (COGS)</td><td style="text-align:right">${escapeHtml(primaryCurrency)} ${stats.totalCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>
             <tr><td>Gross Profit (${stats.profitMarginPct}%)</td><td style="text-align:right;font-weight:700">${escapeHtml(primaryCurrency)} ${stats.grossProfit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`
          : ""
      }
      <tr><td>Transactions</td><td style="text-align:right;font-weight:700">${stats.txCount}</td></tr>
      <tr><td>Average Ticket</td><td style="text-align:right">${escapeHtml(primaryCurrency)} ${stats.avgSale.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>
      <tr><td>Pending Syncs</td><td style="text-align:right">${pendingCount}</td></tr>
    </table>
    <div class="divider"></div>
    <div class="section">Till Breakdown by Payment Method</div>
    <table>${methodRows || "<tr><td colspan='2'>No sales recorded</td></tr>"}</table>
    ${
      itemRows
        ? `<div class="divider"></div><div class="section">Top-Selling Items</div><table>${itemRows}</table>`
        : ""
    }
    <div class="divider"></div>
    <div class="sub">Cashier: ${escapeHtml(user?.name || user?.email || "Staff")} · DoneAsap POS</div>
  </div>
</body>
</html>`;
  };

  const handleDownloadZReport = async () => {
    const html = buildZReportHtml();
    const filename = `DoneAsap-ZReport-${activeFileTag}.html`;
    const res = await saveFileToComputer(filename, html, "text/html;charset=utf-8");
    if (!res.ok) {
      flashNotice(res.error || "Could not save Z-Report.", undefined, true);
      return;
    }
    flashNotice(
      res.savedPath
        ? `Saved Z-Report (${activePeriodLabel}) to ${res.savedPath}`
        : `Saved Z-Report (${activePeriodLabel}) to Downloads.`,
      res.savedPath
    );
  };

  const handleExportCsv = async () => {
    const headers = [
      "Receipt #",
      "Date",
      "Customer",
      "Payment Method",
      "Currency",
      "Sales Amount",
      "Order Cost",
      "Gross Profit",
      "Items",
    ];
    const rows = filtered.map((r) => {
      let itemSummary = "";
      let receiptCost = 0;
      if (r.items_json) {
        try {
          const arr = JSON.parse(r.items_json);
          if (Array.isArray(arr)) {
            itemSummary = arr
              .map((it: any) => `${it.description || "Item"} x${it.quantity || 1}`)
              .join("; ");
            for (const it of arr) {
              const qty = Number(it.quantity || 1);
              receiptCost += qty * resolveItemCost(it as Record<string, unknown>);
            }
          }
        } catch {
          // ignore
        }
      }
      const rev = Number(r.amount || 0);
      const profit = rev - receiptCost;
      return [
        r.receipt_number,
        new Date(r.created_at).toISOString(),
        r.client_name,
        normalizeMethod(r.rail),
        r.currency,
        rev.toFixed(2),
        receiptCost.toFixed(2),
        profit.toFixed(2),
        itemSummary,
      ]
        .map(csvEscape)
        .join(",");
    });

    const csv = [headers.join(","), ...rows].join("\r\n");
    const filename = `DoneAsap-Sales-${activeFileTag}.csv`;
    const res = await saveFileToComputer(filename, csv, "text/csv;charset=utf-8");
    if (!res.ok) {
      flashNotice(res.error || "Could not export CSV.", undefined, true);
      return;
    }
    flashNotice(
      res.savedPath
        ? `Exported ${filtered.length} sales to ${res.savedPath}`
        : `Exported ${filtered.length} sales to CSV.`,
      res.savedPath
    );
  };

  const handlePrintZReport = () => {
    window.print();
  };

  return (
    <div className="flex-1 flex flex-col p-6 gap-5 overflow-y-auto">
      {/* Header & Period Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-xl font-extrabold text-white flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-yellow-400" />
            <span>Walk-in POS Sales &amp; Till Report</span>
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Walk-in POS counter sales only · Calculated 100% offline from local SQLite POS receipts
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center bg-[#0e1320] border border-white/10 rounded-xl p-1">
            {QUICK_PERIOD_KEYS.map((key) => (
              <button
                key={key}
                onClick={() => setPeriod(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  period === key
                    ? "bg-yellow-400 text-slate-950"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                {key === "last_month"
                  ? formatMonthKey(getLastMonthKey())
                  : getPeriodLabel(key, selectedMonthKey)}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 bg-[#0e1320] border border-white/10 rounded-xl px-2.5 py-1.5">
            <Calendar className="w-3.5 h-3.5 text-yellow-400 shrink-0" />
            <select
              aria-label="Filter POS sales by specific month"
              value={period === "custom_month" ? selectedMonthKey : ""}
              onChange={(e) => {
                const val = e.target.value;
                if (!val) {
                  setPeriod("month");
                  return;
                }
                setSelectedMonthKey(val);
                setPeriod("custom_month");
              }}
              className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer"
            >
              <option value="" className="bg-[#0e1320] text-slate-300">
                Pick Month…
              </option>
              {availableMonths.map((mk) => (
                <option key={mk} value={mk} className="bg-[#0e1320] text-white">
                  {formatMonthKey(mk, true)}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={handlePrintZReport}
            className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
            title="Print 80mm Z-Report"
          >
            <Printer className="w-3.5 h-3.5 text-yellow-400" />
            <span>Print Z-Report</span>
          </button>

          <button
            onClick={handleDownloadZReport}
            className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
            title="Download Z-Report HTML offline"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            <span>Z-Report</span>
          </button>

          <button
            onClick={handleExportCsv}
            className="px-3 py-2 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            title="Export sales to CSV offline"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-xl border text-xs font-semibold flex flex-wrap items-center justify-between gap-2 no-print ${
            notice.isError
              ? "bg-red-500/15 border-red-500/30 text-red-300"
              : "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
          }`}
        >
          <span className="break-all">{notice.text}</span>
          {notice.savedPath && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openSavedFile(notice.savedPath!)}
                className="px-2.5 py-1 rounded-lg bg-emerald-400/20 hover:bg-emerald-400/30 text-emerald-200 font-bold text-[11px] cursor-pointer"
              >
                Open File
              </button>
              <button
                type="button"
                onClick={() => revealSavedFile(notice.savedPath!)}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 font-bold text-[11px] cursor-pointer"
              >
                Show in Folder
              </button>
            </div>
          )}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 no-print">
        <div className="p-4 rounded-2xl bg-[#0e1320] border border-white/10">
          <div className="flex items-center justify-between text-xs text-slate-400 font-semibold">
            <span>Total Sales ({activePeriodLabel})</span>
            <Wallet className="w-4 h-4 text-yellow-400" />
          </div>
          <div className="text-2xl font-extrabold text-white mt-2">
            {primaryCurrency}{" "}
            {stats.totalRevenue.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
          {stats.currencies.length > 1 && (
            <div className="text-[11px] text-slate-400 mt-1">
              {stats.currencies
                .map(([c, v]) => `${c} ${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}`)
                .join(" · ")}
            </div>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-[#0e1320] border border-white/10">
          <div className="flex items-center justify-between text-xs text-slate-400 font-semibold">
            <span>Transactions</span>
            <Receipt className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-extrabold text-white mt-2">{stats.txCount}</div>
          <div className="text-[11px] text-slate-400 mt-1">
            {receipts.length} total stored locally
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#0e1320] border border-white/10">
          <div className="flex items-center justify-between text-xs text-slate-400 font-semibold">
            <span>Gross Profit ({activePeriodLabel})</span>
            <TrendingUp className="w-4 h-4 text-emerald-400" />
          </div>
          <div
            className={`text-2xl font-extrabold mt-2 ${
              stats.totalCost > 0 && stats.grossProfit < 0 ? "text-red-400" : "text-emerald-400"
            }`}
          >
            {primaryCurrency}{" "}
            {stats.grossProfit.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {stats.totalCost > 0
              ? `Order cost ${primaryCurrency} ${stats.totalCost.toLocaleString(undefined, {
                  maximumFractionDigits: 2,
                })} · ${stats.profitMarginPct}% margin`
              : "Set product Order Prices to track profit"}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#0e1320] border border-white/10">
          <div className="flex items-center justify-between text-xs text-slate-400 font-semibold">
            <span>Pending Cloud Sync</span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-extrabold text-white mt-2">{pendingCount}</div>
          <div className="text-[11px] text-slate-400 mt-1">
            {pendingCount === 0
              ? `Avg ticket ${primaryCurrency} ${stats.avgSale.toLocaleString(undefined, {
                  maximumFractionDigits: 2,
                })}`
              : "Will auto-sync when online"}
          </div>
        </div>
      </div>

      {/* Main Breakdown Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 no-print">
        {/* Payment Method Breakdown (Till Reconciliation) */}
        <div className="p-5 rounded-2xl bg-[#0e1320] border border-white/10 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-yellow-400" />
                <span>Till Breakdown by Payment Method</span>
              </h2>
              <p className="text-[11px] text-slate-400">
                Match cash drawer, POS terminal, and mobile money totals
              </p>
            </div>
          </div>

          {stats.methods.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No sales recorded for {activePeriodLabel.toLowerCase()}.
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {stats.methods.map((m) => {
                const pct = stats.totalRevenue > 0 ? Math.round((m.total / stats.totalRevenue) * 100) : 0;
                return (
                  <div key={m.method} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-white">
                        {m.method}{" "}
                        <span className="text-slate-400 font-normal">
                          ({m.count} {m.count === 1 ? "sale" : "sales"} · {pct}%)
                        </span>
                      </span>
                      <span className="font-extrabold text-yellow-400">
                        {primaryCurrency}{" "}
                        {m.total.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-yellow-400 transition-all"
                        style={{ width: `${Math.max(pct, 2)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Top-Selling Items */}
        <div className="p-5 rounded-2xl bg-[#0e1320] border border-white/10 flex flex-col gap-4">
          <div>
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Package className="w-4 h-4 text-yellow-400" />
              <span>Items Sold ({stats.allItems.length})</span>
            </h2>
            <p className="text-[11px] text-slate-400">
              Ranked by revenue in {activePeriodLabel.toLowerCase()}
            </p>
          </div>

          {stats.allItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No itemized sales recorded for {activePeriodLabel.toLowerCase()}.
            </div>
          ) : (
            <>
              <div className="divide-y divide-white/5">
                {itemsPagination.pageItems.map((it, idx) => (
                  <div key={it.name} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-5 h-5 rounded-md bg-white/5 text-slate-400 font-mono text-[10px] font-bold flex items-center justify-center shrink-0">
                        {itemsPagination.startIndex + idx + 1}
                      </span>
                      <span className="font-semibold text-white truncate">{it.name}</span>
                    </div>
                  <div className="flex items-center gap-4 shrink-0">
                    <span className="text-slate-400 font-mono">{it.qty} sold</span>
                    <div className="text-right min-w-[100px]">
                      <div className="font-extrabold text-white">
                        {primaryCurrency}{" "}
                        {it.revenue.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </div>
                      {it.cost > 0 && (
                        <div
                          className={`text-[10px] font-mono ${
                            it.profit < 0 ? "text-red-400" : "text-emerald-400"
                          }`}
                        >
                          {it.profit >= 0 ? "+" : "-"}
                          {primaryCurrency}{" "}
                          {Math.abs(it.profit).toLocaleString(undefined, {
                            maximumFractionDigits: 2,
                          })}{" "}
                          profit
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              </div>
              <PaginationBar
                currentPage={itemsPagination.currentPage}
                totalPages={itemsPagination.totalPages}
                totalItems={itemsPagination.totalItems}
                pageSize={itemsPagination.pageSize}
                pageSizeOptions={itemsPagination.pageSizeOptions}
                startIndex={itemsPagination.startIndex}
                endIndex={itemsPagination.endIndex}
                onPageChange={itemsPagination.setPage}
                onPageSizeChange={itemsPagination.setPageSize}
                itemLabel="items"
              />
            </>
          )}
        </div>
      </div>

      {/* Activity Bar Chart */}
      {stats.activity.length > 0 && (
        <div className="p-5 rounded-2xl bg-[#0e1320] border border-white/10 no-print">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-extrabold text-white">
                {period === "today" || period === "yesterday"
                  ? "Hourly Sales Activity"
                  : "Daily Sales Activity"}
              </h2>
              <p className="text-[11px] text-slate-400">
                Revenue distribution across {activePeriodLabel.toLowerCase()}
              </p>
            </div>
          </div>
          <div className="h-36 flex items-end gap-2 pt-4">
            {stats.activity.map((b) => {
              const heightPct =
                stats.maxActivity > 0 ? Math.max(8, Math.round((b.total / stats.maxActivity) * 100)) : 8;
              return (
                <div
                  key={b.label}
                  className="flex-1 h-full flex flex-col items-center gap-1.5 min-w-0"
                  title={`${b.label}: ${primaryCurrency} ${b.total.toLocaleString()} (${b.count} sales)`}
                >
                  <div className="w-full flex-1 flex items-end justify-center">
                    <div
                      className="w-full max-w-[40px] rounded-t-lg bg-yellow-400/85 hover:bg-yellow-300 transition-all"
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span className="text-[10px] text-slate-400 truncate max-w-full">{b.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Monthly Walk-in POS History (Inspect December or any past month in 1 click) */}
      <div className="p-5 rounded-2xl bg-[#0e1320] border border-white/10 no-print">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Calendar className="w-4 h-4 text-yellow-400" />
              <span>Monthly Sales History</span>
            </h2>
            <p className="text-[11px] text-slate-400">
              Click any month to view its exact sales, profit, Z-Report, and CSV export
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {monthlyHistory.map((m) => {
            const isSelected =
              (period === "custom_month" && selectedMonthKey === m.key) ||
              (period === "last_month" && m.key === getLastMonthKey()) ||
              (period === "month" &&
                m.key ===
                  `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`);
            return (
              <button
                type="button"
                key={m.key}
                onClick={() => {
                  setSelectedMonthKey(m.key);
                  setPeriod("custom_month");
                }}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  isSelected
                    ? "bg-yellow-400/15 border-yellow-400/60"
                    : "bg-white/[0.02] border-white/10 hover:border-yellow-400/40 hover:bg-white/[0.04]"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-white">{m.label}</span>
                  <span className="text-[10px] font-mono text-slate-400">
                    {m.txCount} {m.txCount === 1 ? "sale" : "sales"}
                  </span>
                </div>
                <div className="text-sm font-extrabold text-yellow-400 mt-1">
                  {primaryCurrency}{" "}
                  {m.revenue.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </div>
                {m.cost > 0 && (
                  <div className="text-[10px] font-mono text-emerald-400 mt-0.5">
                    Profit: {primaryCurrency}{" "}
                    {m.profit.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Printable 80mm Z-Report block (shown only during window.print()) */}
      <div
        id="printable-receipt"
        className="hidden print:block bg-white text-black p-4 font-mono text-xs"
      >
        <div className="text-center font-bold text-sm uppercase">{orgName}</div>
        <div className="text-center text-[11px]">
          POS Z-REPORT — {activePeriodLabel.toUpperCase()}
        </div>
        <div className="text-center text-[10px] mb-2">{new Date().toLocaleString()}</div>
        <hr className="border-dashed border-black my-2" />
        <div className="flex justify-between font-bold">
          <span>TOTAL SALES</span>
          <span>
            {primaryCurrency} {stats.totalRevenue.toFixed(2)}
          </span>
        </div>
        {stats.totalCost > 0 && (
          <>
            <div className="flex justify-between">
              <span>Order Cost (COGS)</span>
              <span>
                {primaryCurrency} {stats.totalCost.toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between font-bold">
              <span>Gross Profit ({stats.profitMarginPct}%)</span>
              <span>
                {primaryCurrency} {stats.grossProfit.toFixed(2)}
              </span>
            </div>
          </>
        )}
        <div className="flex justify-between">
          <span>Transactions</span>
          <span>{stats.txCount}</span>
        </div>
        <div className="flex justify-between">
          <span>Average Ticket</span>
          <span>
            {primaryCurrency} {stats.avgSale.toFixed(2)}
          </span>
        </div>
        <hr className="border-dashed border-black my-2" />
        <div className="font-bold mb-1">BY PAYMENT METHOD</div>
        {stats.methods.map((m) => (
          <div key={m.method} className="flex justify-between">
            <span>
              {m.method} ({m.count})
            </span>
            <span>
              {primaryCurrency} {m.total.toFixed(2)}
            </span>
          </div>
        ))}
        {stats.topItems.length > 0 && (
          <>
            <hr className="border-dashed border-black my-2" />
            <div className="font-bold mb-1">TOP ITEMS</div>
            {stats.topItems.map((it) => (
              <div key={it.name} className="flex justify-between">
                <span>
                  {it.name} x{it.qty}
                </span>
                <span>
                  {primaryCurrency} {it.revenue.toFixed(2)}
                </span>
              </div>
            ))}
          </>
        )}
        <hr className="border-dashed border-black my-2" />
        <div className="text-center text-[10px]">
          Cashier: {user?.name || user?.email || "Staff"} · DoneAsap POS
        </div>
      </div>
    </div>
  );
}
