import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { useAuth } from "../lib/auth-context";
import { listLocalReceipts, type LocalReceipt } from "../lib/db";
import { ReceiptActionModal } from "./ReceiptActionModal";
import { PaginationBar, usePagination } from "./PaginationBar";

export function ReceiptsView() {
  const { user, baseCurrency, isOnline, syncVersion } = useAuth();
  const [receipts, setReceipts] = useState<LocalReceipt[]>([]);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<LocalReceipt | null>(null);

  useEffect(() => {
    listLocalReceipts(2000)
      .then((r) => {
        setReceipts(r);
      })
      .catch(() => {});
  }, [syncVersion]);

  const filtered = receipts.filter(
    (r) =>
      r.receipt_number.toLowerCase().includes(search.toLowerCase()) ||
      r.client_name.toLowerCase().includes(search.toLowerCase()) ||
      (r.rail || "").toLowerCase().includes(search.toLowerCase())
  );

  const receiptsPagination = usePagination(filtered, {
    initialPageSize: 15,
    pageSizeOptions: [15, 25, 50, 100],
    resetKey: search,
  });

  const parseItems = (raw?: string | null) => {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.map((it: any) => ({
            description: String(it.description || "Item"),
            quantity: Number(it.quantity || 1),
            unitPrice: Number(it.unitPrice ?? it.rate ?? 0),
          }))
        : [];
    } catch {
      return [];
    }
  };

  return (
    <div className="flex-1 flex flex-col p-6 gap-4 overflow-hidden">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-extrabold text-white">Walk-in POS Receipts</h1>
          <p className="text-xs text-slate-400">
            {receipts.length} walk-in counter receipts · Click any receipt to Print, Download Offline, Email, or WhatsApp
          </p>
        </div>
        <div className="relative w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search receipt #, customer, rail..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#0e1320] border border-white/10 text-xs text-white focus:outline-none focus:border-yellow-400"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto rounded-2xl bg-[#0e1320] border border-white/10">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">No receipts recorded yet.</div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 text-slate-400 uppercase text-[10px]">
              <tr>
                <th className="px-4 py-3">Receipt #</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {receiptsPagination.pageItems.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setSelected(r)}
                  className="hover:bg-white/5 cursor-pointer"
                >
                  <td className="px-4 py-3 font-mono font-bold text-yellow-400">
                    {r.receipt_number}
                  </td>
                  <td className="px-4 py-3 font-semibold text-white">{r.client_name}</td>
                  <td className="px-4 py-3 text-slate-300">{r.rail || "POS"}</td>
                  <td className="px-4 py-3 text-slate-400">
                    {new Date(r.created_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-right font-extrabold text-white">
                    {r.currency || baseCurrency} {Number(r.amount || 0).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <PaginationBar
        currentPage={receiptsPagination.currentPage}
        totalPages={receiptsPagination.totalPages}
        totalItems={receiptsPagination.totalItems}
        pageSize={receiptsPagination.pageSize}
        pageSizeOptions={receiptsPagination.pageSizeOptions}
        startIndex={receiptsPagination.startIndex}
        endIndex={receiptsPagination.endIndex}
        onPageChange={receiptsPagination.setPage}
        onPageSizeChange={receiptsPagination.setPageSize}
        itemLabel="receipts"
        className="shrink-0"
      />

      {selected && (
        <ReceiptActionModal
          receipt={{
            receiptNumber: selected.receipt_number,
            clientName: selected.client_name,
            clientEmail: null,
            clientPhone: null,
            amount: Number(selected.amount || 0),
            currency: selected.currency,
            rail: selected.rail || "POS",
            createdAt: selected.created_at,
            orgName: user?.organizationName,
            cashTendered: selected.cash_tendered ?? null,
            changeGiven: selected.change_given ?? null,
            items: parseItems(selected.items_json),
          }}
          isOnline={isOnline}
          onClose={() => setSelected(null)}
          closeLabel="Close"
        />
      )}
    </div>
  );
}
