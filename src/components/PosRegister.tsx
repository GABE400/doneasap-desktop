import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Minus,
  PackagePlus,
  Pencil,
  Plus,
  Search,
  ShoppingCart,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { apiFetch } from "../lib/api";
import { useAuth } from "../lib/auth-context";
import {
  deleteLocalProduct,
  listLocalProducts,
  type LocalProduct,
} from "../lib/db";
import {
  enqueueOfflinePosSale,
  enqueueOfflineProductCreate,
  enqueueOfflineProductRestock,
  enqueueOfflineProductUpdate,
} from "../lib/sync";
import { ReceiptActionModal, type ReceiptPayload } from "./ReceiptActionModal";
import { PaginationBar, usePagination } from "./PaginationBar";

interface CustomCartItem {
  id: string;
  description: string;
  unitPrice: number;
  quantity: number;
}

export function PosRegister() {
  const { user, baseCurrency, isOnline, syncVersion, triggerSync, refreshLocalCounters } = useAuth();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [products, setProducts] = useState<LocalProduct[]>([]);
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [customItems, setCustomItems] = useState<CustomCartItem[]>([]);
  const [walkInName, setWalkInName] = useState("");
  const [rail, setRail] = useState<"Cash" | "Mobile Money" | "Card">("Cash");
  const [cashTendered, setCashTendered] = useState("");
  const [completing, setCompleting] = useState(false);

  // Add / Edit Product Modal
  const [prodModalOpen, setProdModalOpen] = useState(false);
  const [editingProd, setEditingProd] = useState<LocalProduct | null>(null);
  const [prodName, setProdName] = useState("");
  const [prodSku, setProdSku] = useState("");
  const [prodOrderPrice, setProdOrderPrice] = useState("");
  const [prodPrice, setProdPrice] = useState("");
  const [prodStock, setProdStock] = useState("10");
  const [bulkCalcOpen, setBulkCalcOpen] = useState(false);
  const [bulkTotalCost, setBulkTotalCost] = useState("");
  const [bulkQty, setBulkQty] = useState("");
  const [prodError, setProdError] = useState<string | null>(null);
  const [savingProd, setSavingProd] = useState(false);

  // Quick Restock Modal (+ Add Quantity)
  const [restockProd, setRestockProd] = useState<LocalProduct | null>(null);
  const [restockAddQty, setRestockAddQty] = useState("10");
  const [restocking, setRestocking] = useState(false);

  // Brief banner for restock / catalog confirmation
  const [catalogNotice, setCatalogNotice] = useState<string | null>(null);

  // Custom Sale Item Modal
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [customDesc, setCustomDesc] = useState("");
  const [customPrice, setCustomPrice] = useState("");

  // Printable / Email / WhatsApp / Offline Download Receipt Modal
  const [lastReceipt, setLastReceipt] = useState<ReceiptPayload | null>(null);

  useEffect(() => {
    listLocalProducts()
      .then((p) => {
        setProducts(p);
      })
      .catch(() => {});
  }, [syncVersion]);

  const filtered = products.filter(
    (p) =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      (p.sku || "").toLowerCase().includes(search.toLowerCase())
  );

  const productsPagination = usePagination(filtered, {
    initialPageSize: 18,
    pageSizeOptions: [18, 24, 36, 60],
    resetKey: search,
  });

  const adjustQty = (id: string, delta: number) => {
    setCart((prev) => {
      const next = (prev[id] || 0) + delta;
      if (next <= 0) {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      }
      return { ...prev, [id]: next };
    });
  };

  // Barcode scanner support: Enter on exact SKU or single match immediately adds 1 to cart
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && search.trim()) {
      const q = search.trim().toLowerCase();
      const exactSku = products.find((p) => (p.sku || "").toLowerCase() === q);
      const target = exactSku || (filtered.length === 1 ? filtered[0] : null);
      if (target) {
        adjustQty(target.id, 1);
        setSearch("");
      }
    }
  };

  const cartItems = [
    ...Object.entries(cart)
      .map(([id, qty]) => {
        const prod = products.find((p) => p.id === id);
        if (!prod) return null;
        return {
          productId: prod.id,
          description: prod.name,
          quantity: qty,
          unitPrice: Number(prod.unit_price || 0),
          costPrice: Number(prod.cost_price || 0),
          currency: baseCurrency,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x)),
    ...customItems.map((c) => ({
      productId: undefined as string | undefined,
      description: c.description,
      quantity: c.quantity,
      unitPrice: c.unitPrice,
      costPrice: 0,
      currency: baseCurrency,
    })),
  ];

  const cartTotal = cartItems.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
  const currency = baseCurrency;
  const hasCashInput = rail === "Cash" && cashTendered.trim().length > 0;
  const tenderedNum = Number(cashTendered.replace(/[^0-9.]/g, "")) || 0;
  const changeDue =
    rail === "Cash" && tenderedNum > cartTotal
      ? Number((tenderedNum - cartTotal).toFixed(2))
      : 0;
  const cashShortfall =
    hasCashInput && tenderedNum < cartTotal
      ? Number((cartTotal - tenderedNum).toFixed(2))
      : 0;
  const isExactCash = hasCashInput && Math.abs(tenderedNum - cartTotal) < 0.005;

  // Smart quick-cash denominations above or equal to current cart total
  const quickCashOptions = (() => {
    if (cartTotal <= 0) return [];
    const baseBills = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    const candidates = new Set<number>();
    for (const b of baseBills) {
      if (b > cartTotal) candidates.add(b);
    }
    const nextTen = Math.ceil(cartTotal / 10) * 10;
    const nextFifty = Math.ceil(cartTotal / 50) * 50;
    const nextHundred = Math.ceil(cartTotal / 100) * 100;
    if (nextTen > cartTotal) candidates.add(nextTen);
    if (nextFifty > cartTotal) candidates.add(nextFifty);
    if (nextHundred > cartTotal) candidates.add(nextHundred);
    return Array.from(candidates)
      .sort((a, b) => a - b)
      .slice(0, 4);
  })();

  const handleCompleteSale = async () => {
    if (cartItems.length === 0 || completing || cashShortfall > 0) return;
    setCompleting(true);
    try {
      const buyer = walkInName.trim() || "Walk-in Customer";
      const soldItems = [...cartItems];
      const recordedTendered =
        rail === "Cash" && hasCashInput && tenderedNum >= cartTotal ? tenderedNum : null;
      const recordedChange = recordedTendered !== null ? changeDue : null;
      const sale = await enqueueOfflinePosSale({
        clientName: buyer,
        currency,
        rail,
        cashTendered: recordedTendered,
        changeGiven: recordedChange,
        items: soldItems,
      });

      setCart({});
      setCustomItems([]);
      setCashTendered("");
      setWalkInName("");
      const freshProducts = await listLocalProducts().catch(() => null);
      if (freshProducts) setProducts(freshProducts);
      await refreshLocalCounters();
      if (isOnline) triggerSync().catch(() => {});

      setLastReceipt({
        receiptNumber: sale.receiptNumber,
        clientName: buyer,
        clientEmail: null,
        clientPhone: null,
        amount: sale.totalAmount,
        currency,
        rail,
        createdAt: new Date().toISOString(),
        orgName: user?.organizationName,
        cashTendered: recordedTendered,
        changeGiven: recordedChange,
        items: soldItems,
      });
    } finally {
      setCompleting(false);
    }
  };

  // F2 keyboard shortcut to complete sale rapidly at the counter
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "F2" &&
        cartItems.length > 0 &&
        cashShortfall === 0 &&
        !prodModalOpen &&
        !customModalOpen &&
        !restockProd
      ) {
        e.preventDefault();
        void handleCompleteSale();
      } else if (e.key === "F3") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartItems.length, rail, walkInName, cashShortfall, cashTendered, completing, prodModalOpen, customModalOpen, restockProd]);

  const flashCatalogNotice = (msg: string) => {
    setCatalogNotice(msg);
    setTimeout(() => setCatalogNotice(null), 3500);
  };

  const openNewProduct = () => {
    setEditingProd(null);
    setProdName("");
    setProdSku("");
    setProdOrderPrice("");
    setProdPrice("");
    setProdStock("10");
    setBulkCalcOpen(false);
    setBulkTotalCost("");
    setBulkQty("");
    setProdError(null);
    setProdModalOpen(true);
  };

  const openEditProduct = (p: LocalProduct) => {
    setEditingProd(p);
    setProdName(p.name);
    setProdSku(p.sku || "");
    setProdOrderPrice(Number(p.cost_price || 0) > 0 ? String(p.cost_price) : "");
    setProdPrice(String(p.unit_price));
    setProdStock(String(p.stock_quantity));
    setBulkCalcOpen(false);
    setBulkTotalCost("");
    setBulkQty("");
    setProdError(null);
    setProdModalOpen(true);
  };

  const openRestockModal = (p: LocalProduct) => {
    setRestockProd(p);
    setRestockAddQty("10");
  };

  const handleConfirmRestock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restockProd || restocking) return;
    const addQty = Math.round(Number(restockAddQty.replace(/[^0-9]/g, "")));
    if (!Number.isFinite(addQty) || addQty <= 0) return;

    setRestocking(true);
    try {
      const nextQty = await enqueueOfflineProductRestock(restockProd.id, addQty);
      const freshProducts = await listLocalProducts().catch(() => null);
      if (freshProducts) setProducts(freshProducts);
      await refreshLocalCounters();
      if (isOnline) triggerSync().catch(() => {});
      flashCatalogNotice(
        `Added +${addQty} stock to ${restockProd.name} (now ${
          nextQty ?? restockProd.stock_quantity + addQty
        } in stock).`
      );
      setRestockProd(null);
    } finally {
      setRestocking(false);
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setProdError(null);
    const price = Number(prodPrice.replace(/[^0-9.]/g, ""));
    const orderPrice = prodOrderPrice.trim()
      ? Number(prodOrderPrice.replace(/[^0-9.]/g, ""))
      : 0;
    const stock = Math.max(0, Math.round(Number(prodStock.replace(/[^0-9]/g, "")) || 0));
    if (!prodName.trim()) {
      setProdError("Enter a product name.");
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      setProdError("Enter a valid unit selling price greater than 0.");
      return;
    }
    if (!Number.isFinite(orderPrice) || orderPrice < 0) {
      setProdError("Order price must be 0 or greater.");
      return;
    }

    setSavingProd(true);
    try {
      if (!editingProd) {
        await enqueueOfflineProductCreate({
          name: prodName.trim(),
          sku: prodSku.trim() || undefined,
          unitPrice: price,
          costPrice: Number(orderPrice.toFixed(2)),
          currency: baseCurrency,
          stockQuantity: stock,
        });
        const freshProducts = await listLocalProducts().catch(() => null);
        if (freshProducts) setProducts(freshProducts);
        setProdModalOpen(false);
        await refreshLocalCounters();
        if (isOnline) triggerSync().catch(() => {});
        flashCatalogNotice(`Added ${prodName.trim()} (${stock} in stock).`);
        return;
      }

      // Offline-first update + atomic stock delta sync
      await enqueueOfflineProductUpdate({
        id: editingProd.id,
        name: prodName.trim(),
        sku: prodSku.trim() || null,
        unitPrice: price,
        costPrice: Number(orderPrice.toFixed(2)),
        stockQuantity: stock,
        previousStockQuantity: Number(editingProd.stock_quantity || 0),
      });
      const freshProducts = await listLocalProducts().catch(() => null);
      if (freshProducts) setProducts(freshProducts);
      setProdModalOpen(false);
      await refreshLocalCounters();
      if (isOnline) triggerSync().catch(() => {});
      flashCatalogNotice(`Updated ${prodName.trim()} (${stock} in stock).`);
    } catch (err: unknown) {
      setProdError(err instanceof Error ? err.message : "Could not save product.");
    } finally {
      setSavingProd(false);
    }
  };

  const handleDeleteProduct = async () => {
    if (!editingProd) return;
    if (!editingProd.id.startsWith("local_") && isOnline) {
      await apiFetch(`/api/products/${editingProd.id}`, { method: "DELETE" });
    }
    await deleteLocalProduct(editingProd.id);
    setProdModalOpen(false);
    await refreshLocalCounters();
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const price = Number(customPrice.replace(/[^0-9.]/g, ""));
    if (!customDesc.trim() || !Number.isFinite(price) || price <= 0) return;
    setCustomItems((prev) => [
      ...prev,
      { id: `custom_${Date.now()}`, description: customDesc.trim(), unitPrice: price, quantity: 1 },
    ]);
    setCustomDesc("");
    setCustomPrice("");
    setCustomModalOpen(false);
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* LEFT 65%: Barcode Search & Product Grid */}
      <div className="flex-1 flex flex-col min-w-0 p-5 gap-4 overflow-hidden">
        <div className="flex items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              ref={searchInputRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Scan barcode / SKU or search product name... (F3)"
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#0e1320] border border-white/10 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-yellow-400"
            />
          </div>
          <button
            onClick={() => setCustomModalOpen(true)}
            className="px-3.5 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Tag className="w-3.5 h-3.5 text-yellow-400" />
            Custom Item
          </button>
          <button
            onClick={openNewProduct}
            className="px-4 py-2.5 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        </div>

        {catalogNotice && (
          <div className="px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs font-semibold text-emerald-300 flex items-center gap-2 shrink-0">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{catalogNotice}</span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <div className="rounded-2xl bg-[#0e1320] border border-white/10 p-10 text-center text-sm text-slate-400">
              No products in local catalog yet. Click <strong>Add Product</strong> or tap{" "}
              <strong>Sync Now</strong> in the top bar.
            </div>
          ) : (
            <div className="grid grid-cols-2 xl:grid-cols-3 gap-3">
              {productsPagination.pageItems.map((item) => {
                const qty = cart[item.id] || 0;
                const isLow =
                  item.track_inventory === 1 && item.stock_quantity <= item.low_stock_threshold;
                return (
                  <div
                    key={item.id}
                    onClick={() => adjustQty(item.id, 1)}
                    className={`rounded-2xl p-4 border transition cursor-pointer flex flex-col justify-between gap-3 ${
                      qty > 0
                        ? "bg-yellow-400/10 border-yellow-400/50"
                        : "bg-[#0e1320] border-white/10 hover:border-white/25"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{item.name}</p>
                        {item.sku && (
                          <p className="text-[11px] font-mono text-slate-400 mt-0.5">{item.sku}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openRestockModal(item);
                          }}
                          title="Add stock quantity"
                          className="px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <PackagePlus className="w-3 h-3" />
                          <span>+ Stock</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditProduct(item);
                          }}
                          title="Edit product"
                          className="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-base font-extrabold text-yellow-400">
                          {baseCurrency} {Number(item.unit_price).toLocaleString()}
                        </p>
                        <p
                          className={`text-[11px] font-semibold ${
                            item.track_inventory && item.stock_quantity <= 0
                              ? "text-red-400"
                              : isLow
                              ? "text-amber-400"
                              : "text-emerald-400"
                          }`}
                        >
                          {item.track_inventory
                            ? item.stock_quantity <= 0
                              ? "Out of stock (0)"
                              : `${item.stock_quantity} in stock`
                            : "Service"}
                        </p>
                      </div>
                      {qty > 0 && (
                        <span className="px-2.5 py-1 rounded-full bg-yellow-400 text-slate-950 text-xs font-black">
                          ×{qty}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <PaginationBar
          currentPage={productsPagination.currentPage}
          totalPages={productsPagination.totalPages}
          totalItems={productsPagination.totalItems}
          pageSize={productsPagination.pageSize}
          pageSizeOptions={productsPagination.pageSizeOptions}
          startIndex={productsPagination.startIndex}
          endIndex={productsPagination.endIndex}
          onPageChange={productsPagination.setPage}
          onPageSizeChange={productsPagination.setPageSize}
          itemLabel="products"
          className="shrink-0"
        />
      </div>

      {/* RIGHT 35%: Always-Visible Counter Cart & Checkout */}
      <div className="w-[380px] xl:w-[420px] shrink-0 bg-[#0b0f1a] border-l border-white/10 flex flex-col">
        <div className="p-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShoppingCart className="w-4 h-4 text-yellow-400" />
            <h2 className="text-sm font-extrabold text-white">Current Sale</h2>
          </div>
          {cartItems.length > 0 && (
            <button
              onClick={() => {
                setCart({});
                setCustomItems([]);
              }}
              className="text-xs text-red-400 hover:underline font-semibold cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        {/* Cart Lines */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {cartItems.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-slate-500 text-xs gap-2">
              <ShoppingCart className="w-8 h-8 opacity-30" />
              <p>Click products or scan a barcode to start a sale</p>
            </div>
          ) : (
            cartItems.map((ci, idx) => (
              <div
                key={`${ci.description}-${idx}`}
                className="rounded-xl bg-white/5 border border-white/10 p-3 flex items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-white truncate">{ci.description}</p>
                  <p className="text-[11px] text-slate-400">
                    {ci.currency} {ci.unitPrice.toLocaleString()} each
                  </p>
                </div>
                {ci.productId ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => adjustQty(ci.productId!, -1)}
                      className="w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                    >
                      <Minus className="w-3 h-3 text-white" />
                    </button>
                    <span className="text-xs font-extrabold w-5 text-center">{ci.quantity}</span>
                    <button
                      onClick={() => adjustQty(ci.productId!, 1)}
                      className="w-6 h-6 rounded-full bg-yellow-400 text-slate-950 flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <span className="text-xs font-bold text-slate-300">×{ci.quantity}</span>
                )}
                <p className="text-xs font-extrabold text-yellow-400 w-20 text-right">
                  {ci.currency} {(ci.quantity * ci.unitPrice).toLocaleString()}
                </p>
              </div>
            ))
          )}
        </div>

        {/* Checkout Controls */}
        <div className="p-4 border-t border-white/10 space-y-3 bg-[#0e1320]">
          <div className="grid grid-cols-3 gap-1.5">
            {(["Cash", "Mobile Money", "Card"] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRail(r)}
                className={`py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                  rail === r
                    ? "bg-yellow-400 text-slate-950 border-yellow-400"
                    : "bg-white/5 text-slate-300 border-white/10 hover:border-white/25"
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-2 rounded-xl bg-yellow-400/15 border border-yellow-400/35 text-[11px] font-extrabold text-yellow-300 whitespace-nowrap">
                Walk-in POS
              </span>
              <input
                value={walkInName}
                onChange={(e) => setWalkInName(e.target.value)}
                placeholder="Walk-in Customer (optional name)"
                className="flex-1 px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-yellow-400"
              />
            </div>

            {rail === "Cash" && cartTotal > 0 && (
              <div className="space-y-2 pt-0.5">
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={cashTendered}
                    onChange={(e) => setCashTendered(e.target.value)}
                    placeholder={`Customer paid (${currency})`}
                    className={`flex-1 px-3 py-2 rounded-xl bg-white/5 border text-xs text-white placeholder:text-slate-500 focus:outline-none ${
                      cashShortfall > 0
                        ? "border-red-400/60 focus:border-red-400"
                        : changeDue > 0 || isExactCash
                        ? "border-emerald-400/50 focus:border-emerald-400"
                        : "border-white/10 focus:border-yellow-400"
                    }`}
                  />
                  {hasCashInput && (
                    <button
                      type="button"
                      onClick={() => setCashTendered("")}
                      className="px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-slate-300 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {/* Quick Cash Tender Buttons */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCashTendered(String(cartTotal))}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                      isExactCash
                        ? "bg-emerald-400 text-slate-950 border-emerald-400"
                        : "bg-white/5 hover:bg-white/10 text-slate-200 border-white/10"
                    }`}
                  >
                    Exact ({currency} {cartTotal.toLocaleString()})
                  </button>
                  {quickCashOptions.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setCashTendered(String(amt))}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold cursor-pointer ${
                        tenderedNum === amt
                          ? "bg-yellow-400 text-slate-950 border-yellow-400"
                          : "bg-white/5 hover:bg-white/10 text-slate-200 border-white/10"
                      }`}
                    >
                      {currency} {amt.toLocaleString()}
                    </button>
                  ))}
                </div>

                {/* Prominent Change / Shortfall Indicator */}
                {changeDue > 0 && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                      Change to Give Back
                    </span>
                    <span className="text-base font-black text-emerald-300 font-mono">
                      {currency} {changeDue.toLocaleString()}
                    </span>
                  </div>
                )}

                {isExactCash && (
                  <div className="px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-bold text-emerald-300 flex items-center justify-between">
                    <span>Exact cash received</span>
                    <span>No change due</span>
                  </div>
                )}

                {cashShortfall > 0 && (
                  <div className="px-3.5 py-2 rounded-xl bg-red-500/15 border border-red-400/40 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-red-300">
                      Customer short by
                    </span>
                    <span className="text-sm font-black text-red-300 font-mono">
                      {currency} {cashShortfall.toLocaleString()}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-slate-400 font-semibold">Total Due</span>
            <span className="text-xl font-black text-white">
              {currency} {cartTotal.toLocaleString()}
            </span>
          </div>

          <button
            onClick={handleCompleteSale}
            disabled={cartItems.length === 0 || completing || cashShortfall > 0}
            className="w-full py-3.5 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-black text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-45"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>
              {completing
                ? "Saving Sale..."
                : cashShortfall > 0
                ? `Collect ${currency} ${cashShortfall.toLocaleString()} More`
                : "Complete Sale (F2)"}
            </span>
          </button>
        </div>
      </div>

      {/* Add / Edit Product Modal */}
      {prodModalOpen && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProduct}
            className="w-full max-w-md rounded-3xl bg-[#0e1320] border border-white/10 p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-white">
                {editingProd ? "Edit Product & Stock" : "Add Product (Offline-Ready)"}
              </h3>
              <button
                type="button"
                onClick={() => setProdModalOpen(false)}
                className="p-1.5 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {prodError && (
              <div className="px-3 py-2 rounded-xl bg-red-500/15 border border-red-500/30 text-xs font-semibold text-red-300">
                {prodError}
              </div>
            )}
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase text-slate-400">Product Name *</label>
              <input
                value={prodName}
                onChange={(e) => setProdName(e.target.value)}
                placeholder="e.g. Mineral Water 500ml"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-yellow-400"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase text-slate-400">
                Barcode / SKU (optional)
              </label>
              <input
                value={prodSku}
                onChange={(e) => setProdSku(e.target.value)}
                placeholder="Scan or type barcode"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-yellow-400"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-bold uppercase text-slate-400">
                  Order Price ({baseCurrency})
                </label>
                <input
                  value={prodOrderPrice}
                  onChange={(e) => setProdOrderPrice(e.target.value)}
                  placeholder="Buying cost / unit"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-yellow-400"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-bold uppercase text-slate-400">
                  Unit Price ({baseCurrency}) *
                </label>
                <input
                  value={prodPrice}
                  onChange={(e) => setProdPrice(e.target.value)}
                  placeholder="Selling price / unit"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-yellow-400"
                />
              </div>
            </div>

            {/* Live Unit Profit / Margin preview */}
            {(() => {
              const unitNum = Number(prodPrice.replace(/[^0-9.]/g, "")) || 0;
              const orderNum = Number(prodOrderPrice.replace(/[^0-9.]/g, "")) || 0;
              if (unitNum <= 0 || orderNum <= 0) return null;
              const profit = Number((unitNum - orderNum).toFixed(2));
              const marginPct = unitNum > 0 ? Math.round((profit / unitNum) * 1000) / 10 : 0;
              const isLoss = profit < 0;
              return (
                <div
                  className={`px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
                    isLoss
                      ? "bg-red-500/15 border-red-500/35 text-red-300"
                      : "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                  }`}
                >
                  <span>
                    {isLoss ? "Selling below order price!" : "Profit per Unit"}
                  </span>
                  <span className="font-mono font-extrabold">
                    {profit >= 0 ? "+" : "-"}
                    {baseCurrency} {Math.abs(profit).toLocaleString()} ({marginPct}%)
                  </span>
                </div>
              );
            })()}

            {/* Optional Bulk / Carton Order Price Calculator */}
            <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-3 space-y-2.5">
              <button
                type="button"
                onClick={() => setBulkCalcOpen((v) => !v)}
                className="w-full flex items-center justify-between text-[11px] font-bold text-slate-300 hover:text-yellow-300 cursor-pointer"
              >
                <span>Bought in bulk / carton? Calculate unit order price</span>
                <span className="text-yellow-400">{bulkCalcOpen ? "Hide" : "Calculator"}</span>
              </button>
              {bulkCalcOpen && (
                <div className="space-y-2 pt-1">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      value={bulkTotalCost}
                      onChange={(e) => setBulkTotalCost(e.target.value)}
                      placeholder={`Total order (${baseCurrency})`}
                      className="px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-yellow-400"
                    />
                    <input
                      type="number"
                      min={1}
                      value={bulkQty}
                      onChange={(e) => setBulkQty(e.target.value)}
                      placeholder="Units in order"
                      className="px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-yellow-400"
                    />
                  </div>
                  {(() => {
                    const tot = Number(bulkTotalCost.replace(/[^0-9.]/g, "")) || 0;
                    const q = Math.round(Number(bulkQty.replace(/[^0-9]/g, "")) || 0);
                    const perUnit = tot > 0 && q > 0 ? Number((tot / q).toFixed(2)) : 0;
                    return (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-400">
                          {perUnit > 0 ? (
                            <>
                              Unit Order Price:{" "}
                              <strong className="text-white font-mono">
                                {baseCurrency} {perUnit.toLocaleString()}
                              </strong>
                            </>
                          ) : (
                            "Enter total cost & quantity"
                          )}
                        </span>
                        <button
                          type="button"
                          disabled={perUnit <= 0}
                          onClick={() => {
                            if (perUnit <= 0) return;
                            setProdOrderPrice(String(perUnit));
                            if (!editingProd && q > 0) {
                              setProdStock(String(q));
                            }
                            setBulkCalcOpen(false);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-yellow-400/20 hover:bg-yellow-400/30 border border-yellow-400/40 text-yellow-300 font-bold text-[11px] cursor-pointer disabled:opacity-40"
                        >
                          Apply{!editingProd && q > 0 ? ` (+${q} stock)` : ""}
                        </button>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase text-slate-400">
                Stock Quantity
              </label>
              <input
                type="number"
                min={0}
                value={prodStock}
                onChange={(e) => setProdStock(e.target.value)}
                placeholder="0"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-yellow-400"
              />
            </div>

            {/* Quick +Qty Stock Adder inside Edit/Add modal */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase text-slate-400">Quick Add Quantity</p>
              <div className="flex flex-wrap gap-1.5">
                {[1, 5, 10, 25, 50, 100].map((inc) => (
                  <button
                    key={inc}
                    type="button"
                    onClick={() => {
                      const curr = Math.max(0, Math.round(Number(prodStock) || 0));
                      setProdStock(String(curr + inc));
                    }}
                    className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-bold cursor-pointer"
                  >
                    +{inc}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={savingProd}
              className="w-full py-2.5 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-sm cursor-pointer disabled:opacity-60"
            >
              {savingProd ? "Saving..." : editingProd ? "Save Changes" : "Save Product"}
            </button>
            {editingProd && (
              <button
                type="button"
                onClick={handleDeleteProduct}
                className="w-full py-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete Product
              </button>
            )}
          </form>
        </div>
      )}

      {/* Quick Restock (+ Add Stock Quantity) Modal */}
      {restockProd && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmRestock}
            className="w-full max-w-sm rounded-3xl bg-[#0e1320] border border-white/10 p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <PackagePlus className="w-4 h-4 text-emerald-400" />
                <h3 className="text-base font-extrabold text-white">Add Stock Quantity</h3>
              </div>
              <button
                type="button"
                onClick={() => setRestockProd(null)}
                className="p-1.5 rounded-full bg-white/5 hover:bg-white/10 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-white/5 border border-white/10 p-3.5 flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate">{restockProd.name}</p>
                <p className="text-xs text-slate-400">
                  Current stock:{" "}
                  <strong className="text-white">{restockProd.stock_quantity}</strong>
                </p>
              </div>
              <div className="text-right shrink-0 pl-3">
                <p className="text-[10px] uppercase font-bold text-slate-400">New Total</p>
                <p className="text-lg font-black text-emerald-400">
                  {restockProd.stock_quantity +
                    Math.max(0, Math.round(Number(restockAddQty.replace(/[^0-9]/g, "")) || 0))}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-bold uppercase text-slate-400">
                Quantity to Add
              </label>
              <input
                type="number"
                min={1}
                autoFocus
                value={restockAddQty}
                onChange={(e) => setRestockAddQty(e.target.value)}
                placeholder="Enter quantity to add"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white focus:outline-none focus:border-emerald-400"
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {[1, 5, 10, 25, 50, 100].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setRestockAddQty(String(q))}
                    className={`px-2.5 py-1 rounded-lg border text-xs font-bold cursor-pointer ${
                      restockAddQty === String(q)
                        ? "bg-emerald-400 text-slate-950 border-emerald-400"
                        : "bg-white/5 hover:bg-white/10 text-slate-200 border-white/10"
                    }`}
                  >
                    +{q}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={
                restocking ||
                Math.round(Number(restockAddQty.replace(/[^0-9]/g, "")) || 0) <= 0
              }
              className="w-full py-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-extrabold text-sm cursor-pointer disabled:opacity-50"
            >
              {restocking ? "Updating Stock..." : "Add Stock"}
            </button>
          </form>
        </div>
      )}

      {/* Custom One-Off Sale Item Modal */}
      {customModalOpen && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleAddCustom}
            className="w-full max-w-sm rounded-3xl bg-[#0e1320] border border-white/10 p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-white">Add Custom Item</h3>
              <button
                type="button"
                onClick={() => setCustomModalOpen(false)}
                className="p-1.5 rounded-full bg-white/5 text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              value={customDesc}
              onChange={(e) => setCustomDesc(e.target.value)}
              placeholder="Description *"
              className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
            />
            <input
              value={customPrice}
              onChange={(e) => setCustomPrice(e.target.value)}
              placeholder={`Price (${currency}) *`}
              className="w-full px-3.5 py-2.5 rounded-xl bg-white/5 border border-white/10 text-sm text-white"
            />
            <button
              type="submit"
              className="w-full py-2.5 rounded-xl bg-yellow-400 text-slate-950 font-extrabold text-sm cursor-pointer"
            >
              Add to Sale
            </button>
          </form>
        </div>
      )}

      {/* Printable / Offline Download / Email / WhatsApp Receipt Modal */}
      {lastReceipt && (
        <ReceiptActionModal
          receipt={lastReceipt}
          isOnline={isOnline}
          onClose={() => setLastReceipt(null)}
          closeLabel="Start Next Sale"
        />
      )}
    </div>
  );
}
