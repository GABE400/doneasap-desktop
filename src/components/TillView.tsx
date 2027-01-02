import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowDownCircle,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Lock,
  Plus,
  Receipt,
  Trash2,
  Unlock,
  Wallet,
} from "lucide-react";
import { openExternalUrl } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import {
  getActiveCashShift,
  insertCashMovement,
  listCashMovements,
  listCashShifts,
  listLocalReceipts,
  listShopExpenses,
  upsertCashShift,
  type LocalCashMovement,
  type LocalCashShift,
  type LocalReceipt,
  type LocalShopExpense,
} from "../lib/db";
import { openSavedFile, revealSavedFile, saveFileToComputer } from "../lib/download";
import { enqueueOfflineShopExpense, enqueueOfflineShopExpenseDelete } from "../lib/sync";

const EXPENSE_CATEGORIES = [
  { id: "shop_supplies", label: "Shop Supplies" },
  { id: "packaging", label: "Packaging & Bags" },
  { id: "transport", label: "Transport / Delivery" },
  { id: "utilities", label: "Utilities & Power" },
  { id: "maintenance", label: "Repairs & Maintenance" },
  { id: "refreshments", label: "Staff Refreshments" },
  { id: "other", label: "Other Petty Cash" },
] as const;

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function isCashRail(rail?: string | null): boolean {
  const lower = (rail || "").trim().toLowerCase();
  return !lower || lower.includes("cash");
}

function formatMoney(amount: number, currency: string): string {
  return `${currency} ${Number(amount || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildShiftReportHtml(shift: LocalCashShift, orgName: string): string {
  const variance = Number(shift.variance ?? 0);
  const varianceLabel =
    Math.abs(variance) < 0.005
      ? "EXACT MATCH"
      : variance > 0
      ? `OVER (+${formatMoney(variance, shift.currency)})`
      : `SHORT (${formatMoney(variance, shift.currency)})`;

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Shift Close Report — ${escapeHtml(shift.id)}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; max-width: 680px; margin: 32px auto; padding: 24px; }
  h1 { margin: 0 0 4px; font-size: 22px; }
  .meta { color: #475569; font-size: 13px; margin-bottom: 20px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; }
  td { padding: 10px 8px; border-bottom: 1px solid #e2e8f0; font-size: 14px; }
  td.num { text-align: right; font-family: ui-monospace, monospace; font-weight: 700; }
  tr.total td { border-top: 2px solid #0f172a; font-weight: 800; font-size: 15px; }
  .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; font-weight: 800; font-size: 12px; background: #f1f5f9; }
</style>
</head>
<body>
  <h1>${escapeHtml(orgName)} — Cash Drawer Shift Report</h1>
  <div class="meta">
    Shift ID: ${escapeHtml(shift.id)} · Cashier: ${escapeHtml(shift.cashier_name)}<br/>
    Opened: ${escapeHtml(new Date(shift.opened_at).toLocaleString())}<br/>
    Closed: ${escapeHtml(shift.closed_at ? new Date(shift.closed_at).toLocaleString() : "Open")}
  </div>
  <table>
    <tr><td>Opening Float</td><td class="num">${escapeHtml(formatMoney(shift.opening_float, shift.currency))}</td></tr>
    <tr><td>+ Cash POS Sales</td><td class="num">${escapeHtml(formatMoney(shift.cash_sales_total, shift.currency))}</td></tr>
    <tr><td>+ Cash In (Float Top-ups)</td><td class="num">${escapeHtml(formatMoney(shift.cash_in_total, shift.currency))}</td></tr>
    <tr><td>- Cash Drops to Safe</td><td class="num">-${escapeHtml(formatMoney(shift.cash_drops_total, shift.currency))}</td></tr>
    <tr><td>- Petty Cash / Till Expenses</td><td class="num">-${escapeHtml(formatMoney(shift.till_expenses_total, shift.currency))}</td></tr>
    <tr class="total"><td>Expected Cash in Drawer</td><td class="num">${escapeHtml(formatMoney(shift.expected_cash ?? 0, shift.currency))}</td></tr>
    <tr><td>Counted Cash in Drawer</td><td class="num">${escapeHtml(formatMoney(shift.counted_cash ?? 0, shift.currency))}</td></tr>
    <tr><td>Variance Status</td><td class="num"><span class="badge">${escapeHtml(varianceLabel)}</span></td></tr>
    <tr><td>Non-Cash POS Sales (Card / Mobile Money)</td><td class="num">${escapeHtml(formatMoney(shift.non_cash_sales_total, shift.currency))}</td></tr>
  </table>
  ${shift.notes ? `<p style="margin-top:16px;font-size:13px;color:#334155;"><strong>Notes:</strong> ${escapeHtml(shift.notes)}</p>` : ""}
</body>
</html>`;
}

export function TillView() {
  const { user, baseCurrency, isOnline, syncVersion, triggerSync, refreshLocalCounters } = useAuth();
  const currency = (baseCurrency || user?.baseCurrency || "USD").toUpperCase();
  const orgName = user?.organizationName || "DoneAsap Shop POS";

  const [activeShift, setActiveShift] = useState<LocalCashShift | null>(null);
  const [shifts, setShifts] = useState<LocalCashShift[]>([]);
  const [movements, setMovements] = useState<LocalCashMovement[]>([]);
  const [receipts, setReceipts] = useState<LocalReceipt[]>([]);
  const [expenses, setExpenses] = useState<LocalShopExpense[]>([]);

  // Open shift form
  const [openingFloatInput, setOpeningFloatInput] = useState("0");
  const [cashierInput, setCashierInput] = useState(user?.name || user?.email?.split("@")[0] || "Cashier");

  // Cash drop / Cash in form
  const [moveKind, setMoveKind] = useState<"drop" | "cash_in">("drop");
  const [moveAmount, setMoveAmount] = useState("");
  const [moveReason, setMoveReason] = useState("");

  // Close shift form
  const [countedCashInput, setCountedCashInput] = useState("");
  const [closeNotes, setCloseNotes] = useState("");

  // Quick Shop Expense form
  const [expVendor, setExpVendor] = useState("");
  const [expAmount, setExpAmount] = useState("");
  const [expCategory, setExpCategory] = useState<string>("shop_supplies");
  const [expPaidFromTill, setExpPaidFromTill] = useState(true);
  const [expNotes, setExpNotes] = useState("");
  const [savingExpense, setSavingExpense] = useState(false);

  const [notice, setNotice] = useState<{ text: string; savedPath?: string; isError?: boolean } | null>(
    null
  );

  const loadAll = async () => {
    const [curShift, allShifts, allReceipts, allExpenses] = await Promise.all([
      getActiveCashShift().catch(() => null),
      listCashShifts(30).catch(() => []),
      listLocalReceipts(500).catch(() => []),
      listShopExpenses(100).catch(() => []),
    ]);
    setActiveShift(curShift);
    setShifts(allShifts);
    setReceipts(allReceipts);
    setExpenses(allExpenses);
    if (curShift) {
      const mvs = await listCashMovements(curShift.id).catch(() => []);
      setMovements(mvs);
    } else {
      setMovements([]);
    }
  };

  useEffect(() => {
    loadAll();
  }, [syncVersion]);

  // Compute live active shift drawer totals from local SQLite receipts, movements, and till expenses
  const liveShiftTotals = useMemo(() => {
    if (!activeShift) return null;
    const openedMs = new Date(activeShift.opened_at).getTime();

    let cashSales = 0;
    let nonCashSales = 0;
    let cashSalesCount = 0;

    for (const r of receipts) {
      const ts = new Date(r.created_at).getTime();
      if (!Number.isFinite(ts) || ts < openedMs) continue;
      const amt = Number(r.amount || 0);
      if (isCashRail(r.rail)) {
        cashSales += amt;
        cashSalesCount += 1;
      } else {
        nonCashSales += amt;
      }
    }

    let cashDrops = 0;
    let cashIn = 0;
    for (const m of movements) {
      if (m.kind === "drop") cashDrops += Number(m.amount || 0);
      else cashIn += Number(m.amount || 0);
    }

    let tillExpenses = 0;
    for (const e of expenses) {
      if (e.paid_from_till !== 1) continue;
      const ts = new Date(e.created_at).getTime();
      if (e.shift_id === activeShift.id || (Number.isFinite(ts) && ts >= openedMs)) {
        tillExpenses += Number(e.amount || 0);
      }
    }

    const expectedCash = Number(
      (activeShift.opening_float + cashSales + cashIn - cashDrops - tillExpenses).toFixed(2)
    );

    return {
      cashSales,
      cashSalesCount,
      nonCashSales,
      cashDrops,
      cashIn,
      tillExpenses,
      expectedCash,
    };
  }, [activeShift, receipts, movements, expenses]);

  const parsedCounted = countedCashInput.trim() === "" ? null : Number(countedCashInput);
  const liveVariance =
    liveShiftTotals && parsedCounted !== null && Number.isFinite(parsedCounted)
      ? Number((parsedCounted - liveShiftTotals.expectedCash).toFixed(2))
      : null;

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    const openingFloat = Math.max(0, Number(openingFloatInput || 0));
    const shift: LocalCashShift = {
      id: makeId("SHF"),
      status: "open",
      cashier_name: cashierInput.trim() || user?.name || "Cashier",
      currency,
      opening_float: Number(openingFloat.toFixed(2)),
      expected_cash: null,
      counted_cash: null,
      variance: null,
      cash_sales_total: 0,
      non_cash_sales_total: 0,
      cash_drops_total: 0,
      cash_in_total: 0,
      till_expenses_total: 0,
      notes: null,
      opened_at: new Date().toISOString(),
      closed_at: null,
    };
    await upsertCashShift(shift);
    setCountedCashInput("");
    setCloseNotes("");
    setNotice({ text: `Shift opened with ${formatMoney(shift.opening_float, currency)} float.` });
    await loadAll();
  };

  const handleAddMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    const amt = Number(moveAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setNotice({ text: "Enter a valid amount greater than 0.", isError: true });
      return;
    }
    await insertCashMovement({
      id: makeId("MOV"),
      shift_id: activeShift.id,
      kind: moveKind,
      amount: Number(amt.toFixed(2)),
      currency: activeShift.currency,
      reason:
        moveReason.trim() ||
        (moveKind === "drop" ? "Cash drop to safe" : "Added change float to drawer"),
      created_at: new Date().toISOString(),
    });
    setMoveAmount("");
    setMoveReason("");
    setNotice({
      text:
        moveKind === "drop"
          ? `Recorded cash drop of ${formatMoney(amt, activeShift.currency)}.`
          : `Added ${formatMoney(amt, activeShift.currency)} float to drawer.`,
    });
    await loadAll();
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift || !liveShiftTotals) return;
    if (parsedCounted === null || !Number.isFinite(parsedCounted) || parsedCounted < 0) {
      setNotice({ text: "Enter the actual cash counted in the drawer to close the shift.", isError: true });
      return;
    }

    const variance = Number((parsedCounted - liveShiftTotals.expectedCash).toFixed(2));
    const closed: LocalCashShift = {
      ...activeShift,
      status: "closed",
      cash_sales_total: Number(liveShiftTotals.cashSales.toFixed(2)),
      non_cash_sales_total: Number(liveShiftTotals.nonCashSales.toFixed(2)),
      cash_drops_total: Number(liveShiftTotals.cashDrops.toFixed(2)),
      cash_in_total: Number(liveShiftTotals.cashIn.toFixed(2)),
      till_expenses_total: Number(liveShiftTotals.tillExpenses.toFixed(2)),
      expected_cash: liveShiftTotals.expectedCash,
      counted_cash: Number(parsedCounted.toFixed(2)),
      variance,
      notes: closeNotes.trim() || null,
      closed_at: new Date().toISOString(),
    };

    await upsertCashShift(closed);
    setCountedCashInput("");
    setCloseNotes("");
    setNotice({
      text:
        Math.abs(variance) < 0.005
          ? `Shift closed — drawer balanced to the cent (${formatMoney(parsedCounted, closed.currency)}).`
          : variance > 0
          ? `Shift closed — drawer OVER by +${formatMoney(variance, closed.currency)}.`
          : `Shift closed — drawer SHORT by ${formatMoney(variance, closed.currency)}.`,
    });
    await loadAll();
  };

  const handleDownloadShiftReport = async (shift: LocalCashShift) => {
    const html = buildShiftReportHtml(shift, orgName);
    const filename = `DoneAsap-Shift-${shift.id}.html`;
    const res = await saveFileToComputer(filename, html, "text/html;charset=utf-8");
    if (res.ok) {
      setNotice({ text: `Saved shift report: ${res.filename}`, savedPath: res.savedPath });
    } else {
      setNotice({ text: res.error || "Could not save shift report.", isError: true });
    }
  };

  const handleLogExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(expAmount);
    if (!expVendor.trim() || !Number.isFinite(amt) || amt <= 0) {
      setNotice({ text: "Enter what was bought and an amount greater than 0.", isError: true });
      return;
    }
    setSavingExpense(true);
    try {
      await enqueueOfflineShopExpense({
        vendor: expVendor.trim(),
        category: expCategory,
        amount: amt,
        currency,
        paidFromTill: expPaidFromTill,
        shiftId: activeShift?.id || null,
        notes: expNotes.trim() || undefined,
      });
      setExpVendor("");
      setExpAmount("");
      setExpNotes("");
      await refreshLocalCounters();
      await loadAll();
      setNotice({
        text: isOnline
          ? `Logged ${formatMoney(amt, currency)} expense — syncing to Web HQ Expenses & P&L...`
          : `Logged ${formatMoney(amt, currency)} expense offline — will sync to Web HQ automatically.`,
      });
      if (isOnline) {
        triggerSync().then(() => loadAll()).catch(() => {});
      }
    } finally {
      setSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (exp: LocalShopExpense) => {
    await enqueueOfflineShopExpenseDelete(exp);
    await refreshLocalCounters();
    await loadAll();
    if (isOnline) {
      triggerSync().catch(() => {});
    }
  };

  const closedShifts = shifts.filter((s) => s.status === "closed");

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-extrabold text-white flex items-center gap-2">
            <Wallet className="w-5 h-5 text-yellow-400" />
            <span>Cash Drawer &amp; Till Expenses</span>
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Track opening float, safe drops, shift close variance, and petty cash till expenses (auto-synced to Web HQ P&amp;L).
          </p>
        </div>

        <button
          type="button"
          onClick={() => openExternalUrl("https://doneasap.app/dashboard?view=expenses")}
          className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
        >
          <span>Full Expenses &amp; P&amp;L on Web HQ</span>
          <ExternalLink className="w-3.5 h-3.5 text-yellow-400" />
        </button>
      </div>

      {notice && (
        <div
          className={`px-4 py-3 rounded-2xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
            notice.isError
              ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
              : "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
          }`}
        >
          <span>{notice.text}</span>
          {notice.savedPath && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => openSavedFile(notice.savedPath!)}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 font-bold text-white cursor-pointer"
              >
                Open Report
              </button>
              <button
                type="button"
                onClick={() => revealSavedFile(notice.savedPath!)}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 font-bold text-slate-200 cursor-pointer"
              >
                Show in Folder
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main 2-Column Counter Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT (7 cols): CASH DRAWER & SHIFT RECONCILIATION */}
        <div className="xl:col-span-7 space-y-5">
          <div className="p-5 rounded-3xl bg-[#0b0f1a] border border-white/10 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                {activeShift ? (
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                ) : (
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-500" />
                )}
                <h2 className="text-sm font-extrabold text-white">
                  {activeShift ? "Active Cash Drawer Shift" : "Open Cash Drawer Shift"}
                </h2>
              </div>
              {activeShift && (
                <span className="text-[11px] font-mono text-slate-400 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  <span>
                    {activeShift.cashier_name} · Opened{" "}
                    {new Date(activeShift.opened_at).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                </span>
              )}
            </div>

            {!activeShift ? (
              <form onSubmit={handleOpenShift} className="space-y-4">
                <p className="text-xs text-slate-400">
                  Enter the starting cash float in the drawer before ringing up walk-in sales. All Cash POS sales and Till Expenses will be tracked automatically.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                      Opening Float ({currency})
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={openingFloatInput}
                      onChange={(e) => setOpeningFloatInput(e.target.value)}
                      placeholder="500.00"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#06080f] border border-white/15 text-sm font-mono font-bold text-white focus:outline-none focus:border-yellow-400"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                      Cashier Name
                    </label>
                    <input
                      type="text"
                      value={cashierInput}
                      onChange={(e) => setCashierInput(e.target.value)}
                      placeholder="Cashier name"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#06080f] border border-white/15 text-sm text-white focus:outline-none focus:border-yellow-400"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-xs flex items-center gap-2 cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>Open Cash Drawer Shift</span>
                </button>
              </form>
            ) : liveShiftTotals ? (
              <div className="space-y-5">
                {/* Expected Cash Summary Banner */}
                <div className="p-4 rounded-2xl bg-yellow-400/10 border border-yellow-400/35 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-mono uppercase tracking-wider text-yellow-300">
                      Expected Cash in Drawer
                    </p>
                    <p className="text-2xl font-black font-mono text-yellow-400 mt-0.5">
                      {formatMoney(liveShiftTotals.expectedCash, activeShift.currency)}
                    </p>
                  </div>
                  <div className="text-right text-[11px] font-mono text-slate-300">
                    <div>
                      Cash Sales ({liveShiftTotals.cashSalesCount}):{" "}
                      <strong className="text-emerald-300">
                        +{formatMoney(liveShiftTotals.cashSales, activeShift.currency)}
                      </strong>
                    </div>
                    <div className="text-slate-400">
                      Card / Mobile Money:{" "}
                      {formatMoney(liveShiftTotals.nonCashSales, activeShift.currency)}
                    </div>
                  </div>
                </div>

                {/* Live Line Breakdown */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-[#06080f] border border-white/10">
                    <div className="text-[10px] text-slate-400 font-mono">Opening Float</div>
                    <div className="font-mono font-bold text-white mt-1">
                      {formatMoney(activeShift.opening_float, activeShift.currency)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#06080f] border border-white/10">
                    <div className="text-[10px] text-slate-400 font-mono">+ Cash In</div>
                    <div className="font-mono font-bold text-emerald-400 mt-1">
                      {formatMoney(liveShiftTotals.cashIn, activeShift.currency)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#06080f] border border-white/10">
                    <div className="text-[10px] text-slate-400 font-mono">- Safe Drops</div>
                    <div className="font-mono font-bold text-amber-300 mt-1">
                      {formatMoney(liveShiftTotals.cashDrops, activeShift.currency)}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[#06080f] border border-white/10">
                    <div className="text-[10px] text-slate-400 font-mono">- Till Expenses</div>
                    <div className="font-mono font-bold text-rose-300 mt-1">
                      {formatMoney(liveShiftTotals.tillExpenses, activeShift.currency)}
                    </div>
                  </div>
                </div>

                {/* Cash Drop / Cash In Quick Row */}
                <form
                  onSubmit={handleAddMovement}
                  className="p-3.5 rounded-2xl bg-[#06080f] border border-white/10 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-200">
                      Record Cash Drop or Float Top-Up
                    </span>
                    <div className="inline-flex p-0.5 rounded-lg bg-white/5 border border-white/10 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setMoveKind("drop")}
                        className={`px-2.5 py-1 rounded-md font-bold flex items-center gap-1 cursor-pointer ${
                          moveKind === "drop"
                            ? "bg-amber-400 text-slate-950"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        <ArrowDownCircle className="w-3 h-3" />
                        <span>Safe Drop</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMoveKind("cash_in")}
                        className={`px-2.5 py-1 rounded-md font-bold flex items-center gap-1 cursor-pointer ${
                          moveKind === "cash_in"
                            ? "bg-emerald-400 text-slate-950"
                            : "text-slate-400 hover:text-white"
                        }`}
                      >
                        <ArrowUpCircle className="w-3 h-3" />
                        <span>Cash In</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={moveAmount}
                      onChange={(e) => setMoveAmount(e.target.value)}
                      placeholder={`Amount (${activeShift.currency})`}
                      className="sm:w-36 px-3 py-2 rounded-xl bg-[#0b0f1a] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-yellow-400"
                    />
                    <input
                      type="text"
                      value={moveReason}
                      onChange={(e) => setMoveReason(e.target.value)}
                      placeholder={
                        moveKind === "drop"
                          ? "Reason (e.g. Mid-day safe drop)"
                          : "Reason (e.g. Added change coins)"
                      }
                      className="flex-1 px-3 py-2 rounded-xl bg-[#0b0f1a] border border-white/15 text-xs text-white focus:outline-none focus:border-yellow-400"
                    />
                    <button
                      type="submit"
                      className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs cursor-pointer shrink-0"
                    >
                      Record
                    </button>
                  </div>
                </form>

                {/* Close Shift & Reconcile */}
                <form
                  onSubmit={handleCloseShift}
                  className="p-4 rounded-2xl bg-[#06080f] border border-white/15 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-white flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-yellow-400" />
                      <span>Close Shift &amp; Reconcile Drawer</span>
                    </span>
                    {liveVariance !== null && (
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold ${
                          Math.abs(liveVariance) < 0.005
                            ? "bg-emerald-500/20 text-emerald-300"
                            : liveVariance > 0
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {Math.abs(liveVariance) < 0.005
                          ? "EXACT MATCH"
                          : liveVariance > 0
                          ? `OVER +${formatMoney(liveVariance, activeShift.currency)}`
                          : `SHORT ${formatMoney(liveVariance, activeShift.currency)}`}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                        Actual Counted Cash ({activeShift.currency})
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={countedCashInput}
                        onChange={(e) => setCountedCashInput(e.target.value)}
                        placeholder={liveShiftTotals.expectedCash.toFixed(2)}
                        className="w-full px-3 py-2 rounded-xl bg-[#0b0f1a] border border-white/15 text-sm font-mono font-bold text-white focus:outline-none focus:border-yellow-400"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                        Closing Note (optional)
                      </label>
                      <input
                        type="text"
                        value={closeNotes}
                        onChange={(e) => setCloseNotes(e.target.value)}
                        placeholder="e.g. Handed cash bag to manager"
                        className="w-full px-3 py-2 rounded-xl bg-[#0b0f1a] border border-white/15 text-xs text-white focus:outline-none focus:border-yellow-400"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Close Shift &amp; Save Reconciliation</span>
                  </button>
                </form>
              </div>
            ) : null}
          </div>

          {/* Closed Shift History */}
          {closedShifts.length > 0 && (
            <div className="p-5 rounded-3xl bg-[#0b0f1a] border border-white/10 space-y-3">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                Recent Closed Shifts ({closedShifts.length})
              </h3>
              <div className="space-y-2">
                {closedShifts.slice(0, 8).map((sh) => {
                  const v = Number(sh.variance ?? 0);
                  return (
                    <div
                      key={sh.id}
                      className="p-3 rounded-2xl bg-[#06080f] border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <div className="font-bold text-white flex items-center gap-2">
                          <span>{sh.cashier_name}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                              Math.abs(v) < 0.005
                                ? "bg-emerald-500/15 text-emerald-300"
                                : v > 0
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-rose-500/15 text-rose-300"
                            }`}
                          >
                            {Math.abs(v) < 0.005
                              ? "EXACT"
                              : v > 0
                              ? `+${formatMoney(v, sh.currency)}`
                              : formatMoney(v, sh.currency)}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                          Expected {formatMoney(sh.expected_cash ?? 0, sh.currency)} · Counted{" "}
                          {formatMoney(sh.counted_cash ?? 0, sh.currency)} ·{" "}
                          {sh.closed_at ? new Date(sh.closed_at).toLocaleString() : ""}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownloadShiftReport(sh)}
                        className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-yellow-400" />
                        <span>Report</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT (5 cols): QUICK SHOP EXPENSE LOG (SYNCED TO WEB HQ) */}
        <div className="xl:col-span-5 space-y-5">
          <div className="p-5 rounded-3xl bg-[#0b0f1a] border border-white/10 space-y-4">
            <div>
              <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Receipt className="w-4 h-4 text-yellow-400" />
                <span>Quick Shop Expense (Till Petty Cash)</span>
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Log counter expenses like bags, cleaning supplies, or fuel. Automatically deducts from the open drawer and syncs to Web HQ Expenses &amp; P&amp;L.
              </p>
            </div>

            <form onSubmit={handleLogExpense} className="space-y-3">
              <div>
                <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                  Item / Vendor
                </label>
                <input
                  type="text"
                  value={expVendor}
                  onChange={(e) => setExpVendor(e.target.value)}
                  placeholder="e.g. Packaging bags, thermal paper, courier"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#06080f] border border-white/15 text-xs text-white focus:outline-none focus:border-yellow-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                    Amount ({currency})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2.5 rounded-xl bg-[#06080f] border border-white/15 text-xs font-mono font-bold text-white focus:outline-none focus:border-yellow-400"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-slate-400 mb-1">
                    Category
                  </label>
                  <select
                    value={expCategory}
                    onChange={(e) => setExpCategory(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-[#06080f] border border-white/15 text-xs text-white focus:outline-none focus:border-yellow-400"
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <input
                type="text"
                value={expNotes}
                onChange={(e) => setExpNotes(e.target.value)}
                placeholder="Optional note (e.g. Receipt #104)"
                className="w-full px-3.5 py-2 rounded-xl bg-[#06080f] border border-white/15 text-xs text-white focus:outline-none focus:border-yellow-400"
              />

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={expPaidFromTill}
                  onChange={(e) => setExpPaidFromTill(e.target.checked)}
                  className="rounded border-white/20"
                />
                <span>Paid cash directly from Cash Till (deduct from expected drawer)</span>
              </label>

              <button
                type="submit"
                disabled={savingExpense || !expVendor.trim() || !expAmount}
                className="w-full py-2.5 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
              >
                <Plus className="w-4 h-4" />
                <span>{savingExpense ? "Saving..." : "Log Shop Expense"}</span>
              </button>
            </form>
          </div>

          {/* Recent Shop Expenses List */}
          <div className="p-5 rounded-3xl bg-[#0b0f1a] border border-white/10 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                Recent Till Expenses ({expenses.length})
              </h3>
            </div>

            {expenses.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No counter expenses logged yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {expenses.slice(0, 25).map((exp) => (
                  <div
                    key={exp.id}
                    className="p-3 rounded-2xl bg-[#06080f] border border-white/10 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">{exp.vendor}</div>
                      <div className="text-[10px] font-mono text-slate-400 flex items-center gap-2 mt-0.5 flex-wrap">
                        <span>{exp.category.replace(/_/g, " ")}</span>
                        <span>·</span>
                        <span>{exp.paid_from_till === 1 ? "Cash Till" : "External"}</span>
                        <span>·</span>
                        <span className={exp.synced === 1 ? "text-emerald-400" : "text-amber-300"}>
                          {exp.synced === 1 ? "Synced to HQ" : "Pending sync"}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono font-bold text-rose-300">
                        -{formatMoney(exp.amount, exp.currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeleteExpense(exp)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        title="Delete expense"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
