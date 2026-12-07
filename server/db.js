// shopdesk — SQLite data layer (sql.js: pure JS + WASM, no native builds)
// No network, no database server process. One file holds everything, living in
// the app's data folder (Electron sets SHOPDESK_DB; dev uses ./data/shopdesk.db;
// tests use :memory:). Every tenant table carries business_id; the desktop build
// is single-shop, so it always holds the one workspace's id. Column names mirror
// the JSON API (snake_case) so the wire format is unchanged from earlier builds.
//
// Persistence model: the database lives in memory (sql.js is WASM). Every write
// is exported back to the file atomically (write .tmp then rename) right after
// the statement/transaction completes, so an interrupted write can never corrupt
// the store. initDb() must be awaited once before the app handles requests.
import initSqlJs from 'sql.js';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = (() => {
  try { return path.dirname(fileURLToPath(import.meta.url)); } catch { return __dirname; }
})();
export const ROOT = path.resolve(HERE, '..');

// sql.js runs fully synchronously once initialised; this facade keeps the
// call-sites identical to a plain sync driver.
class SqlFacade {
  constructor(sqljs, file) {
    this._sqljs = sqljs;
    this._file = file;
    this._db = sqljs;
    this._txDepth = 0;
    this._dirty = false;
  }
  static async open(file) {
    const SQL = await initSqlJs();
    let bytes = null;
    if (file !== ':memory:' && fs.existsSync(file)) bytes = fs.readFileSync(file);
    const inner = bytes ? new SQL.Database(bytes) : new SQL.Database();
    return new SqlFacade(inner, file);
  }
  exec(sql) {
    this._db.exec(sql);
    this._afterStatement(sql);
    return this;
  }
  pragma(sql) { this._db.exec(`PRAGMA ${sql}`); }
  prepare(sql) {
    const isMutation = /^\s*(insert|update|delete|replace|create|drop|alter)/i.test(sql);
    return {
      get: (...params) => this._withStatement(sql, params, isMutation, (stmt) => (stmt.step() ? stmt.getAsObject() : undefined)),
      all: (...params) => this._withStatement(sql, params, isMutation, (stmt) => {
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        return rows;
      }),
      run: (...params) => this._withStatement(sql, params, isMutation, (stmt) => {
        stmt.step(); // sql.js executes on step(), even for writes
        return { changes: this._db.getRowsModified() };
      }),
    };
  }
  _withStatement(sql, params, isMutation, fn) {
    const stmt = this._db.prepare(sql);
    try {
      if (params.length) stmt.bind(params.map(bindParam));
      const result = fn(stmt);
      if (isMutation && this._txDepth === 0) this._persist();
      return result;
    } finally {
      stmt.free();
    }
  }
  _afterStatement(sql) {
    const isMutation = /^\s*(insert|update|delete|replace|create|drop|alter)/i.test(sql);
    if (isMutation && this._txDepth === 0) this._persist();
  }
  transaction(fn) {
    return (...args) => {
      this._txDepth += 1;
      this._db.exec('BEGIN');
      try {
        const result = fn(...args);
        this._db.exec('COMMIT');
        this._txDepth -= 1;
        this._persist();
        return result;
      } catch (err) {
        try { this._db.exec('ROLLBACK'); } catch { /* already rolled back */ }
        this._txDepth -= 1;
        throw err;
      }
    };
  }
  _persist() {
    if (this._file === ':memory:') return;
    const data = this._db.export();
    const tmp = `${this._file}.tmp`;
    fs.writeFileSync(tmp, Buffer.from(data));
    fs.renameSync(tmp, this._file);
  }
}
const bindParam = (v) => {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  return v;
};

/** Live handle. Null until initDb() resolves; every request handler runs after that. */
export let db = null;

export async function initDb(file = process.env.SHOPDESK_DB || path.join(ROOT, 'data', 'shopdesk.db')) {
  if (db) return db;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = await SqlFacade.open(file);
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

// Idempotent column upgrades for databases created before BV / offers existed.
function migrate(db) {
  const ensureColumn = (table, column, ddl) => {
    let cols = [];
    try { cols = db.prepare(`PRAGMA table_info(${table})`).all(); } catch { return; }
    if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  };
  ensureColumn('businesses', 'bv_enabled', 'INTEGER DEFAULT 0');
  ensureColumn('products', 'bv', 'REAL DEFAULT 0');
  ensureColumn('products', 'track_batches', 'INTEGER DEFAULT 0');
  ensureColumn('invoices', 'bv_total', 'REAL DEFAULT 0');
  ensureColumn('invoices', 'offer_discount', 'REAL DEFAULT 0');
  ensureColumn('invoice_items', 'bv', 'REAL DEFAULT 0');
  ensureColumn('invoice_items', 'offer_id', "TEXT DEFAULT ''");
  ensureColumn('invoice_items', 'is_free', 'INTEGER DEFAULT 0');
  // bill format customization (PR: thermal/POS bills + invoice templates)
  ensureColumn('businesses', 'bill_format', "TEXT DEFAULT 'a4'");
  ensureColumn('businesses', 'invoice_template', "TEXT DEFAULT 'modern'");
  ensureColumn('businesses', 'bill_logo', 'INTEGER DEFAULT 1');
  ensureColumn('businesses', 'bill_qr', 'INTEGER DEFAULT 1');
  ensureColumn('businesses', 'bill_words', 'INTEGER DEFAULT 1');
  ensureColumn('products', 'hsn', "TEXT DEFAULT ''");
  ensureColumn('invoice_items', 'hsn', "TEXT DEFAULT ''");
}

// ---------- ids & time ----------
// 24 lowercase hex — keeps the id format the app has always exposed.
export const newId = () => crypto.randomBytes(12).toString('hex');
export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export function fmtDateTime(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
export const nowLocal = () => fmtDateTime(new Date());
export const isoDate = (d = new Date()) => fmtDateTime(d).slice(0, 10);
/** Inclusive-exclusive string bounds for a YYYY-MM-DD day. */
export function dayRange(isoDay) {
  const start = `${isoDay} 00:00:00`;
  const d = new Date(`${isoDay}T00:00:00`);
  d.setDate(d.getDate() + 1);
  const end = `${isoDate(d)} 00:00:00`;
  return { start, end };
}
/** Inclusive-inclusive bounds for a date range (reports). */
export function rangeBounds(from, to) {
  return { start: `${from} 00:00:00`, end: `${to} 23:59:59.999` };
}

// ---------- JSON serialization ----------
// rows come back with seq / business_id; neither belongs on the wire.
const BOOL_COLS = new Set(['favorite', 'is_interstate', 'tax_inclusive', 'bv_enabled', 'active', 'is_free', 'track_batches', 'bill_logo', 'bill_qr', 'bill_words']);
export function ser(row) {
  if (!row) return null;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (k === 'seq' || k === 'business_id') continue;
    out[k] = BOOL_COLS.has(k) ? !!v : v;
  }
  return out;
}
export const serAll = (rows) => rows.map(ser);

// `seq INTEGER PRIMARY KEY AUTOINCREMENT` is the rowid: strict insertion order,
// which the UI relies on for "newest first" listings.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS businesses (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  owner_name TEXT DEFAULT '',
  email TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  address TEXT DEFAULT '',
  city TEXT DEFAULT '',
  state TEXT DEFAULT '',
  pincode TEXT DEFAULT '',
  gstin TEXT DEFAULT '',
  invoice_prefix TEXT DEFAULT 'INV',
  purchase_prefix TEXT DEFAULT 'PUR',
  upi_id TEXT DEFAULT '',
  currency TEXT DEFAULT 'INR',
  tax_inclusive INTEGER DEFAULT 0,
  default_tax REAL DEFAULT 18,
  footer_note TEXT DEFAULT 'Thank you for shopping with us! Visit again.',
  terms TEXT DEFAULT '',
  bv_enabled INTEGER DEFAULT 0,
  plan TEXT DEFAULT 'trial' CHECK (plan IN ('trial','free','pro')),
  trial_ends_at TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin','staff')),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT UNIQUE NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS categories (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT DEFAULT '#a3e635',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_biz_name ON categories(business_id, name);

CREATE TABLE IF NOT EXISTS products (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  barcode TEXT DEFAULT '',
  name TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  unit TEXT DEFAULT 'pcs',
  price REAL DEFAULT 0,
  cost REAL DEFAULT 0,
  tax_rate REAL DEFAULT 0,
  bv REAL DEFAULT 0,
  hsn TEXT DEFAULT '',
  stock REAL DEFAULT 0,
  reorder_level REAL DEFAULT 0,
  favorite INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_biz_sku ON products(business_id, sku);
CREATE INDEX IF NOT EXISTS idx_products_biz_name ON products(business_id, name);
CREATE INDEX IF NOT EXISTS idx_products_stock ON products(business_id, stock);

CREATE TABLE IF NOT EXISTS customers (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  gstin TEXT DEFAULT '',
  address TEXT DEFAULT '',
  city TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customers_biz_name ON customers(business_id, name);

CREATE TABLE IF NOT EXISTS suppliers (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  gstin TEXT DEFAULT '',
  address TEXT DEFAULT '',
  city TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_suppliers_biz_name ON suppliers(business_id, name);

CREATE TABLE IF NOT EXISTS invoices (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  invoice_no TEXT NOT NULL,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT DEFAULT 'Walk-in Customer',
  is_interstate INTEGER DEFAULT 0,
  date TEXT NOT NULL,
  subtotal REAL DEFAULT 0,
  discount REAL DEFAULT 0,
  taxable REAL DEFAULT 0,
  cgst REAL DEFAULT 0,
  sgst REAL DEFAULT 0,
  igst REAL DEFAULT 0,
  tax_total REAL DEFAULT 0,
  grand_total REAL DEFAULT 0,
  paid REAL DEFAULT 0,
  bv_total REAL DEFAULT 0,
  offer_discount REAL DEFAULT 0,
  payment_method TEXT DEFAULT 'cash' CHECK (payment_method IN ('cash','upi','card','bank','credit')),
  status TEXT DEFAULT 'paid' CHECK (status IN ('paid','partial','unpaid')),
  notes TEXT DEFAULT '',
  created_by TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_biz_no ON invoices(business_id, invoice_no);
CREATE INDEX IF NOT EXISTS idx_invoices_biz_date ON invoices(business_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_biz_status ON invoices(business_id, status);

CREATE TABLE IF NOT EXISTS invoice_items (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  qty REAL NOT NULL,
  price REAL NOT NULL,
  cost REAL DEFAULT 0,
  discount REAL DEFAULT 0,
  tax_rate REAL DEFAULT 0,
  taxable REAL DEFAULT 0,
  tax_amount REAL DEFAULT 0,
  line_total REAL DEFAULT 0,
  bv REAL DEFAULT 0,
  hsn TEXT DEFAULT '',
  offer_id TEXT DEFAULT '',
  is_free INTEGER DEFAULT 0,
  date TEXT DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(business_id, invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoice_items_product ON invoice_items(business_id, product_id);
CREATE INDEX IF NOT EXISTS idx_invoice_items_date ON invoice_items(business_id, date);

CREATE TABLE IF NOT EXISTS payments (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  amount REAL NOT NULL,
  method TEXT DEFAULT 'cash',
  note TEXT DEFAULT '',
  date TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(business_id, invoice_id);

CREATE TABLE IF NOT EXISTS purchases (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  purchase_no TEXT NOT NULL,
  supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL,
  supplier_name TEXT DEFAULT '',
  date TEXT NOT NULL,
  subtotal REAL DEFAULT 0,
  tax_total REAL DEFAULT 0,
  grand_total REAL DEFAULT 0,
  paid REAL DEFAULT 0,
  status TEXT DEFAULT 'received' CHECK (status IN ('received','pending')),
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_purchases_biz_no ON purchases(business_id, purchase_no);
CREATE INDEX IF NOT EXISTS idx_purchases_biz_date ON purchases(business_id, date DESC);

CREATE TABLE IF NOT EXISTS purchase_items (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  qty REAL NOT NULL,
  cost REAL NOT NULL,
  tax_rate REAL DEFAULT 0,
  taxable REAL DEFAULT 0,
  tax_amount REAL DEFAULT 0,
  line_total REAL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON purchase_items(business_id, purchase_id);

CREATE TABLE IF NOT EXISTS expenses (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  category TEXT DEFAULT 'Miscellaneous',
  amount REAL NOT NULL,
  date TEXT NOT NULL,
  payment_method TEXT DEFAULT 'cash',
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expenses_biz_date ON expenses(business_id, date DESC);

CREATE TABLE IF NOT EXISTS stock_movements (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  delta REAL NOT NULL,
  reason TEXT NOT NULL,
  ref TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_movements_product ON stock_movements(business_id, product_id, created_at DESC);

CREATE TABLE IF NOT EXISTS offers (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cond_type TEXT NOT NULL DEFAULT 'items' CHECK (cond_type IN ('items','amount','product_items')),
  cond_value REAL NOT NULL DEFAULT 1,
  cond_product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  reward_type TEXT NOT NULL DEFAULT 'free_items' CHECK (reward_type IN ('free_items','percent_off','fixed_off')),
  reward_percent REAL DEFAULT 0,
  reward_amount REAL DEFAULT 0,
  reward_product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  active INTEGER DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_offers_biz ON offers(business_id, active);

CREATE TABLE IF NOT EXISTS offer_items (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  offer_id TEXT NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  qty REAL NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_offer_items_offer ON offer_items(business_id, offer_id);

CREATE TABLE IF NOT EXISTS bv_bills (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  bv_bill_no TEXT NOT NULL,
  date TEXT NOT NULL,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT DEFAULT 'Walk-in Customer',
  total_bv REAL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bv_bills_biz_no ON bv_bills(business_id, bv_bill_no);
CREATE INDEX IF NOT EXISTS idx_bv_bills_biz_invoice ON bv_bills(business_id, invoice_id);
CREATE INDEX IF NOT EXISTS idx_bv_bills_biz_customer ON bv_bills(business_id, customer_id);

CREATE TABLE IF NOT EXISTS bv_bill_items (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  bv_bill_id TEXT NOT NULL REFERENCES bv_bills(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  qty REAL NOT NULL,
  bv_unit REAL DEFAULT 0,
  line_bv REAL DEFAULT 0,
  is_free INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bv_bill_items_bill ON bv_bill_items(business_id, bv_bill_id);

CREATE TABLE IF NOT EXISTS batches (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  batch_no TEXT NOT NULL DEFAULT '',
  mfg_date TEXT DEFAULT '',
  exp_date TEXT DEFAULT '',
  qty REAL NOT NULL DEFAULT 0,
  qty_in REAL NOT NULL DEFAULT 0,
  cost REAL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_batches_biz_product ON batches(business_id, product_id);
CREATE INDEX IF NOT EXISTS idx_batches_biz_exp ON batches(business_id, exp_date);

CREATE TABLE IF NOT EXISTS audit_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_name TEXT DEFAULT '',
  action TEXT NOT NULL,
  entity TEXT DEFAULT '',
  detail TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_biz_time ON audit_log(business_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_settings (
  business_id TEXT PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  enabled INTEGER DEFAULT 0,
  base_url TEXT DEFAULT 'https://api.openai.com/v1',
  model TEXT DEFAULT 'gpt-4o-mini',
  api_key TEXT DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS counters (
  business_id TEXT NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value INTEGER DEFAULT 0,
  PRIMARY KEY (business_id, key)
);
`;

// ---------- helpers ----------
export function nextCounter(businessId, key) {
  db.prepare('INSERT INTO counters (business_id, key, value) VALUES (?, ?, 1) ON CONFLICT(business_id, key) DO UPDATE SET value = value + 1').run(businessId, key);
  return db.prepare('SELECT value FROM counters WHERE business_id = ? AND key = ?').get(businessId, key).value;
}

export const asId = (s) => String(s);
export const isValidId = (s) => typeof s === 'string' && /^[a-f0-9]{24}$/i.test(s);

/** Escape a term for a case-insensitive substring match (SQL LIKE). */
export const likeTerm = (s) => `%${String(s ?? '').replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
