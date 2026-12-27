import { apiFetch } from "./api";
import {
  addPendingMutation,
  clearLocalClients,
  countPendingMutations,
  decrementLocalProductStock,
  deleteLocalReceipt,
  getSyncMeta,
  listLocalProducts,
  listLocalReceipts,
  listPendingMutations,
  purgeNonPosLocalReceipts,
  removePendingMutation,
  setSyncMeta,
  upsertLocalProduct,
  upsertLocalReceipt,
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
  items: Array<{ productId?: string; description: string; quantity: number; unitPrice: number }>;
}): Promise<{ mutationId: string; localReceiptId: string; receiptNumber: string; totalAmount: number }> {
  const mutationId = `mut_pos_${generateUuid()}`;
  const localReceiptId = `local_rcp_${generateUuid()}`;
  const receiptNumber = `RCP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
  const totalAmount = input.items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
  const now = new Date().toISOString();

  await upsertLocalReceipt({
    id: localReceiptId,
    receipt_number: receiptNumber,
    client_name: input.clientName || "Walk-in Customer",
    amount: totalAmount,
    currency: input.currency.toUpperCase(),
    rail: input.rail || "Cash",
    status: "PAID",
    sale_channel: "pos",
    items_json: JSON.stringify(input.items),
    created_at: now,
  });

  for (const item of input.items) {
    if (item.productId) {
      await decrementLocalProductStock(item.productId, item.quantity);
    }
  }

  await addPendingMutation({
    client_mutation_id: mutationId,
    entity: "pos_sale",
    operation: "create",
    payload_json: JSON.stringify({
      receiptNumber,
      clientName: input.clientName || "Walk-in Customer",
      amount: totalAmount,
      currency: input.currency.toUpperCase(),
      rail: input.rail || "Cash",
      saleChannel: "pos",
      notes: "Counter / Walk-in Sale (Desktop POS)",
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
  currency: string;
  stockQuantity: number;
  category?: string;
}): Promise<string> {
  const mutationId = `mut_prd_${generateUuid()}`;
  const prodId = `PRD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const now = new Date().toISOString();

  await upsertLocalProduct({
    id: prodId,
    sku: input.sku?.trim() || null,
    name: input.name.trim(),
    category: input.category?.trim() || "General",
    unit_price: Number(input.unitPrice || 0),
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
      currency: input.currency.toUpperCase(),
      trackInventory: true,
      stockQuantity: Math.max(0, Math.round(Number(input.stockQuantity || 0))),
    }),
    created_at: now,
    last_error: null,
  });

  return prodId;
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

  for (const p of pulledProducts) {
    await upsertLocalProduct({
      id: String(p.id),
      sku: p.sku || null,
      name: p.name || "Product",
      category: p.category || "General",
      unit_price: Number(p.unit_price ?? p.unitPrice ?? 0),
      currency: String(p.currency || "USD").toUpperCase(),
      track_inventory: p.track_inventory === false ? 0 : 1,
      stock_quantity: Number(p.stock_quantity ?? p.stockQuantity ?? 0),
      low_stock_threshold: Number(p.low_stock_threshold ?? p.lowStockThreshold ?? 5),
      unit_label: p.unit_label || "unit",
      updated_at: p.updated_at || new Date().toISOString(),
    });
  }

  const posIds = new Set<string>();
  for (const r of pulledReceipts) {
    const id = String(r.id);
    posIds.add(id);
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
