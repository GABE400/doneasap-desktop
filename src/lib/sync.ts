import { apiFetch } from "./api";
import {
  addPendingMutation,
  adjustLocalProductStock,
  clearLocalClients,
  countPendingMutations,
  decrementLocalProductStock,
  deleteLocalReceipt,
  deleteLocalShopExpense,
  getSyncMeta,
  listLocalProducts,
  listLocalReceipts,
  listPendingMutations,
  markShopExpenseSynced,
  purgeNonPosLocalReceipts,
  removePendingMutation,
  setSyncMeta,
  updateLocalProductFields,
  upsertLocalProduct,
  upsertLocalReceipt,
  upsertShopExpense,
  type LocalShopExpense,
} from "./db";

function isPosWalkInReceipt(r: Record<string, any>): boolean {
  const explicit = String(r.sale_channel || r.saleChannel || "")
    .trim()
    .toLowerCase();
  if (explicit === "pos") return true;
  if (explicit === "crm") return false;

  // Invoice settlement receipts belong to CRM customers, never Desktop POS
  if (r.invoice_id || r.invoiceId) return false;

  const notes = String(r.notes || "");
  const clientName = String(r.client_name || r.clientName || "").trim();
  const rail = String(r.rail || "");

  if (
    /counter\s*\/?\s*walk-?in|counter\s+sale|pos\s+sale|quick\s+sale|desktop\s+pos|mobile\s+pos/i.test(
      notes
    )
  ) {
    return true;
  }

  if (/^walk-?in(\s+customer)?$/i.test(clientName)) {
    return true;
  }

  if (!(r.client_id || r.clientId) && /\b(cash|pos|mobile\s+money)\b/i.test(rail)) {
    return true;
  }

  return false;
}

function generateUuid(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export interface SyncRunSummary {
  pushed: number;
  pulledProducts: number;
  pulledReceipts: number;
  pendingRemaining: number;
  lastSyncedAt: string | null;
  error?: string;
}

export async function enqueueOfflinePosSale(input: {
  clientName: string;
  currency: string;
  rail: string;
  cashTendered?: number | null;
  changeGiven?: number | null;
  items: Array<{
    productId?: string;
    description: string;
    quantity: number;
    unitPrice: number;
    costPrice?: number;
  }>;
}): Promise<{ mutationId: string; localReceiptId: string; receiptNumber: string; totalAmount: number }> {
  const mutationId = `mut_pos_${generateUuid()}`;
  const localReceiptId = `local_rcp_${generateUuid()}`;
  const receiptNumber = `RCP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
  const totalAmount = input.items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
  const now = new Date().toISOString();
  const cleanCurrency = input.currency.toUpperCase();
  const hasCashTendered =
    typeof input.cashTendered === "number" &&
    Number.isFinite(input.cashTendered) &&
    input.cashTendered > 0;
  const cleanChange =
    typeof input.changeGiven === "number" &&
    Number.isFinite(input.changeGiven) &&
    input.changeGiven > 0
      ? Number(input.changeGiven.toFixed(2))
      : 0;

  await upsertLocalReceipt({
    id: localReceiptId,
    receipt_number: receiptNumber,
    client_name: input.clientName || "Walk-in Customer",
    amount: totalAmount,
    currency: cleanCurrency,
    rail: input.rail || "Cash",
    status: "PAID",
    sale_channel: "pos",
    items_json: JSON.stringify(input.items),
    cash_tendered: hasCashTendered ? Number(input.cashTendered!.toFixed(2)) : null,
    change_given: hasCashTendered ? cleanChange : null,
    created_at: now,
  });

  for (const item of input.items) {
    if (item.productId) {
      await decrementLocalProductStock(item.productId, item.quantity);
    }
  }

  const cashNoteSuffix = hasCashTendered
    ? ` · Cash Paid: ${cleanCurrency} ${input.cashTendered!.toLocaleString()}${
        cleanChange > 0 ? ` · Change: ${cleanCurrency} ${cleanChange.toLocaleString()}` : ""
      }`
    : "";

  await addPendingMutation({
    client_mutation_id: mutationId,
    entity: "pos_sale",
    operation: "create",
    payload_json: JSON.stringify({
      receiptNumber,
      clientName: input.clientName || "Walk-in Customer",
      amount: totalAmount,
      currency: cleanCurrency,
      rail: input.rail || "Cash",
      saleChannel: "pos",
      notes: `Counter / Walk-in Sale (Desktop POS)${cashNoteSuffix}`,
      items: input.items,
      localTempId: localReceiptId,
    }),
    created_at: now,
    last_error: null,
  });

  return { mutationId, localReceiptId, receiptNumber, totalAmount };
}

export async function enqueueOfflineProductCreate(input: {
  name: string;
  sku?: string;
  unitPrice: number;
  costPrice?: number;
  currency: string;
  stockQuantity: number;
  category?: string;
}): Promise<string> {
  const mutationId = `mut_prd_${generateUuid()}`;
  const prodId = `PRD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const now = new Date().toISOString();
  const cleanCost = Math.max(0, Number(input.costPrice || 0));

  await upsertLocalProduct({
    id: prodId,
    sku: input.sku?.trim() || null,
    name: input.name.trim(),
    category: input.category?.trim() || "General",
    unit_price: Number(input.unitPrice || 0),
    cost_price: cleanCost,
    currency: input.currency.toUpperCase(),
    track_inventory: 1,
    stock_quantity: Math.max(0, Math.round(Number(input.stockQuantity || 0))),
    low_stock_threshold: 5,
    unit_label: "unit",
    updated_at: now,
  });

  await addPendingMutation({
    client_mutation_id: mutationId,
    entity: "products",
    operation: "create",
    payload_json: JSON.stringify({
      id: prodId,
      name: input.name.trim(),
      sku: input.sku?.trim() || undefined,
      category: input.category?.trim() || "General",
      unitPrice: Number(input.unitPrice || 0),
      costPrice: cleanCost,
      currency: input.currency.toUpperCase(),
      trackInventory: true,
      stockQuantity: Math.max(0, Math.round(Number(input.stockQuantity || 0))),
    }),
    created_at: now,
    last_error: null,
  });

  return prodId;
}

export async function enqueueOfflineProductRestock(
  productId: string,
  addQty: number
): Promise<number | null> {
  const delta = Math.round(Number(addQty || 0));
  if (!productId || !Number.isFinite(delta) || delta === 0) return null;

  const updated = await adjustLocalProductStock(productId, delta);
  const now = new Date().toISOString();
  const mutationId = `mut_stk_${generateUuid()}`;

  await addPendingMutation({
    client_mutation_id: mutationId,
    entity: "products",
    operation: "stock_delta",
    payload_json: JSON.stringify({
      id: productId,
      delta,
    }),
    created_at: now,
    last_error: null,
  });

  return updated ? updated.stock_quantity : null;
}

export async function enqueueOfflineProductUpdate(input: {
  id: string;
  name: string;
  sku?: string | null;
  unitPrice: number;
  costPrice?: number;
  stockQuantity: number;
  previousStockQuantity: number;
}): Promise<void> {
  const now = new Date().toISOString();
  const cleanStock = Math.max(0, Math.round(Number(input.stockQuantity || 0)));
  const cleanPrev = Math.max(0, Math.round(Number(input.previousStockQuantity || 0)));
  const cleanCost = Math.max(0, Number(input.costPrice || 0));
  const delta = cleanStock - cleanPrev;

  await updateLocalProductFields(input.id, {
    name: input.name.trim(),
    sku: input.sku?.trim() || null,
    unit_price: Number(input.unitPrice || 0),
    cost_price: cleanCost,
    stock_quantity: cleanStock,
    track_inventory: 1,
  });

  await addPendingMutation({
    client_mutation_id: `mut_prdupd_${generateUuid()}`,
    entity: "products",
    operation: "update",
    payload_json: JSON.stringify({
      id: input.id,
      name: input.name.trim(),
      sku: input.sku?.trim() || null,
      unitPrice: Number(input.unitPrice || 0),
      costPrice: cleanCost,
      trackInventory: true,
      // Only send absolute stockQuantity if there's no relative delta; otherwise stock_delta below handles it atomically
      ...(delta === 0 ? { stockQuantity: cleanStock } : {}),
    }),
    created_at: now,
    last_error: null,
  });

  if (delta !== 0) {
    await addPendingMutation({
      client_mutation_id: `mut_stk_${generateUuid()}`,
      entity: "products",
      operation: "stock_delta",
      payload_json: JSON.stringify({
        id: input.id,
        delta,
      }),
      created_at: new Date(Date.now() + 1).toISOString(),
      last_error: null,
    });
  }
}

export async function enqueueOfflineShopExpense(input: {
  vendor: string;
  category: string;
  amount: number;
  currency: string;
  paidFromTill: boolean;
  shiftId?: string | null;
  notes?: string;
}): Promise<LocalShopExpense> {
  const localId = `local_exp_${generateUuid()}`;
  const mutationId = `mut_exp_${generateUuid()}`;
  const now = new Date().toISOString();
  const cleanCurrency = input.currency.toUpperCase();
  const cleanAmount = Number(Number(input.amount || 0).toFixed(2));
  const cleanNotes = [
    input.paidFromTill ? "Paid from Shop POS Cash Till" : "Shop Counter Expense (Desktop POS)",
    input.notes?.trim() || "",
  ]
    .filter(Boolean)
    .join(" · ");

  const record: LocalShopExpense = {
    id: localId,
    server_id: null,
    shift_id: input.shiftId || null,
    vendor: input.vendor.trim(),
    category: input.category.trim() || "shop_supplies",
    amount: cleanAmount,
    currency: cleanCurrency,
    paid_from_till: input.paidFromTill ? 1 : 0,
    notes: input.notes?.trim() || null,
    synced: 0,
    created_at: now,
  };

  await upsertShopExpense(record);

  await addPendingMutation({
    client_mutation_id: mutationId,
    entity: "expenses",
    operation: "create",
    payload_json: JSON.stringify({
      localTempId: localId,
      vendor: record.vendor,
      category: record.category,
      amount: cleanAmount,
      currency: cleanCurrency,
      vault: input.paidFromTill ? "Shop POS Cash Till" : "Operating Vault",
      date: now.slice(0, 10),
      deductible: true,
      receiptStatus: "Logged at POS",
      notes: cleanNotes,
    }),
    created_at: now,
    last_error: null,
  });

  return record;
}

export async function enqueueOfflineShopExpenseDelete(exp: LocalShopExpense): Promise<void> {
  await deleteLocalShopExpense(exp.id);
  if (exp.server_id) {
    await addPendingMutation({
      client_mutation_id: `mut_expdel_${generateUuid()}`,
      entity: "expenses",
      operation: "delete",
      payload_json: JSON.stringify({ id: exp.server_id }),
      created_at: new Date().toISOString(),
      last_error: null,
    });
  }
}

export async function syncWithServer(): Promise<SyncRunSummary> {
  let pushed = 0;
  const pending = await listPendingMutations(50);

  if (pending.length > 0) {
    const pushRes = await apiFetch<{
      serverTime: string;
      results: Array<{
        clientMutationId: string;
        status: "applied" | "duplicate_skipped" | "error";
        serverId?: string | null;
        error?: string;
      }>;
    }>("/api/sync/push", {
      method: "POST",
      body: JSON.stringify({
        mutations: pending.map((m) => ({
          clientMutationId: m.client_mutation_id,
          entity: m.entity,
          operation: m.operation,
          payload: JSON.parse(m.payload_json),
        })),
      }),
    });

    if (!pushRes.ok) {
      return {
        pushed: 0,
        pulledProducts: 0,
        pulledReceipts: 0,
        pendingRemaining: await countPendingMutations(),
        lastSyncedAt: await getSyncMeta("last_synced_at"),
        error: pushRes.error || "Could not push offline sales",
      };
    }

    for (const r of pushRes.data.results || []) {
      const orig = pending.find((p) => p.client_mutation_id === r.clientMutationId);
      if (r.status === "applied" || r.status === "duplicate_skipped") {
        pushed += 1;
        if (orig && orig.entity === "pos_sale") {
          try {
            const payload = JSON.parse(orig.payload_json);
            if (typeof payload.localTempId === "string" && payload.localTempId.startsWith("local_")) {
              await deleteLocalReceipt(payload.localTempId);
            }
          } catch {
            // ignore
          }
        } else if (orig && orig.entity === "expenses" && orig.operation === "create") {
          try {
            const payload = JSON.parse(orig.payload_json);
            if (typeof payload.localTempId === "string") {
              await markShopExpenseSynced(payload.localTempId, r.serverId || null);
            }
          } catch {
            // ignore
          }
        }
        await removePendingMutation(r.clientMutationId);
      }
    }
  }

  const lastPullAt = await getSyncMeta("last_synced_at");
  // If local SQLite has no cached products or receipts yet, force a full pull (ignore `since`)
  const [existingProducts, existingReceipts] = await Promise.all([
    listLocalProducts().catch(() => []),
    listLocalReceipts(1).catch(() => []),
  ]);
  const shouldForceFullPull = existingProducts.length === 0 && existingReceipts.length === 0;
  const pullPath =
    lastPullAt && !shouldForceFullPull
      ? `/api/sync/pull?since=${encodeURIComponent(lastPullAt)}`
      : "/api/sync/pull";

  const pullRes = await apiFetch<{
    serverTime: string;
    organization?: { currency?: string | null; name?: string | null };
    data?: {
      clients?: any[];
      products?: any[];
      receipts?: any[];
    };
    clients?: any[];
    products?: any[];
    receipts?: any[];
  }>(pullPath);

  if (!pullRes.ok) {
    return {
      pushed,
      pulledProducts: 0,
      pulledReceipts: 0,
      pendingRemaining: await countPendingMutations(),
      lastSyncedAt: lastPullAt,
      error: pullRes.error || "Pull failed",
    };
  }

  // /api/sync/pull returns records nested under `data: { products, clients, receipts }`
  // Desktop app is strictly Shop POS Walk-in only — never cache CRM clients or CRM invoice receipts
  const pullPayload = pullRes.data.data || pullRes.data;
  const pulledProducts = pullPayload.products || [];
  const pulledReceipts = (pullPayload.receipts || []).filter((r: Record<string, any>) =>
    isPosWalkInReceipt(r)
  );

  // Clear any previously cached CRM clients from earlier desktop versions
  await clearLocalClients().catch(() => {});

  if (pullRes.data.organization?.currency) {
    await setSyncMeta("base_currency", String(pullRes.data.organization.currency).toUpperCase()).catch(
      () => {}
    );
  }

  // Protect any still-pending local mutations from being overwritten by older server values
  const remainingPending = await listPendingMutations(200);
  const pendingStockDeltaByProduct = new Map<string, number>();
  const pendingEditedProductIds = new Set<string>();

  for (const m of remainingPending) {
    try {
      const payload = JSON.parse(m.payload_json);
      if (m.entity === "pos_sale" && m.operation === "create" && Array.isArray(payload.items)) {
        for (const it of payload.items) {
          const pid = String(it?.productId || it?.product_id || "").trim();
          const qty = Math.abs(Math.round(Number(it?.quantity ?? it?.qty ?? 0)));
          if (pid && qty > 0) {
            pendingStockDeltaByProduct.set(pid, (pendingStockDeltaByProduct.get(pid) || 0) - qty);
          }
        }
      } else if (m.entity === "products" && m.operation === "stock_delta") {
        const pid = String(payload?.id || "").trim();
        const delta = Math.round(Number(payload?.delta ?? 0));
        if (pid && Number.isFinite(delta) && delta !== 0) {
          pendingStockDeltaByProduct.set(pid, (pendingStockDeltaByProduct.get(pid) || 0) + delta);
        }
      } else if (
        m.entity === "products" &&
        (m.operation === "create" || m.operation === "update")
      ) {
        const pid = String(payload?.id || "").trim();
        if (pid) pendingEditedProductIds.add(pid);
      }
    } catch {
      // ignore malformed pending mutation JSON
    }
  }

  for (const p of pulledProducts) {
    const pid = String(p.id);
    if (pendingEditedProductIds.has(pid)) {
      continue;
    }
    const serverStock = Number(p.stock_quantity ?? p.stockQuantity ?? 0);
    const pendingDelta = pendingStockDeltaByProduct.get(pid) || 0;
    const effectiveStock = Math.max(0, serverStock + pendingDelta);
    const trackInv =
      p.track_inventory === false || p.track_inventory === 0 || p.trackInventory === false ? 0 : 1;

    await upsertLocalProduct({
      id: pid,
      sku: p.sku || null,
      name: p.name || "Product",
      category: p.category || "General",
      unit_price: Number(p.unit_price ?? p.unitPrice ?? 0),
      cost_price: Number(p.cost_price ?? p.costPrice ?? 0),
      currency: String(p.currency || "USD").toUpperCase(),
      track_inventory: trackInv,
      stock_quantity: effectiveStock,
      low_stock_threshold: Number(p.low_stock_threshold ?? p.lowStockThreshold ?? 5),
      unit_label: p.unit_label || "unit",
      updated_at: p.updated_at || new Date().toISOString(),
    });
  }

  const posIds = new Set<string>();
  for (const r of pulledReceipts) {
    const id = String(r.id);
    posIds.add(id);
    const notesStr = typeof r.notes === "string" ? r.notes : "";
    const cashMatch = notesStr.match(/Cash Paid:\s*[A-Z]{2,5}\s*([\d,]+(?:\.\d+)?)/i);
    const changeMatch = notesStr.match(/Change:\s*[A-Z]{2,5}\s*([\d,]+(?:\.\d+)?)/i);
    const parsedCash = cashMatch ? Number(cashMatch[1].replace(/,/g, "")) : null;
    const parsedChange = changeMatch ? Number(changeMatch[1].replace(/,/g, "")) : null;
    await upsertLocalReceipt({
      id,
      receipt_number: r.receipt_number || r.receiptNumber || "RCP",
      client_name: r.client_name || r.clientName || "Walk-in Customer",
      amount: Number(r.amount || 0),
      currency: String(r.currency || "USD").toUpperCase(),
      rail: r.rail || "Cash / POS",
      status: r.status || "PAID",
      sale_channel: "pos",
      items_json: typeof r.items === "string" ? r.items : JSON.stringify(r.items || []),
      cash_tendered: parsedCash !== null && Number.isFinite(parsedCash) ? parsedCash : null,
      change_given:
        parsedChange !== null && Number.isFinite(parsedChange)
          ? parsedChange
          : parsedCash !== null && Number.isFinite(parsedCash)
          ? Math.max(0, Number((parsedCash - Number(r.amount || 0)).toFixed(2)))
          : null,
      created_at: r.created_at || new Date().toISOString(),
    });
  }

  // On a full pull, remove any old CRM receipts that may have been cached before this update
  if (shouldForceFullPull || !lastPullAt) {
    await purgeNonPosLocalReceipts(posIds).catch(() => {});
  } else {
    await purgeNonPosLocalReceipts().catch(() => {});
  }

  const serverTime = pullRes.data.serverTime || new Date().toISOString();
  await setSyncMeta("last_synced_at", serverTime);

  return {
    pushed,
    pulledProducts: pulledProducts.length,
    pulledReceipts: pulledReceipts.length,
    pendingRemaining: await countPendingMutations(),
    lastSyncedAt: serverTime,
  };
}
