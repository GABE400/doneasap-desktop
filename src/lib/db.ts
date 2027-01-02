import Database from "@tauri-apps/plugin-sql";
import { isTauriRuntime } from "./api";

export interface LocalProduct {
  id: string;
  sku: string | null;
  name: string;
  category: string | null;
  unit_price: number;
  cost_price: number;
  currency: string;
  track_inventory: number;
  stock_quantity: number;
  low_stock_threshold: number;
  unit_label: string | null;
  updated_at: string | null;
}

export interface LocalClient {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
}

export interface LocalReceipt {
  id: string;
  receipt_number: string;
  client_name: string;
  amount: number;
  currency: string;
  rail: string | null;
  status: string | null;
  sale_channel?: string | null;
  items_json: string | null;
  cash_tendered?: number | null;
  change_given?: number | null;
  created_at: string;
}

export interface PendingMutationRow {
  client_mutation_id: string;
  entity: string;
  operation: string;
  payload_json: string;
  created_at: string;
  last_error: string | null;
}

export interface LocalCashShift {
  id: string;
  status: "open" | "closed";
  cashier_name: string;
  currency: string;
  opening_float: number;
  expected_cash: number | null;
  counted_cash: number | null;
  variance: number | null;
  cash_sales_total: number;
  non_cash_sales_total: number;
  cash_drops_total: number;
  cash_in_total: number;
  till_expenses_total: number;
  notes: string | null;
  opened_at: string;
  closed_at: string | null;
}

export interface LocalCashMovement {
  id: string;
  shift_id: string;
  kind: "drop" | "cash_in";
  amount: number;
  currency: string;
  reason: string;
  created_at: string;
}

export interface LocalShopExpense {
  id: string;
  server_id: string | null;
  shift_id: string | null;
  vendor: string;
  category: string;
  amount: number;
  currency: string;
  paid_from_till: number; // 1 = deducted from cash drawer, 0 = external/mobile/bank
  notes: string | null;
  synced: number; // 1 = synced to cloud Expenses & P&L, 0 = pending
  created_at: string;
}

let dbPromise: Promise<Database | null> | null = null;

async function getSqliteDb(): Promise<Database | null> {
  if (!isTauriRuntime()) return null;
  if (!dbPromise) {
    dbPromise = (async () => {
      try {
        const db = await Database.load("sqlite:doneasap_pos.db");
        await db.execute(`
          CREATE TABLE IF NOT EXISTS sync_meta (
            key TEXT PRIMARY KEY NOT NULL,
            value TEXT
          );
        `);
        await db.execute(`
          CREATE TABLE IF NOT EXISTS products (
            id TEXT PRIMARY KEY NOT NULL,
            sku TEXT,
            name TEXT NOT NULL,
            category TEXT,
            unit_price REAL NOT NULL DEFAULT 0,
            cost_price REAL NOT NULL DEFAULT 0,
            currency TEXT NOT NULL DEFAULT 'USD',
            track_inventory INTEGER NOT NULL DEFAULT 1,
            stock_quantity INTEGER NOT NULL DEFAULT 0,
            low_stock_threshold INTEGER NOT NULL DEFAULT 5,
            unit_label TEXT,
            updated_at TEXT
          );
        `);
        await db
          .execute(`ALTER TABLE products ADD COLUMN cost_price REAL NOT NULL DEFAULT 0`)
          .catch(() => {});
        await db.execute(`
          CREATE TABLE IF NOT EXISTS clients (
            id TEXT PRIMARY KEY NOT NULL,
            name TEXT NOT NULL,
            email TEXT,
            phone TEXT
          );
        `);
        await db.execute(`
          CREATE TABLE IF NOT EXISTS receipts (
            id TEXT PRIMARY KEY NOT NULL,
            receipt_number TEXT NOT NULL,
            client_name TEXT NOT NULL,
            amount REAL NOT NULL DEFAULT 0,
            currency TEXT NOT NULL DEFAULT 'USD',
            rail TEXT,
            status TEXT,
            sale_channel TEXT DEFAULT 'pos',
            items_json TEXT,
            created_at TEXT NOT NULL
          );
        `);
        await db
          .execute(`ALTER TABLE receipts ADD COLUMN sale_channel TEXT DEFAULT 'pos'`)
          .catch(() => {});
        await db
          .execute(`ALTER TABLE receipts ADD COLUMN cash_tendered REAL`)
          .catch(() => {});
        await db
          .execute(`ALTER TABLE receipts ADD COLUMN change_given REAL`)
          .catch(() => {});
        await db.execute(`
          CREATE TABLE IF NOT EXISTS pending_mutations (
            client_mutation_id TEXT PRIMARY KEY NOT NULL,
            entity TEXT NOT NULL,
            operation TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            last_error TEXT
          );
        `);
        await db.execute(`
          CREATE TABLE IF NOT EXISTS cash_shifts (
            id TEXT PRIMARY KEY NOT NULL,
            status TEXT NOT NULL DEFAULT 'open',
            cashier_name TEXT NOT NULL DEFAULT 'Cashier',
            currency TEXT NOT NULL DEFAULT 'USD',
            opening_float REAL NOT NULL DEFAULT 0,
            expected_cash REAL,
            counted_cash REAL,
            variance REAL,
            cash_sales_total REAL NOT NULL DEFAULT 0,
            non_cash_sales_total REAL NOT NULL DEFAULT 0,
            cash_drops_total REAL NOT NULL DEFAULT 0,
            cash_in_total REAL NOT NULL DEFAULT 0,
            till_expenses_total REAL NOT NULL DEFAULT 0,
            notes TEXT,
            opened_at TEXT NOT NULL,
            closed_at TEXT
          );
        `);
        await db.execute(`
          CREATE TABLE IF NOT EXISTS cash_movements (
            id TEXT PRIMARY KEY NOT NULL,
            shift_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            amount REAL NOT NULL DEFAULT 0,
            currency TEXT NOT NULL DEFAULT 'USD',
            reason TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
        `);
        await db.execute(`
          CREATE TABLE IF NOT EXISTS shop_expenses (
            id TEXT PRIMARY KEY NOT NULL,
            server_id TEXT,
            shift_id TEXT,
            vendor TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'shop_supplies',
            amount REAL NOT NULL DEFAULT 0,
            currency TEXT NOT NULL DEFAULT 'USD',
            paid_from_till INTEGER NOT NULL DEFAULT 1,
            notes TEXT,
            synced INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
          );
        `);
        return db;
      } catch (err) {
        console.error("[SQLite] Failed to initialize sqlite:doneasap_pos.db:", err);
        dbPromise = null;
        return null;
      }
    })();
  }
  return dbPromise;
}

// Browser-preview localStorage fallback helpers
function lsRead<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(`doneasap_pos_${key}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function lsWrite(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(`doneasap_pos_${key}`, JSON.stringify(value));
  } catch {
    // ignore
  }
}

export async function getSyncMeta(key: string): Promise<string | null> {
  const db = await getSqliteDb();
  if (!db) {
    const meta = lsRead<Record<string, string | null>>("meta", {});
    return meta[key] ?? null;
  }
  const rows = await db.select<Array<{ value: string | null }>>(
    `SELECT value FROM sync_meta WHERE key = $1`,
    [key]
  );
  return rows[0]?.value ?? null;
}

export async function setSyncMeta(key: string, value: string | null): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    const meta = lsRead<Record<string, string | null>>("meta", {});
    meta[key] = value;
    lsWrite("meta", meta);
    return;
  }
  await db.execute(
    `INSERT INTO sync_meta (key, value) VALUES ($1, $2)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value]
  );
}

export async function clearLocalUserData(): Promise<void> {
  try {
    window.localStorage.removeItem("doneasap_pos_shop_branding");
  } catch {
    // ignore
  }
  const db = await getSqliteDb();
  if (!db) {
    ["meta", "products", "clients", "receipts", "mutations", "cash_shifts", "cash_movements", "shop_expenses"].forEach((k) =>
      window.localStorage.removeItem(`doneasap_pos_${k}`)
    );
    return;
  }
  await db.execute(`DELETE FROM products`);
  await db.execute(`DELETE FROM clients`);
  await db.execute(`DELETE FROM receipts`);
  await db.execute(`DELETE FROM pending_mutations`);
  await db.execute(`DELETE FROM cash_shifts`);
  await db.execute(`DELETE FROM cash_movements`);
  await db.execute(`DELETE FROM shop_expenses`);
  await db.execute(`DELETE FROM sync_meta`);
}

export async function listLocalProducts(): Promise<LocalProduct[]> {
  const db = await getSqliteDb();
  if (!db) {
    return lsRead<LocalProduct[]>("products", []).sort((a, b) => a.name.localeCompare(b.name));
  }
  return db.select<LocalProduct[]>(`SELECT * FROM products ORDER BY name ASC`);
}

export async function upsertLocalProduct(p: LocalProduct): Promise<void> {
  const cleanCost = Number.isFinite(Number(p.cost_price)) ? Math.max(0, Number(p.cost_price)) : 0;
  const normalized: LocalProduct = { ...p, cost_price: cleanCost };
  const db = await getSqliteDb();
  if (!db) {
    const list = lsRead<LocalProduct[]>("products", []).filter((x) => x.id !== normalized.id);
    list.push(normalized);
    lsWrite("products", list);
    return;
  }
  await db.execute(
    `INSERT INTO products (
       id, sku, name, category, unit_price, cost_price, currency,
       track_inventory, stock_quantity, low_stock_threshold, unit_label, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT(id) DO UPDATE SET
       sku = excluded.sku,
       name = excluded.name,
       category = excluded.category,
       unit_price = excluded.unit_price,
       cost_price = excluded.cost_price,
       currency = excluded.currency,
       track_inventory = excluded.track_inventory,
       stock_quantity = excluded.stock_quantity,
       low_stock_threshold = excluded.low_stock_threshold,
       unit_label = excluded.unit_label,
       updated_at = excluded.updated_at`,
    [
      normalized.id,
      normalized.sku,
      normalized.name,
      normalized.category,
      normalized.unit_price,
      normalized.cost_price,
      normalized.currency,
      normalized.track_inventory,
      normalized.stock_quantity,
      normalized.low_stock_threshold,
      normalized.unit_label,
      normalized.updated_at,
    ]
  );
}

export async function adjustLocalProductStock(
  productId: string,
  delta: number
): Promise<LocalProduct | null> {
  const cleanDelta = Math.round(Number(delta || 0));
  if (!Number.isFinite(cleanDelta) || cleanDelta === 0) return null;
  const now = new Date().toISOString();
  const db = await getSqliteDb();
  if (!db) {
    let updated: LocalProduct | null = null;
    const list = lsRead<LocalProduct[]>("products", []).map((p) => {
      if (p.id !== productId) return p;
      const shouldAdjust = cleanDelta > 0 || p.track_inventory !== 0;
      if (!shouldAdjust) return p;
      updated = {
        ...p,
        track_inventory: cleanDelta > 0 ? 1 : p.track_inventory,
        stock_quantity: Math.max(0, Number(p.stock_quantity || 0) + cleanDelta),
        updated_at: now,
      };
      return updated;
    });
    lsWrite("products", list);
    return updated;
  }

  if (cleanDelta > 0) {
    await db.execute(
      `UPDATE products
       SET stock_quantity = MAX(0, COALESCE(stock_quantity, 0) + $1),
           track_inventory = 1,
           updated_at = $2
       WHERE id = $3`,
      [cleanDelta, now, productId]
    );
  } else {
    await db.execute(
      `UPDATE products
       SET stock_quantity = MAX(0, COALESCE(stock_quantity, 0) + $1),
           updated_at = $2
       WHERE id = $3 AND COALESCE(track_inventory, 1) = 1`,
      [cleanDelta, now, productId]
    );
  }

  const rows = await db.select<LocalProduct[]>(
    `SELECT * FROM products WHERE id = $1 LIMIT 1`,
    [productId]
  );
  return rows[0] ?? null;
}

export async function decrementLocalProductStock(productId: string, qty: number): Promise<void> {
  const cleanQty = Math.abs(Math.round(Number(qty || 0)));
  if (cleanQty <= 0) return;
  await adjustLocalProductStock(productId, -cleanQty);
}

export async function updateLocalProductFields(
  productId: string,
  fields: {
    name?: string;
    sku?: string | null;
    unit_price?: number;
    cost_price?: number;
    stock_quantity?: number;
    track_inventory?: number;
  }
): Promise<LocalProduct | null> {
  const now = new Date().toISOString();
  const db = await getSqliteDb();
  if (!db) {
    let updated: LocalProduct | null = null;
    const list = lsRead<LocalProduct[]>("products", []).map((p) => {
      if (p.id !== productId) return p;
      updated = {
        ...p,
        name: fields.name !== undefined ? fields.name : p.name,
        sku: fields.sku !== undefined ? fields.sku : p.sku,
        unit_price: fields.unit_price !== undefined ? fields.unit_price : p.unit_price,
        cost_price: fields.cost_price !== undefined ? fields.cost_price : Number(p.cost_price || 0),
        stock_quantity:
          fields.stock_quantity !== undefined
            ? Math.max(0, Math.round(fields.stock_quantity))
            : p.stock_quantity,
        track_inventory:
          fields.track_inventory !== undefined ? fields.track_inventory : p.track_inventory,
        updated_at: now,
      };
      return updated;
    });
    lsWrite("products", list);
    return updated;
  }

  const existing = await db.select<LocalProduct[]>(
    `SELECT * FROM products WHERE id = $1 LIMIT 1`,
    [productId]
  );
  const current = existing[0];
  if (!current) return null;

  const next: LocalProduct = {
    ...current,
    name: fields.name !== undefined ? fields.name : current.name,
    sku: fields.sku !== undefined ? fields.sku : current.sku,
    unit_price: fields.unit_price !== undefined ? fields.unit_price : current.unit_price,
    cost_price: fields.cost_price !== undefined ? fields.cost_price : Number(current.cost_price || 0),
    stock_quantity:
      fields.stock_quantity !== undefined
        ? Math.max(0, Math.round(fields.stock_quantity))
        : current.stock_quantity,
    track_inventory:
      fields.track_inventory !== undefined ? fields.track_inventory : current.track_inventory,
    updated_at: now,
  };

  await upsertLocalProduct(next);
  return next;
}

export async function deleteLocalProduct(id: string): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    lsWrite("products", lsRead<LocalProduct[]>("products", []).filter((p) => p.id !== id));
    return;
  }
  await db.execute(`DELETE FROM products WHERE id = $1`, [id]);
}

export async function listLocalClients(): Promise<LocalClient[]> {
  const db = await getSqliteDb();
  if (!db) {
    return lsRead<LocalClient[]>("clients", []).sort((a, b) => a.name.localeCompare(b.name));
  }
  return db.select<LocalClient[]>(`SELECT * FROM clients ORDER BY name ASC`);
}

export async function upsertLocalClient(c: LocalClient): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    const list = lsRead<LocalClient[]>("clients", []).filter((x) => x.id !== c.id);
    list.push(c);
    lsWrite("clients", list);
    return;
  }
  await db.execute(
    `INSERT INTO clients (id, name, email, phone) VALUES ($1, $2, $3, $4)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email, phone = excluded.phone`,
    [c.id, c.name, c.email, c.phone]
  );
}

export async function clearLocalClients(): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    window.localStorage.removeItem("doneasap_pos_clients");
    return;
  }
  await db.execute(`DELETE FROM clients`);
}

export async function purgeNonPosLocalReceipts(
  keepPosIds?: Set<string>
): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    const filtered = lsRead<LocalReceipt[]>("receipts", []).filter((r) => {
      if (r.id.startsWith("local_")) return true;
      if (keepPosIds) return keepPosIds.has(r.id);
      return (r.sale_channel || "pos") === "pos";
    });
    lsWrite("receipts", filtered);
    return;
  }
  await db.execute(
    `DELETE FROM receipts WHERE COALESCE(sale_channel, 'pos') <> 'pos' AND id NOT LIKE 'local_%'`
  );
  if (keepPosIds) {
    const existing = await db.select<Array<{ id: string }>>(
      `SELECT id FROM receipts WHERE id NOT LIKE 'local_%'`
    );
    for (const row of existing) {
      if (!keepPosIds.has(row.id)) {
        await db.execute(`DELETE FROM receipts WHERE id = $1`, [row.id]);
      }
    }
  }
}

export async function listLocalReceipts(limit = 200): Promise<LocalReceipt[]> {
  const db = await getSqliteDb();
  if (!db) {
    return lsRead<LocalReceipt[]>("receipts", [])
      .filter((r) => (r.sale_channel || "pos") === "pos")
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }
  return db.select<LocalReceipt[]>(
    `SELECT * FROM receipts
     WHERE COALESCE(sale_channel, 'pos') = 'pos'
     ORDER BY created_at DESC
     LIMIT $1`,
    [limit]
  );
}

export async function upsertLocalReceipt(r: LocalReceipt): Promise<void> {
  const channel = r.sale_channel || "pos";
  const cashTendered =
    typeof r.cash_tendered === "number" && Number.isFinite(r.cash_tendered)
      ? r.cash_tendered
      : null;
  const changeGiven =
    typeof r.change_given === "number" && Number.isFinite(r.change_given)
      ? r.change_given
      : null;
  const db = await getSqliteDb();
  if (!db) {
    const list = lsRead<LocalReceipt[]>("receipts", []).filter((x) => x.id !== r.id);
    list.push({
      ...r,
      sale_channel: channel,
      cash_tendered: cashTendered,
      change_given: changeGiven,
    });
    lsWrite("receipts", list);
    return;
  }
  await db.execute(
    `INSERT INTO receipts (
       id, receipt_number, client_name, amount, currency, rail, status, sale_channel, items_json, cash_tendered, change_given, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT(id) DO UPDATE SET
       receipt_number = excluded.receipt_number,
       client_name = excluded.client_name,
       amount = excluded.amount,
       currency = excluded.currency,
       rail = excluded.rail,
       status = excluded.status,
       sale_channel = excluded.sale_channel,
       items_json = excluded.items_json,
       cash_tendered = COALESCE(excluded.cash_tendered, receipts.cash_tendered),
       change_given = COALESCE(excluded.change_given, receipts.change_given),
       created_at = excluded.created_at`,
    [
      r.id,
      r.receipt_number,
      r.client_name,
      r.amount,
      r.currency,
      r.rail,
      r.status,
      channel,
      r.items_json,
      cashTendered,
      changeGiven,
      r.created_at,
    ]
  );
}

export async function deleteLocalReceipt(id: string): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    lsWrite("receipts", lsRead<LocalReceipt[]>("receipts", []).filter((r) => r.id !== id));
    return;
  }
  await db.execute(`DELETE FROM receipts WHERE id = $1`, [id]);
}

export async function listPendingMutations(limit = 50): Promise<PendingMutationRow[]> {
  const db = await getSqliteDb();
  if (!db) {
    return lsRead<PendingMutationRow[]>("mutations", []).slice(0, limit);
  }
  return db.select<PendingMutationRow[]>(
    `SELECT * FROM pending_mutations ORDER BY created_at ASC LIMIT $1`,
    [limit]
  );
}

export async function addPendingMutation(m: PendingMutationRow): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    const list = lsRead<PendingMutationRow[]>("mutations", []);
    list.push(m);
    lsWrite("mutations", list);
    return;
  }
  await db.execute(
    `INSERT INTO pending_mutations (client_mutation_id, entity, operation, payload_json, created_at, last_error)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [m.client_mutation_id, m.entity, m.operation, m.payload_json, m.created_at, m.last_error]
  );
}

export async function removePendingMutation(id: string): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    lsWrite(
      "mutations",
      lsRead<PendingMutationRow[]>("mutations", []).filter((m) => m.client_mutation_id !== id)
    );
    return;
  }
  await db.execute(`DELETE FROM pending_mutations WHERE client_mutation_id = $1`, [id]);
}

export async function countPendingMutations(): Promise<number> {
  const db = await getSqliteDb();
  if (!db) {
    return lsRead<PendingMutationRow[]>("mutations", []).length;
  }
  const rows = await db.select<Array<{ cnt: number }>>(
    `SELECT COUNT(*) as cnt FROM pending_mutations`
  );
  return rows[0]?.cnt ?? 0;
}

// --- CASH DRAWER SHIFTS ---

export async function listCashShifts(limit = 50): Promise<LocalCashShift[]> {
  const db = await getSqliteDb();
  if (!db) {
    return lsRead<LocalCashShift[]>("cash_shifts", [])
      .sort((a, b) => b.opened_at.localeCompare(a.opened_at))
      .slice(0, limit);
  }
  return db.select<LocalCashShift[]>(
    `SELECT * FROM cash_shifts ORDER BY opened_at DESC LIMIT $1`,
    [limit]
  );
}

export async function getActiveCashShift(): Promise<LocalCashShift | null> {
  const db = await getSqliteDb();
  if (!db) {
    return lsRead<LocalCashShift[]>("cash_shifts", []).find((s) => s.status === "open") ?? null;
  }
  const rows = await db.select<LocalCashShift[]>(
    `SELECT * FROM cash_shifts WHERE status = 'open' ORDER BY opened_at DESC LIMIT 1`
  );
  return rows[0] ?? null;
}

export async function upsertCashShift(shift: LocalCashShift): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    const list = lsRead<LocalCashShift[]>("cash_shifts", []).filter((s) => s.id !== shift.id);
    list.push(shift);
    lsWrite("cash_shifts", list);
    return;
  }
  await db.execute(
    `INSERT INTO cash_shifts (
       id, status, cashier_name, currency, opening_float, expected_cash, counted_cash, variance,
       cash_sales_total, non_cash_sales_total, cash_drops_total, cash_in_total, till_expenses_total,
       notes, opened_at, closed_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       cashier_name = excluded.cashier_name,
       currency = excluded.currency,
       opening_float = excluded.opening_float,
       expected_cash = excluded.expected_cash,
       counted_cash = excluded.counted_cash,
       variance = excluded.variance,
       cash_sales_total = excluded.cash_sales_total,
       non_cash_sales_total = excluded.non_cash_sales_total,
       cash_drops_total = excluded.cash_drops_total,
       cash_in_total = excluded.cash_in_total,
       till_expenses_total = excluded.till_expenses_total,
       notes = excluded.notes,
       closed_at = excluded.closed_at`,
    [
      shift.id,
      shift.status,
      shift.cashier_name,
      shift.currency,
      shift.opening_float,
      shift.expected_cash,
      shift.counted_cash,
      shift.variance,
      shift.cash_sales_total,
      shift.non_cash_sales_total,
      shift.cash_drops_total,
      shift.cash_in_total,
      shift.till_expenses_total,
      shift.notes,
      shift.opened_at,
      shift.closed_at,
    ]
  );
}

export async function listCashMovements(shiftId: string): Promise<LocalCashMovement[]> {
  const db = await getSqliteDb();
  if (!db) {
    return lsRead<LocalCashMovement[]>("cash_movements", [])
      .filter((m) => m.shift_id === shiftId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }
  return db.select<LocalCashMovement[]>(
    `SELECT * FROM cash_movements WHERE shift_id = $1 ORDER BY created_at DESC`,
    [shiftId]
  );
}

export async function insertCashMovement(m: LocalCashMovement): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    const list = lsRead<LocalCashMovement[]>("cash_movements", []);
    list.push(m);
    lsWrite("cash_movements", list);
    return;
  }
  await db.execute(
    `INSERT INTO cash_movements (id, shift_id, kind, amount, currency, reason, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [m.id, m.shift_id, m.kind, m.amount, m.currency, m.reason, m.created_at]
  );
}

// --- QUICK SHOP / TILL EXPENSES ---

export async function listShopExpenses(limit = 100): Promise<LocalShopExpense[]> {
  const db = await getSqliteDb();
  if (!db) {
    return lsRead<LocalShopExpense[]>("shop_expenses", [])
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit);
  }
  return db.select<LocalShopExpense[]>(
    `SELECT * FROM shop_expenses ORDER BY created_at DESC LIMIT $1`,
    [limit]
  );
}

export async function upsertShopExpense(exp: LocalShopExpense): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    const list = lsRead<LocalShopExpense[]>("shop_expenses", []).filter((e) => e.id !== exp.id);
    list.push(exp);
    lsWrite("shop_expenses", list);
    return;
  }
  await db.execute(
    `INSERT INTO shop_expenses (
       id, server_id, shift_id, vendor, category, amount, currency, paid_from_till, notes, synced, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT(id) DO UPDATE SET
       server_id = COALESCE(excluded.server_id, shop_expenses.server_id),
       shift_id = excluded.shift_id,
       vendor = excluded.vendor,
       category = excluded.category,
       amount = excluded.amount,
       currency = excluded.currency,
       paid_from_till = excluded.paid_from_till,
       notes = excluded.notes,
       synced = excluded.synced`,
    [
      exp.id,
      exp.server_id,
      exp.shift_id,
      exp.vendor,
      exp.category,
      exp.amount,
      exp.currency,
      exp.paid_from_till,
      exp.notes,
      exp.synced,
      exp.created_at,
    ]
  );
}

export async function markShopExpenseSynced(localId: string, serverId: string | null): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    const list = lsRead<LocalShopExpense[]>("shop_expenses", []).map((e) =>
      e.id === localId ? { ...e, server_id: serverId || e.server_id, synced: 1 } : e
    );
    lsWrite("shop_expenses", list);
    return;
  }
  await db.execute(
    `UPDATE shop_expenses SET synced = 1, server_id = COALESCE($1, server_id) WHERE id = $2`,
    [serverId, localId]
  );
}

export async function deleteLocalShopExpense(id: string): Promise<void> {
  const db = await getSqliteDb();
  if (!db) {
    lsWrite("shop_expenses", lsRead<LocalShopExpense[]>("shop_expenses", []).filter((e) => e.id !== id));
    return;
  }
  await db.execute(`DELETE FROM shop_expenses WHERE id = $1`, [id]);
}
