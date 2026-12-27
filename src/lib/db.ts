import Database from "@tauri-apps/plugin-sql";
import { isTauriRuntime } from "./api";

export interface LocalProduct {
  id: string;
  sku: string | null;
  name: string;
  category: string | null;
  unit_price: number;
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
            currency TEXT NOT NULL DEFAULT 'USD',
            track_inventory INTEGER NOT NULL DEFAULT 1,
            stock_quantity INTEGER NOT NULL DEFAULT 0,
            low_stock_threshold INTEGER NOT NULL DEFAULT 5,
            unit_label TEXT,
            updated_at TEXT
          );
        `);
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
  const db = await getSqliteDb();
  if (!db) {
    ["meta", "products", "clients", "receipts", "mutations"].forEach((k) =>
      window.localStorage.removeItem(`doneasap_pos_${k}`)
    );
    return;
  }
  await db.execute(`DELETE FROM products`);
  await db.execute(`DELETE FROM clients`);
  await db.execute(`DELETE FROM receipts`);
  await db.execute(`DELETE FROM pending_mutations`);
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
  const db = await getSqliteDb();
  if (!db) {
    const list = lsRead<LocalProduct[]>("products", []).filter((x) => x.id !== p.id);
    list.push(p);
    lsWrite("products", list);
    return;
  }
  await db.execute(
    `INSERT INTO products (
       id, sku, name, category, unit_price, currency,
       track_inventory, stock_quantity, low_stock_threshold, unit_label, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT(id) DO UPDATE SET
       sku = excluded.sku,
       name = excluded.name,
       category = excluded.category,
       unit_price = excluded.unit_price,
       currency = excluded.currency,
       track_inventory = excluded.track_inventory,
       stock_quantity = excluded.stock_quantity,
       low_stock_threshold = excluded.low_stock_threshold,
       unit_label = excluded.unit_label,
       updated_at = excluded.updated_at`,
    [
      p.id,
      p.sku,
      p.name,
      p.category,
      p.unit_price,
      p.currency,
      p.track_inventory,
      p.stock_quantity,
      p.low_stock_threshold,
      p.unit_label,
      p.updated_at,
    ]
  );
}

export async function decrementLocalProductStock(productId: string, qty: number): Promise<void> {
  const now = new Date().toISOString();
  const db = await getSqliteDb();
  if (!db) {
    const list = lsRead<LocalProduct[]>("products", []).map((p) =>
      p.id === productId && p.track_inventory === 1
        ? { ...p, stock_quantity: Math.max(0, p.stock_quantity - qty), updated_at: now }
        : p
    );
    lsWrite("products", list);
    return;
  }
  await db.execute(
    `UPDATE products
     SET stock_quantity = MAX(0, stock_quantity - $1), updated_at = $2
     WHERE id = $3 AND track_inventory = 1`,
    [qty, now, productId]
  );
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
  const db = await getSqliteDb();
  if (!db) {
    const list = lsRead<LocalReceipt[]>("receipts", []).filter((x) => x.id !== r.id);
    list.push({ ...r, sale_channel: channel });
    lsWrite("receipts", list);
    return;
  }
  await db.execute(
    `INSERT INTO receipts (
       id, receipt_number, client_name, amount, currency, rail, status, sale_channel, items_json, created_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     ON CONFLICT(id) DO UPDATE SET
       receipt_number = excluded.receipt_number,
       client_name = excluded.client_name,
       amount = excluded.amount,
       currency = excluded.currency,
       rail = excluded.rail,
       status = excluded.status,
       sale_channel = excluded.sale_channel,
       items_json = excluded.items_json,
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
