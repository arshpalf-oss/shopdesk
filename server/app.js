// shopdesk — API application (Express + SQLite). Runs fully on this machine:
// no network, no cloud database. Entry points: electron/main.cjs (desktop) or server/index.js (dev/browser).
import express from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { db, newId, round2, fmtDateTime, nowLocal, isoDate, dayRange, rangeBounds, nextCounter, isValidId, asId, ser, serAll, likeTerm } from './db.js';
import { attachUser, requireAuth, requireAdmin, hashPassword, verifyPassword, createSession, destroySession, sessionCookie, clearSessionCookie, COOKIE } from './auth.js';
import { clearBusinessData } from './reset.js';
import { computeLine, invoiceStatus, gstSplit } from './billing.js';
import { deriveJournal, chartFor, trialBalance, receivableAging } from './ledger.js';

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true); // proxies set x-forwarded-proto; locally this is a no-op

// baseline security headers — API responses and the self-hosted SPA alike
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
  }
  next();
});

app.use(express.json({ limit: '25mb' })); // headroom for backup restore
app.use(attachUser);

const httpError = (status, message) => Object.assign(new Error(message), { status, expose: true });
const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// append-only audit trail — survives data resets (it IS the compliance record)
const audit = (req, action, entity, detail) => {
  try {
    db.prepare('INSERT INTO audit_log (id, business_id, user_name, action, entity, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(newId(), bId(req), req.user?.name || req.user?.email || 'staff', action, entity || '', String(detail || '').slice(0, 500), nowLocal());
  } catch (err) { console.error('audit write failed:', err.message); }
};
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escapeSearch = (s) => escapeRegExp(String(s || '').trim());
const parseLocalDay = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const dayBefore = (iso) => { const d = parseLocalDay(iso); d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dayOf = (s) => String(s || '').slice(0, 10);
const bId = (req) => req.businessId;
const isDup = (err) => err?.code === 'SQLITE_CONSTRAINT_UNIQUE' || String(err?.message || '').includes('UNIQUE');
const L = (row) => ser(row);
const LAll = (rows) => serAll(rows);

// attach a category name/color (join) to product rows
function withCategoryInfo(req, products) {
  const cats = db.prepare('SELECT id, name, color FROM categories WHERE business_id = ?').all(bId(req));
  const byId = new Map(cats.map((c) => [c.id, c]));
  const expiring = db.prepare(`SELECT product_id, MIN(exp_date) AS nearest FROM batches
    WHERE business_id = ? AND qty > 0 AND exp_date != '' AND exp_date >= ? GROUP BY product_id`).all(bId(req), isoDate());
  const expByProd = new Map(expiring.map((r) => [r.product_id, r.nearest]));
  const expired = db.prepare(`SELECT DISTINCT product_id FROM batches
    WHERE business_id = ? AND qty > 0 AND exp_date != '' AND exp_date < ?`).all(bId(req), isoDate());
  const expiredSet = new Set(expired.map((r) => r.product_id));
  return products.map((p) => ({
    ...ser(p),
    category_name: p.category_id ? byId.get(p.category_id)?.name || null : null,
    category_color: p.category_id ? byId.get(p.category_id)?.color || null : null,
    nearest_exp: p.track_batches ? expByProd.get(p.id) || null : null,
    has_expired_stock: p.track_batches ? expiredSet.has(p.id) : false,
  }));
}

// ============================================================ health
// liveness — process is up
app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'shopdesk', ts: Date.now() }));
// readiness — database reachable (the local SQLite file opens and answers)
app.get('/api/ready', asyncRoute(async (_req, res) => {
  try {
    db.prepare('SELECT 1').get();
    res.json({ ok: true, db: 'up', ts: Date.now() });
  } catch {
    res.status(503).json({ ok: false, db: 'down', hint: 'The local database file could not be opened. Check that the app can write to its data folder.', ts: Date.now() });
  }
}));

// ============================================================ auth
const loginAttempts = new Map(); // ip -> {count, reset}
function loginRateLimitOk(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now > rec.reset) {
    loginAttempts.set(ip, { count: 1, reset: now + 5 * 60 * 1000 });
    return true;
  }
  rec.count += 1;
  return rec.count <= 15;
}

const credsSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(1).max(200),
});

function signIn(res, user, req) {
  const token = createSession(user);
  const secure = req.headers['x-forwarded-proto'] === 'https' || req.secure || req.protocol === 'https';
  res.setHeader('Set-Cookie', sessionCookie(token, secure));
  return { id: user.id, name: user.name, email: user.email, role: user.role, businessId: user.business_id };
}

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
  if (!loginRateLimitOk(ip)) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  const parsed = credsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email and password.' });
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(parsed.data.email.toLowerCase().trim());
  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    return res.status(401).json({ error: 'Wrong email or password.' });
  }
  res.json({ user: signIn(res, user, req) });
}));

const signupSchema = z.object({
  businessName: z.string().trim().min(2, 'Tell us your business name.').max(120),
  name: z.string().trim().min(2, 'Enter your name.').max(80),
  email: z.string().email('Enter a valid email.').max(160),
  password: z.string().min(8, 'Use at least 8 characters.').max(200),
});

app.post('/api/auth/signup', asyncRoute(async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error?.issues?.[0]?.message || 'Check the form.' });
  const d = parsed.data;
  const email = d.email.toLowerCase().trim();
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (exists) return res.status(409).json({ error: 'An account with that email already exists. Try signing in.' });

  let user;
  try {
    user = db.transaction(() => {
      const businessId = newId();
      db.prepare(`INSERT INTO businesses (id, name, owner_name, email, invoice_prefix, purchase_prefix, plan, trial_ends_at, created_at)
                  VALUES (?, ?, ?, ?, 'INV', 'PUR', 'trial', ?, ?)`)
        .run(businessId, d.businessName.trim(), d.name.trim(), email, new Date(Date.now() + 14 * 86400 * 1000).toISOString(), nowLocal());
      const userId = newId();
      db.prepare(`INSERT INTO users (id, business_id, name, email, password_hash, role, created_at)
                  VALUES (?, ?, ?, ?, ?, 'admin', ?)`)
        .run(userId, businessId, d.name.trim(), email, hashPassword(d.password), nowLocal());
      return { id: userId, business_id: businessId, name: d.name.trim(), email, role: 'admin' };
    })();
  } catch (err) {
    if (isDup(err)) return res.status(409).json({ error: 'An account with that email already exists. Try signing in.' });
    throw err;
  }

  res.status(201).json({ user: signIn(res, user, req), businessId: user.business_id });
}));

app.post('/api/auth/logout', asyncRoute(async (req, res) => {
  if (req.sessionToken) { try { destroySession(req.sessionToken); } catch { /* already gone */ } }
  res.setHeader('Set-Cookie', clearSessionCookie());
  res.json({ ok: true });
}));

app.get('/api/auth/me', (req, res) => {
  res.json({ user: req.user });
});

app.put('/api/auth/profile', requireAuth, asyncRoute(async (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(80) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid name.' });
  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(parsed.data.name, req.user.id);
  res.json({ user: { ...req.user, name: parsed.data.name } });
}));

app.post('/api/auth/change-password', requireAuth, asyncRoute(async (req, res) => {
  const parsed = z.object({ current: z.string().min(1), next: z.string().min(8, 'Use at least 8 characters.').max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error?.issues?.[0]?.message || 'Check the password fields.' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(parsed.data.current, user.password_hash)) return res.status(400).json({ error: 'Current password is wrong.' });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(parsed.data.next), user.id);
  res.json({ ok: true });
}));

// ============================================================ dashboard
const invoiceSum = (id, where, params) =>
  db.prepare(`SELECT COALESCE(SUM(grand_total),0) AS sales, COUNT(*) AS invoices FROM invoices WHERE business_id = ? ${where}`).get(id, ...params);

app.get('/api/dashboard', requireAuth, asyncRoute(async (req, res) => {
  const today = isoDate(new Date());
  const y = new Date(); y.setDate(y.getDate() - 1);
  const yesterday = isoDate(y);
  const monthStartStamp = `${today.slice(0, 8)}01 00:00:00`;
  const py = new Date(); py.setMonth(py.getMonth() - 1);
  const prevMonthStart = isoDate(new Date(py.getFullYear(), py.getMonth(), 1));
  const prevMonthEnd = isoDate(new Date(py.getFullYear(), py.getMonth() + 1, 0));
  const todayRange = dayRange(today);
  const yRange = dayRange(yesterday);
  const prevRange = rangeBounds(prevMonthStart, prevMonthEnd);
  const last30 = new Date(); last30.setDate(last30.getDate() - 29);
  const last30From = isoDate(last30);

  const id = bId(req);
  const todayStats = invoiceSum(id, 'AND date >= ? AND date < ?', [todayRange.start, todayRange.end]);
  const yStats = invoiceSum(id, 'AND date >= ? AND date < ?', [yRange.start, yRange.end]);
  const monthStats = invoiceSum(id, 'AND date >= ?', [monthStartStamp]);
  const prevMonth = invoiceSum(id, 'AND date >= ? AND date <= ?', [prevRange.start, prevRange.end]);
  const monthExpenses = db.prepare('SELECT COALESCE(SUM(amount),0) AS total FROM expenses WHERE business_id = ? AND date >= ?').get(id, monthStartStamp);
  const outstandingAgg = db.prepare(`SELECT COALESCE(SUM(grand_total - paid),0) AS total, COUNT(*) AS n FROM invoices WHERE business_id = ? AND status != 'paid'`).get(id);
  const stockAgg = db.prepare('SELECT COALESCE(SUM(stock * cost),0) AS value, COUNT(*) AS units FROM products WHERE business_id = ?').get(id);
  const todayItems = db.prepare('SELECT COALESCE(SUM(qty),0) AS qty FROM invoice_items WHERE business_id = ? AND date >= ? AND date < ?').get(id, todayRange.start, todayRange.end);

  const lowStockDocs = db.prepare('SELECT * FROM products WHERE business_id = ? AND stock <= reorder_level ORDER BY stock ASC LIMIT 8').all(id);
  const lowStock = withCategoryInfo(req, lowStockDocs);
  const lowStockCount = db.prepare('SELECT COUNT(*) AS n FROM products WHERE business_id = ? AND stock <= reorder_level').get(id).n;
  const expiringSoon = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(qty),0) AS units FROM batches WHERE business_id = ? AND qty > 0 AND exp_date != '' AND exp_date >= ? AND exp_date <= date(?, '+30 day')`).get(id, today, today);
  const expiredBatches = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(qty),0) AS units FROM batches WHERE business_id = ? AND qty > 0 AND exp_date != '' AND exp_date < ?`).get(id, today);

  const topProducts = db.prepare(`SELECT name, SUM(qty) AS qty, SUM(line_total) AS revenue
    FROM invoice_items WHERE business_id = ? AND date >= ? GROUP BY name ORDER BY qty DESC LIMIT 6`)
    .all(id, `${last30From} 00:00:00`)
    .map((r) => ({ name: r.name, qty: round2(r.qty), revenue: round2(r.revenue) }));

  const recentInvoices = serAll(db.prepare('SELECT invoice_no, customer_name, grand_total, paid, status, payment_method, date FROM invoices WHERE business_id = ? ORDER BY seq DESC LIMIT 6').all(id));
  const ticker = serAll(db.prepare('SELECT invoice_no, customer_name, grand_total, payment_method, date FROM invoices WHERE business_id = ? ORDER BY seq DESC LIMIT 10').all(id));

  const salesByDayRows = db.prepare(`SELECT substr(date, 1, 10) AS day, SUM(grand_total) AS total, COUNT(*) AS invoices
    FROM invoices WHERE business_id = ? AND date >= ? GROUP BY day`).all(id, `${last30From} 00:00:00`);
  const series = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const key = isoDate(d);
    const found = salesByDayRows.find((r) => r.day === key);
    series.push({ day: key, total: found ? round2(found.total) : 0, invoices: found ? found.invoices : 0 });
  }

  const paymentModes = db.prepare(`SELECT payment_method AS method, SUM(grand_total) AS total, COUNT(*) AS n
    FROM invoices WHERE business_id = ? AND date >= ? GROUP BY payment_method ORDER BY total DESC`)
    .all(id, monthStartStamp).map((p) => ({ method: p.method, total: round2(p.total), n: p.n }));

  const profitAgg = db.prepare('SELECT COALESCE(SUM(taxable - qty * cost),0) AS profit FROM invoice_items WHERE business_id = ? AND date >= ?').get(id, monthStartStamp);

  const expensesTotal = round2(monthExpenses.total);
  res.json({
    today: { sales: round2(todayStats.sales), invoices: todayStats.invoices, items: round2(todayItems.qty) },
    yesterday: { sales: round2(yStats.sales), invoices: yStats.invoices },
    month: {
      sales: round2(monthStats.sales), invoices: monthStats.invoices,
      expenses: expensesTotal,
      profit: round2(profitAgg.profit - expensesTotal),
    },
    prevMonthSales: round2(prevMonth.sales),
    outstanding: { total: round2(outstandingAgg.total), invoices: outstandingAgg.n },
    stockValue: round2(stockAgg.value),
    lowStock,
    lowStockCount,
    expiringSoon: { batches: expiringSoon.n, units: round2(expiringSoon.units) },
    expiredBatches: { batches: expiredBatches.n, units: round2(expiredBatches.units) },
    topProducts,
    recentInvoices,
    ticker,
    salesByDay: series,
    paymentModes,
  });
}));

// ============================================================ products
const productSchema = z.object({
  sku: z.string().trim().min(1).max(60),
  barcode: z.string().trim().max(64).optional().default(''),
  name: z.string().trim().min(2).max(200),
  category_id: z.string().refine((v) => isValidId(v) || v === '', 'Bad category').nullable().optional().transform((v) => v || null),
  unit: z.string().trim().min(1).max(20).default('pcs'),
  price: z.number().min(0),
  cost: z.number().min(0).default(0),
  tax_rate: z.number().min(0).max(100).default(0),
  bv: z.number().min(0).max(1000000).optional().default(0),
  track_batches: z.boolean().optional().default(false),
  hsn: z.string().trim().max(8).regex(/^(\d{4}(\d{2}(\d{2})?)?)?$/, 'HSN must be 4, 6 or 8 digits').optional().default(''),
  stock: z.number().min(0).default(0),
  reorder_level: z.number().min(0).default(0),
  favorite: z.boolean().optional().default(false),
});

app.get('/api/products', requireAuth, asyncRoute(async (req, res) => {
  const { q: search, category_id, stock, sort } = req.query;
  const where = ['business_id = ?'];
  const params = [bId(req)];
  if (search) {
    const term = likeTerm(escapeSearch(search));
    where.push("(lower(name) LIKE lower(?) ESCAPE '\\' OR lower(sku) LIKE lower(?) ESCAPE '\\' OR lower(barcode) LIKE lower(?) ESCAPE '\\')");
    params.push(term, term, term);
  }
  if (category_id && isValidId(category_id)) { where.push('category_id = ?'); params.push(category_id); }
  if (stock === 'low') where.push('stock > 0 AND stock <= reorder_level');
  if (stock === 'out') where.push('stock <= 0');
  const order = sort === 'price' ? 'price DESC' : sort === 'stock' ? 'stock ASC' : 'name ASC';
  const docs = db.prepare(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY ${order}`).all(...params);
  res.json(withCategoryInfo(req, docs));
}));

app.post('/api/products', requireAuth, asyncRoute(async (req, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || 'Check the product fields.' });
  const d = parsed.data;
  try {
    const product = db.transaction(() => {
      const pid = newId();
      db.prepare(`INSERT INTO products (id, business_id, sku, barcode, name, category_id, unit, price, cost, tax_rate, bv, track_batches, hsn, stock, reorder_level, favorite, created_at, updated_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(pid, bId(req), d.sku.trim(), d.barcode, d.name, d.category_id, d.unit, d.price, d.cost, d.tax_rate, d.bv ?? 0, d.track_batches ? 1 : 0, d.hsn || '', d.stock, d.reorder_level, d.favorite ? 1 : 0, nowLocal(), nowLocal());
      if (d.stock > 0) {
        db.prepare('INSERT INTO stock_movements (id, business_id, product_id, delta, reason, ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(newId(), bId(req), pid, d.stock, 'opening', 'Opening stock', nowLocal());
      }
      return db.prepare('SELECT * FROM products WHERE id = ?').get(pid);
    })();
    res.status(201).json(L(product));
  } catch (err) {
    if (isDup(err)) return res.status(409).json({ error: `SKU “${d.sku}” already exists.` });
    throw err;
  }
}));

app.put('/api/products/:id', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad product id.' });
  const existing = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(id, bId(req));
  if (!existing) return res.status(404).json({ error: 'Product not found.' });
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || 'Check the product fields.' });
  const d = parsed.data;
  const prevStock = existing.stock;
  try {
    db.transaction(() => {
      db.prepare(`UPDATE products SET sku=?, barcode=?, name=?, category_id=?, unit=?, price=?, cost=?, tax_rate=?, bv=?, track_batches=?, hsn=?, stock=?, reorder_level=?, favorite=?, updated_at=? WHERE id = ?`)
        .run(d.sku.trim(), d.barcode, d.name, d.category_id, d.unit, d.price, d.cost, d.tax_rate, d.bv ?? 0, d.track_batches ? 1 : 0, d.hsn || '', d.stock, d.reorder_level, d.favorite ? 1 : 0, nowLocal(), id);
      const delta = round2(d.stock - prevStock);
      if (delta !== 0) {
        db.prepare('INSERT INTO stock_movements (id, business_id, product_id, delta, reason, ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(newId(), bId(req), id, delta, 'adjustment', 'Manual edit', nowLocal());
      }
      const changes = [];
      if (existing.price !== d.price) changes.push(`price ₹${existing.price}→₹${d.price}`);
      if ((existing.bv || 0) !== (d.bv ?? 0)) changes.push(`bv ${existing.bv || 0}→${d.bv ?? 0}`);
      if (!!existing.track_batches !== !!d.track_batches) changes.push(d.track_batches ? 'batch tracking ON' : 'batch tracking OFF');
      if (existing.name !== d.name) changes.push(`renamed to “${d.name}”`);
      if (changes.length) audit(req, 'product.update', d.sku.trim(), changes.join(' · '));
    })();
    res.json(L(db.prepare('SELECT * FROM products WHERE id = ?').get(id)));
  } catch (err) {
    if (isDup(err)) return res.status(409).json({ error: `SKU “${d.sku}” already exists.` });
    throw err;
  }
}));

app.delete('/api/products/:id', requireAdmin, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad product id.' });
  const existing = db.prepare('SELECT sku, name FROM products WHERE id = ? AND business_id = ?').get(id, bId(req));
  const used = db.prepare('SELECT (SELECT COUNT(*) FROM invoice_items WHERE business_id = ? AND product_id = ?) + (SELECT COUNT(*) FROM purchase_items WHERE business_id = ? AND product_id = ?) AS n')
    .get(bId(req), id, bId(req), id).n;
  if (used > 0) return res.status(409).json({ error: 'This product is used in saved bills, so it can’t be deleted. Set its stock to 0 instead.' });
  audit(req, 'product.delete', existing?.sku || id, existing?.name || '');
  db.prepare('DELETE FROM products WHERE id = ? AND business_id = ?').run(id, bId(req));
  res.json({ ok: true });
}));

app.post('/api/products/:id/adjust-stock', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad product id.' });
  const parsed = z.object({
    delta: z.number().refine((n) => n !== 0, 'Enter a non-zero quantity.').refine((n) => Math.abs(n) < 1000000),
    reason: z.string().trim().max(120).default('Adjustment'),
    batch_id: z.string().trim().max(40).optional().default(''),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || 'Check the adjustment.' });
  // atomic guarded increment — cannot drive stock negative
  const info = db.prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ? AND business_id = ? AND stock >= ?')
    .run(parsed.data.delta, nowLocal(), id, bId(req), -parsed.data.delta);
  if (info.changes === 0) {
    const p = db.prepare('SELECT stock, unit FROM products WHERE id = ? AND business_id = ?').get(id, bId(req));
    if (!p) return res.status(404).json({ error: 'Product not found.' });
    return res.status(400).json({ error: `Not enough stock — only ${p.stock} ${p.unit} left.` });
  }
  if (parsed.data.batch_id) {
    // write-off against one batch only (e.g. expired); clamp at zero, never negative
    db.prepare('UPDATE batches SET qty = MAX(0, round(qty + ?, 6)) WHERE id = ? AND business_id = ?').run(parsed.data.delta, parsed.data.batch_id, bId(req));
  }
  db.prepare('INSERT INTO stock_movements (id, business_id, product_id, delta, reason, ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(newId(), bId(req), id, parsed.data.delta, 'adjustment', parsed.data.reason, nowLocal());
  audit(req, parsed.data.delta < 0 ? 'stock.writeoff' : 'stock.adjust', id, `${parsed.data.delta > 0 ? '+' : ''}${parsed.data.delta} · ${parsed.data.reason}${parsed.data.batch_id ? ' · batch' : ''}`);
  res.json(L(db.prepare('SELECT * FROM products WHERE id = ?').get(id)));
}));

app.get('/api/products/:id/movements', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad product id.' });
  const movements = db.prepare('SELECT * FROM stock_movements WHERE business_id = ? AND product_id = ? ORDER BY seq DESC LIMIT 60').all(bId(req), id);
  res.json(LAll(movements));
}));

// ============================================================ categories
app.get('/api/categories', requireAuth, asyncRoute(async (req, res) => {
  const cats = db.prepare('SELECT * FROM categories WHERE business_id = ? ORDER BY name ASC').all(bId(req));
  const counts = db.prepare('SELECT category_id, COUNT(*) AS n FROM products WHERE business_id = ? GROUP BY category_id').all(bId(req));
  const countByCat = new Map(counts.map((c) => [c.category_id, c.n]));
  res.json(cats.map((c) => ({ ...ser(c), product_count: countByCat.get(c.id) || 0 })));
}));

app.post('/api/categories', requireAuth, asyncRoute(async (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().default('#a3e635') }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Give the category a name.' });
  try {
    const id = newId();
    db.prepare('INSERT INTO categories (id, business_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, bId(req), parsed.data.name, parsed.data.color, nowLocal());
    res.status(201).json(L(db.prepare('SELECT * FROM categories WHERE id = ?').get(id)));
  } catch (err) {
    if (isDup(err)) return res.status(409).json({ error: 'That category already exists.' });
    throw err;
  }
}));

app.put('/api/categories/:id', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad category id.' });
  const parsed = z.object({ name: z.string().trim().min(2).max(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Give the category a name.' });
  try {
    const info = db.prepare('UPDATE categories SET name = ?, color = COALESCE(?, color) WHERE id = ? AND business_id = ?')
      .run(parsed.data.name, parsed.data.color || null, id, bId(req));
    if (info.changes === 0) return res.status(404).json({ error: 'Category not found.' });
    res.json(L(db.prepare('SELECT * FROM categories WHERE id = ?').get(id)));
  } catch (err) {
    if (isDup(err)) return res.status(409).json({ error: 'That category already exists.' });
    throw err;
  }
}));

app.delete('/api/categories/:id', requireAdmin, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad category id.' });
  const used = db.prepare('SELECT COUNT(*) AS n FROM products WHERE business_id = ? AND category_id = ?').get(bId(req), id).n;
  if (used > 0) return res.status(409).json({ error: 'Move its products to another category first.' });
  db.prepare('DELETE FROM categories WHERE id = ? AND business_id = ?').run(id, bId(req));
  res.json({ ok: true });
}));

// ============================================================ customers & suppliers
const personSchema = z.object({
  name: z.string().trim().min(2, 'Enter the name.').max(120),
  phone: z.string().trim().max(20).optional().default(''),
  email: z.string().trim().email('Enter a valid email.').max(120).optional().or(z.literal('')).default(''),
  gstin: z.string().trim().max(20).optional().default(''),
  address: z.string().trim().max(240).optional().default(''),
  city: z.string().trim().max(60).optional().default(''),
  notes: z.string().trim().max(400).optional().default(''),
});

function peopleRouter({ table, label, kind }) {
  const base = `/api/${label}`;

  app.get(base, requireAuth, asyncRoute(async (req, res) => {
    const { q: search } = req.query;
    const where = ['business_id = ?'];
    const params = [bId(req)];
    if (search) {
      const term = likeTerm(escapeSearch(search));
      where.push("(lower(name) LIKE lower(?) ESCAPE '\\' OR lower(phone) LIKE lower(?) ESCAPE '\\' OR lower(city) LIKE lower(?) ESCAPE '\\')");
      params.push(term, term, term);
    }
    const docs = db.prepare(`SELECT * FROM ${table} WHERE ${where.join(' AND ')} ORDER BY name ASC`).all(...params);
    if (kind === 'customers') {
      const stats = db.prepare(`SELECT customer_id, COUNT(*) AS bill_count, SUM(grand_total) AS total_spent,
          SUM(grand_total - paid) AS outstanding, MAX(date) AS last_visit
        FROM invoices WHERE business_id = ? GROUP BY customer_id`).all(bId(req));
      const byId = new Map(stats.map((s) => [s.customer_id, s]));
      return res.json(docs.map((d) => {
        const s = byId.get(d.id);
        return { ...ser(d), bill_count: s?.bill_count || 0, total_spent: round2(s?.total_spent || 0), outstanding: round2(s?.outstanding || 0), last_visit: s?.last_visit || null };
      }));
    }
    const stats = db.prepare(`SELECT supplier_id, COUNT(*) AS purchase_count, SUM(grand_total) AS total_purchased
      FROM purchases WHERE business_id = ? GROUP BY supplier_id`).all(bId(req));
    const byId = new Map(stats.map((s) => [s.supplier_id, s]));
    res.json(docs.map((d) => {
      const s = byId.get(d.id);
      return { ...ser(d), purchase_count: s?.purchase_count || 0, total_purchased: round2(s?.total_purchased || 0) };
    }));
  }));

  app.post(base, requireAuth, asyncRoute(async (req, res) => {
    const parsed = personSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || `Check the ${label.slice(0, -1)} details.` });
    const d = parsed.data;
    const id = newId();
    db.prepare(`INSERT INTO ${table} (id, business_id, name, phone, email, gstin, address, city, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, bId(req), d.name, d.phone, d.email, d.gstin.toUpperCase(), d.address, d.city, d.notes, nowLocal());
    res.status(201).json(L(db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id)));
  }));

  app.put(`${base}/:id`, requireAuth, asyncRoute(async (req, res) => {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ error: 'Bad id.' });
    const parsed = personSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || 'Check the details.' });
    const d = parsed.data;
    const info = db.prepare(`UPDATE ${table} SET name=?, phone=?, email=?, gstin=?, address=?, city=?, notes=? WHERE id = ? AND business_id = ?`)
      .run(d.name, d.phone, d.email, d.gstin.toUpperCase(), d.address, d.city, d.notes, id, bId(req));
    if (info.changes === 0) return res.status(404).json({ error: 'Not found.' });
    res.json(L(db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id)));
  }));

  app.delete(`${base}/:id`, requireAdmin, asyncRoute(async (req, res) => {
    const { id } = req.params;
    if (!isValidId(id)) return res.status(400).json({ error: 'Bad id.' });
    db.transaction(() => {
      if (label === 'customers') {
        db.prepare('UPDATE invoices SET customer_id = NULL WHERE business_id = ? AND customer_id = ?').run(bId(req), id);
      } else {
        db.prepare('UPDATE purchases SET supplier_id = NULL WHERE business_id = ? AND supplier_id = ?').run(bId(req), id);
      }
      db.prepare(`DELETE FROM ${table} WHERE id = ? AND business_id = ?`).run(id, bId(req));
    })();
    res.json({ ok: true });
  }));
}

peopleRouter({ table: 'customers', label: 'customers', kind: 'customers' });
// customer detail — bills history + stats
app.get('/api/customers/:id', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad id.' });
  const customer = db.prepare('SELECT * FROM customers WHERE id = ? AND business_id = ?').get(id, bId(req));
  if (!customer) return res.status(404).json({ error: 'Customer not found.' });
  const s = db.prepare(`SELECT COUNT(*) AS bill_count, COALESCE(SUM(grand_total),0) AS total_spent,
      COALESCE(SUM(grand_total - paid),0) AS outstanding, MAX(date) AS last_visit,
      COALESCE((SELECT SUM(ii.bv * ii.qty) FROM invoice_items ii JOIN invoices i2 ON i2.id = ii.invoice_id WHERE i2.customer_id = invoices.customer_id AND ii.business_id = ?), 0) AS bv_earned,
      (SELECT COUNT(*) FROM bv_bills b WHERE b.customer_id = invoices.customer_id AND b.business_id = ?) AS bv_bill_count
    FROM invoices WHERE business_id = ? AND customer_id = ?`).get(bId(req), bId(req), bId(req), id);
  const recent = serAll(db.prepare('SELECT invoice_no, date, grand_total, paid, status, payment_method, bv_total FROM invoices WHERE business_id = ? AND customer_id = ? ORDER BY seq DESC LIMIT 12').all(bId(req), id));
  res.json({
    ...ser(customer),
    stats: { bill_count: s.bill_count, total_spent: round2(s.total_spent), outstanding: round2(s.outstanding), last_visit: s.last_visit, bv_earned: round2(s.bv_earned), bv_bill_count: s.bv_bill_count },
    recentInvoices: recent,
  });
}));
peopleRouter({ table: 'suppliers', label: 'suppliers', kind: 'suppliers' });

// ============================================================ offers (store promotions)
const offerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  cond_type: z.enum(['items', 'amount', 'product_items']),
  cond_value: z.number().positive().max(100000000),
  cond_product_id: z.string().refine((v) => isValidId(v) || v === '' || v == null, 'Bad product').nullable().optional().transform((v) => v || null),
  reward_type: z.enum(['free_items', 'percent_off', 'fixed_off']),
  reward_percent: z.number().min(0).max(100).optional().default(0),
  reward_amount: z.number().min(0).max(10000000).optional().default(0),
  reward_product_id: z.string().refine((v) => isValidId(v) || v === '' || v == null, 'Bad product').nullable().optional().transform((v) => v || null),
  active: z.boolean().optional().default(true),
  items: z.array(z.object({
    product_id: z.string().refine((v) => isValidId(v), 'Bad product'),
    qty: z.number().positive().max(1000),
  })).max(10).optional().default([]),
});

function loadOfferItems(businessId, offerId) {
  return db.prepare(`SELECT oi.product_id, oi.qty, p.name, p.sku, p.price, p.bv, p.stock, p.unit
    FROM offer_items oi JOIN products p ON p.id = oi.product_id
    WHERE oi.business_id = ? AND oi.offer_id = ? ORDER BY oi.seq ASC`).all(businessId, offerId).map(ser);
}

function offerSemanticsError(d) {
  if (d.cond_type === 'product_items' && !d.cond_product_id) return 'Pick the product this offer counts.';
  if (d.reward_type === 'free_items' && !(d.items || []).length) return 'Add at least one free item for this offer.';
  if (d.reward_type === 'percent_off' && !(d.reward_percent > 0)) return 'Enter the discount percentage (1–100).';
  if (d.reward_type === 'fixed_off' && !(d.reward_amount > 0)) return 'Enter the flat discount amount.';
  return null;
}

function validateOfferRefs(businessId, d) {
  const refIds = [d.cond_product_id, d.reward_product_id, ...(d.items || []).map((i) => i.product_id)].filter(Boolean);
  for (const rid of refIds) {
    const found = db.prepare('SELECT id FROM products WHERE id = ? AND business_id = ?').get(rid, businessId);
    if (!found) return 'One of the products no longer exists.';
  }
  return null;
}

function writeOffer(businessId, offerId, d) {
  db.prepare(`UPDATE offers SET name=?, cond_type=?, cond_value=?, cond_product_id=?, reward_type=?, reward_percent=?, reward_amount=?, reward_product_id=?, active=? WHERE id = ? AND business_id = ?`)
    .run(d.name, d.cond_type, d.cond_value, d.cond_product_id, d.reward_type, d.reward_percent, d.reward_amount, d.reward_product_id, d.active ? 1 : 0, offerId, businessId);
  db.prepare('DELETE FROM offer_items WHERE business_id = ? AND offer_id = ?').run(businessId, offerId);
  for (const it of d.items || []) {
    db.prepare('INSERT INTO offer_items (id, business_id, offer_id, product_id, qty, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(newId(), businessId, offerId, it.product_id, it.qty, nowLocal());
  }
}

app.get('/api/offers', requireAuth, asyncRoute(async (req, res) => {
  const rows = db.prepare('SELECT * FROM offers WHERE business_id = ? ORDER BY seq DESC').all(bId(req));
  res.json(rows.map((o) => ({ ...ser(o), items: loadOfferItems(bId(req), o.id) })));
}));

app.post('/api/offers', requireAuth, asyncRoute(async (req, res) => {
  const parsed = offerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || 'Check the offer.' });
  const d = parsed.data;
  const sem = offerSemanticsError(d);
  if (sem) return res.status(400).json({ error: sem });
  const refErr = validateOfferRefs(bId(req), d);
  if (refErr) return res.status(400).json({ error: refErr });
  const oid = newId();
  db.transaction(() => {
    db.prepare(`INSERT INTO offers (id, business_id, name, cond_type, cond_value, cond_product_id, reward_type, reward_percent, reward_amount, reward_product_id, active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(oid, bId(req), d.name, d.cond_type, d.cond_value, d.cond_product_id, d.reward_type, d.reward_percent, d.reward_amount, d.reward_product_id, d.active ? 1 : 0, nowLocal());
    for (const it of d.items || []) {
      db.prepare('INSERT INTO offer_items (id, business_id, offer_id, product_id, qty, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(newId(), bId(req), oid, it.product_id, it.qty, nowLocal());
    }
  })();
  const created = db.prepare('SELECT * FROM offers WHERE id = ?').get(oid);
  res.status(201).json({ ...ser(created), items: loadOfferItems(bId(req), oid) });
}));

app.put('/api/offers/:id', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad offer id.' });
  const existing = db.prepare('SELECT * FROM offers WHERE id = ? AND business_id = ?').get(id, bId(req));
  if (!existing) return res.status(404).json({ error: 'Offer not found.' });
  const parsed = offerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || 'Check the offer.' });
  const d = parsed.data;
  const sem = offerSemanticsError(d);
  if (sem) return res.status(400).json({ error: sem });
  const refErr = validateOfferRefs(bId(req), d);
  if (refErr) return res.status(400).json({ error: refErr });
  db.transaction(() => writeOffer(bId(req), id, d))();
  const updated = db.prepare('SELECT * FROM offers WHERE id = ?').get(id);
  res.json({ ...ser(updated), items: loadOfferItems(bId(req), id) });
}));

app.delete('/api/offers/:id', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad offer id.' });
  db.prepare('DELETE FROM offer_items WHERE business_id = ? AND offer_id = ?').run(bId(req), id);
  const info = db.prepare('DELETE FROM offers WHERE id = ? AND business_id = ?').run(id, bId(req));
  if (!info.changes) return res.status(404).json({ error: 'Offer not found.' });
  res.json({ ok: true });
}));

// ============================================================ invoices
function getInvoiceFull(businessId, id) {
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ? AND business_id = ?').get(id, businessId);
  if (!invoice) return null;
  const items = db.prepare('SELECT * FROM invoice_items WHERE business_id = ? AND invoice_id = ? ORDER BY seq ASC').all(businessId, id);
  const payments = db.prepare('SELECT * FROM payments WHERE business_id = ? AND invoice_id = ? ORDER BY seq ASC').all(businessId, id);
  const customer = invoice.customer_id ? db.prepare('SELECT phone, gstin, address, city FROM customers WHERE id = ? AND business_id = ?').get(invoice.customer_id, businessId) : null;
  const bvBill = db.prepare('SELECT * FROM bv_bills WHERE business_id = ? AND invoice_id = ?').get(businessId, id);
  const bvItems = bvBill ? db.prepare('SELECT * FROM bv_bill_items WHERE business_id = ? AND bv_bill_id = ? ORDER BY seq ASC').all(businessId, bvBill.id) : [];
  return {
    ...ser(invoice),
    customer_phone: customer?.phone || '',
    customer_gstin: customer?.gstin || '',
    customer_address: customer?.address || '',
    customer_city: customer?.city || '',
    items: serAll(items),
    payments: serAll(payments),
    bv_bill: bvBill ? { ...ser(bvBill), items: serAll(bvItems) } : null,
  };
}

app.get('/api/invoices', requireAuth, asyncRoute(async (req, res) => {
  const { q: search, status, from, to, page = '1', pageSize = '20' } = req.query;
  const where = ['business_id = ?'];
  const params = [bId(req)];
  if (search) {
    const term = likeTerm(escapeSearch(search));
    where.push("(lower(invoice_no) LIKE lower(?) ESCAPE '\\' OR lower(customer_name) LIKE lower(?) ESCAPE '\\')");
    params.push(term, term);
  }
  if (status && ['paid', 'partial', 'unpaid'].includes(status)) { where.push('status = ?'); params.push(status); }
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push('date >= ?'); params.push(`${from} 00:00:00`); }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push('date <= ?'); params.push(`${to} 23:59:59.999`); }
  const total = db.prepare(`SELECT COUNT(*) AS n FROM invoices WHERE ${where.join(' AND ')}`).get(...params).n;
  const ps = Math.min(100, Math.max(1, Number(pageSize) || 20));
  const pg = Math.max(1, Number(page) || 1);
  const docs = db.prepare(`SELECT invoice_no, customer_name, date, subtotal, discount, tax_total, grand_total, paid, status, payment_method, id
    FROM invoices WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ? OFFSET ?`).all(...params, ps, (pg - 1) * ps);
  res.json({ rows: serAll(docs), total, page: pg, pageSize: ps });
}));

app.get('/api/invoices/:id', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad bill id.' });
  const invoice = getInvoiceFull(bId(req), id);
  if (!invoice) return res.status(404).json({ error: 'Bill not found.' });
  const business = db.prepare('SELECT * FROM businesses WHERE id = ?').get(bId(req));
  res.json({ ...invoice, business: ser(business) });
}));

const invoiceItemSchema = z.object({
  product_id: z.string().refine((v) => isValidId(v) || v === '' || v == null, 'Bad product').nullable().optional().transform((v) => v || null),
  name: z.string().trim().min(1).max(200),
  qty: z.number().positive().max(100000),
  price: z.number().min(0).max(100000000),
  discount: z.number().min(0).max(100).optional().default(0),
  tax_rate: z.number().min(0).max(100).optional().default(0),
  // BV: units from an offer (free or on-offer discount) carry zero business value
  is_free: z.boolean().optional().default(false),
  offer_id: z.string().trim().max(40).optional().default(''),
});

const invoiceSchema = z.object({
  customer_id: z.string().refine((v) => isValidId(v) || v === '' || v == null, 'Bad customer').nullable().optional().transform((v) => v || null),
  customer_name: z.string().trim().max(120).nullable().optional(),
  is_interstate: z.boolean().optional().default(false),
  discount: z.number().min(0).max(10000000).optional().default(0),
  offer_discount: z.number().min(0).max(10000000).optional().default(0),
  payment_method: z.enum(['cash', 'upi', 'card', 'bank', 'credit']),
  paid: z.number().min(0).max(100000000).nullable().optional(),
  notes: z.string().trim().max(500).optional().default(''),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/, 'Bad date').optional(),
  items: z.array(invoiceItemSchema).min(1, 'Add at least one item.').max(200),
});

app.post('/api/invoices', requireAuth, asyncRoute(async (req, res) => {
  const parsed = invoiceSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || 'Check the bill details.' });
  const d = parsed.data;
  const id = bId(req);

  try {
    const created = db.transaction(() => {
      // ---- pass 1: compute lines and atomically reserve stock ----
      const lines = [];
      let gross = 0, taxableSum = 0, taxSum = 0, bvSum = 0;
      let anyBvProduct = false;
      for (const item of d.items) {
        let prod = null;
        if (item.product_id) {
          const r = db.prepare('UPDATE products SET stock = stock - ?, updated_at = ? WHERE id = ? AND business_id = ? AND stock >= ?')
            .run(item.qty, nowLocal(), item.product_id, id, item.qty);
          if (r.changes === 0) {
            const any = db.prepare('SELECT stock, unit, name FROM products WHERE id = ? AND business_id = ?').get(item.product_id, id);
            throw httpError(400, any
              ? `Only ${any.stock} ${any.unit} of “${any.name}” in stock.`
              : 'A product in the bill no longer exists.');
          }
          prod = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id);
        }
        const calc = computeLine(item);
        // BV: only products carrying BV earn it — and any unit tied to an offer earns 0
        const prodBv = prod?.bv || 0;
        const bvUnit = (item.is_free || item.offer_id) ? 0 : round2(prodBv);
        const lineBv = round2(bvUnit * item.qty);
        if (prodBv > 0) anyBvProduct = true;
        bvSum = round2(bvSum + lineBv);
        gross = round2(gross + calc.gross);
        taxableSum = round2(taxableSum + calc.taxable);
        taxSum = round2(taxSum + calc.tax);
        lines.push({ item, calc, prod, bvUnit, lineBv });
      }

      // ---- batch pass (FEFO): batch-tracked products must sell from unexpired batches first ----
      const today = isoDate();
      for (const { item, prod } of lines) {
        if (!prod?.track_batches) continue;
        const batches = db.prepare(`SELECT * FROM batches WHERE business_id = ? AND product_id = ? AND qty > 0
          ORDER BY CASE WHEN exp_date = '' THEN '9999-12-31' ELSE exp_date END ASC, created_at ASC`).all(id, prod.id);
        const usable = batches.filter((b) => b.exp_date === '' || b.exp_date >= today);
        const batchTotal = batches.reduce((sum, b) => sum + b.qty, 0);
        // units bought before batch tracking existed / never batched — a legacy pool
        const unbatched = Math.max(0, round2(prod.stock + item.qty - batchTotal));
        const nonExpiredQty = round2(usable.reduce((sum, b) => sum + b.qty, 0) + unbatched);
        if (nonExpiredQty + 1e-9 < item.qty) {
          throw httpError(400, `Only ${nonExpiredQty} unexpired unit${nonExpiredQty === 1 ? '' : 's'} of “${prod.name}” — expired batches cannot be sold. Write off expired stock in Products → Adjust.`);
        }
        let remaining = item.qty;
        for (const b of usable) {
          if (remaining <= 0) break;
          const take = Math.min(b.qty, remaining);
          if (take > 0) db.prepare('UPDATE batches SET qty = round(qty - ?, 6) WHERE id = ?').run(take, b.id);
          remaining = round2(remaining - take);
        }
      }

      const { cgst, sgst, igst } = gstSplit(taxSum, d.is_interstate);
      const offerDiscount = round2(d.offer_discount || 0);
      const grand = Math.max(0, round2(taxableSum + taxSum - d.discount - offerDiscount));
      const paid = d.paid == null ? (d.payment_method === 'credit' ? 0 : grand) : Math.min(d.paid, grand);
      const status = invoiceStatus(paid, grand);

      const business = db.prepare('SELECT invoice_prefix, bv_enabled FROM businesses WHERE id = ?').get(id);
      const seq = nextCounter(id, 'invoice');
      const invoiceNo = `${business?.invoice_prefix || 'INV'}-${String(seq).padStart(4, '0')}`;
      const stamp = d.date || nowLocal();
      let customerName = d.customer_name?.trim() || 'Walk-in Customer';
      if (d.customer_id) {
        const c = db.prepare('SELECT name FROM customers WHERE id = ? AND business_id = ?').get(d.customer_id, id);
        customerName = c?.name || customerName;
      }

      const invoiceId = newId();
      db.prepare(`INSERT INTO invoices (id, business_id, invoice_no, customer_id, customer_name, is_interstate, date,
          subtotal, discount, taxable, cgst, sgst, igst, tax_total, grand_total, paid, bv_total, offer_discount, payment_method, status, notes, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(invoiceId, id, invoiceNo, d.customer_id, customerName, d.is_interstate ? 1 : 0, stamp,
          gross, d.discount, taxableSum, cgst, sgst, igst, taxSum, grand, paid, bvSum, offerDiscount, d.payment_method, status, d.notes, req.user.name, stamp);

      for (const { item, calc, prod, bvUnit } of lines) {
        db.prepare(`INSERT INTO invoice_items (id, business_id, invoice_id, product_id, name, qty, price, cost, discount, tax_rate, taxable, tax_amount, line_total, bv, hsn, offer_id, is_free, date)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(newId(), id, invoiceId, prod ? prod.id : null, item.name, item.qty, item.price, prod?.cost ?? 0,
            item.discount || 0, item.tax_rate || 0, calc.taxable, calc.tax, calc.lineTotal, bvUnit, prod?.hsn || '', item.offer_id || '', item.is_free ? 1 : 0, stamp);
      }

      // ---- BV bill: only when BV is on and at least one billed product carries BV ----
      if (business?.bv_enabled && anyBvProduct) {
        const bvBillId = newId();
        const bvBillNo = `BV-${invoiceNo}`;
        db.prepare(`INSERT INTO bv_bills (id, business_id, invoice_id, bv_bill_no, date, customer_id, customer_name, total_bv, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(bvBillId, id, invoiceId, bvBillNo, stamp, d.customer_id, customerName, bvSum, stamp);
        for (const { item, prod, bvUnit, lineBv } of lines) {
          db.prepare(`INSERT INTO bv_bill_items (id, business_id, bv_bill_id, product_id, name, qty, bv_unit, line_bv, is_free, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(newId(), id, bvBillId, prod ? prod.id : null, item.name, item.qty, bvUnit, lineBv, item.is_free ? 1 : 0, stamp);
        }
      }
      for (const { item, prod } of lines) {
        if (!prod) continue;
        db.prepare('INSERT INTO stock_movements (id, business_id, product_id, delta, reason, ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(newId(), id, prod.id, -item.qty, 'sale', invoiceNo, stamp);
      }
      if (paid > 0) {
        db.prepare('INSERT INTO payments (id, business_id, invoice_id, amount, method, note, date) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(newId(), id, invoiceId, paid, d.payment_method === 'credit' ? 'cash' : d.payment_method, 'Bill payment', stamp);
      }
      return invoiceId;
    })();
    res.status(201).json(getInvoiceFull(id, created));
  } catch (err) {
    if (err.expose) return res.status(err.status || 400).json({ error: err.message });
    if (isDup(err)) return res.status(409).json({ error: 'Invoice number clash — please retry.' });
    throw err;
  }
}));

app.post('/api/invoices/:id/payments', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad bill id.' });
  const parsed = z.object({ amount: z.number().positive(), method: z.enum(['cash', 'upi', 'card', 'bank']).default('cash'), note: z.string().trim().max(200).optional().default('') }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid payment.' });
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ? AND business_id = ?').get(id, bId(req));
  if (!invoice) return res.status(404).json({ error: 'Bill not found.' });
  const remaining = round2(invoice.grand_total - invoice.paid);
  if (remaining <= 0.5) return res.status(400).json({ error: 'This bill is already fully paid.' });
  if (parsed.data.amount > remaining + 0.5) return res.status(400).json({ error: `Balance due is only ₹${remaining.toFixed(2)}.` });
  db.transaction(() => {
    db.prepare('INSERT INTO payments (id, business_id, invoice_id, amount, method, note, date) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(newId(), bId(req), id, parsed.data.amount, parsed.data.method, parsed.data.note || 'Payment', nowLocal());
    const paid = round2(invoice.paid + parsed.data.amount);
    db.prepare('UPDATE invoices SET paid = ?, status = ? WHERE id = ?').run(paid, invoiceStatus(paid, invoice.grand_total), id);
  })();
  res.json(getInvoiceFull(bId(req), id));
}));

app.delete('/api/invoices/:id', requireAdmin, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad bill id.' });
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ? AND business_id = ?').get(id, bId(req));
  if (!invoice) return res.status(404).json({ error: 'Bill not found.' });
  audit(req, 'invoice.delete', invoice.invoice_no, `grand ₹${invoice.grand_total}`);
  db.transaction(() => {
    const items = db.prepare('SELECT * FROM invoice_items WHERE business_id = ? AND invoice_id = ?').all(bId(req), id);
    for (const item of items) {
      if (item.product_id) {
        db.prepare('UPDATE products SET stock = stock + ?, updated_at = ? WHERE id = ? AND business_id = ?').run(item.qty, nowLocal(), item.product_id, bId(req));
        db.prepare('INSERT INTO stock_movements (id, business_id, product_id, delta, reason, ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(newId(), bId(req), item.product_id, item.qty, 'sale-reversal', invoice.invoice_no, nowLocal());
      }
    }
    db.prepare('DELETE FROM invoice_items WHERE business_id = ? AND invoice_id = ?').run(bId(req), id);
    db.prepare('DELETE FROM payments WHERE business_id = ? AND invoice_id = ?').run(bId(req), id);
    db.prepare('DELETE FROM invoices WHERE id = ?').run(id);
  })();
  res.json({ ok: true });
}));

// ============================================================ purchases
app.get('/api/purchases', requireAuth, asyncRoute(async (req, res) => {
  const { q: search, from, to, page = '1', pageSize = '12' } = req.query;
  const where = ['business_id = ?'];
  const params = [bId(req)];
  if (search) {
    const term = likeTerm(escapeSearch(search));
    where.push("(lower(purchase_no) LIKE lower(?) ESCAPE '\\' OR lower(supplier_name) LIKE lower(?) ESCAPE '\\')");
    params.push(term, term);
  }
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { where.push('date >= ?'); params.push(`${from} 00:00:00`); }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { where.push('date <= ?'); params.push(`${to} 23:59:59.999`); }
  const total = db.prepare(`SELECT COUNT(*) AS n FROM purchases WHERE ${where.join(' AND ')}`).get(...params).n;
  const ps = Math.min(100, Math.max(1, Number(pageSize) || 12));
  const pg = Math.max(1, Number(page) || 1);
  const docs = db.prepare(`SELECT * FROM purchases WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ? OFFSET ?`).all(...params, ps, (pg - 1) * ps);
  const summary = db.prepare('SELECT COALESCE(SUM(grand_total),0) AS total, COUNT(*) AS n FROM purchases WHERE business_id = ?').get(bId(req));
  res.json({ rows: serAll(docs), total, page: pg, pageSize: ps, summary: { total: round2(summary.total), count: summary.n } });
}));

app.get('/api/purchases/:id', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad purchase id.' });
  const purchase = db.prepare('SELECT * FROM purchases WHERE id = ? AND business_id = ?').get(id, bId(req));
  if (!purchase) return res.status(404).json({ error: 'Purchase not found.' });
  const items = db.prepare('SELECT * FROM purchase_items WHERE business_id = ? AND purchase_id = ? ORDER BY seq ASC').all(bId(req), id);
  res.json({ ...ser(purchase), items: serAll(items) });
}));

const purchaseItemSchema = z.object({
  product_id: z.string().refine((v) => isValidId(v), 'Bad product'),
  qty: z.number().positive().max(1000000),
  cost: z.number().min(0).max(100000000),
  tax_rate: z.number().min(0).max(100).optional().default(0),
  batch_no: z.string().trim().max(80).optional().default(''),
  mfg_date: z.string().trim().max(10).optional().default(''),
  exp_date: z.string().trim().max(10).optional().default(''),
});

const purchaseSchema = z.object({
  supplier_id: z.string().refine((v) => isValidId(v) || v === '' || v == null, 'Bad supplier').nullable().optional().transform((v) => v || null),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/).optional(),
  paid: z.number().min(0).nullable().optional(),
  status: z.enum(['received', 'pending']).optional().default('received'),
  notes: z.string().trim().max(500).optional().default(''),
  items: z.array(purchaseItemSchema).min(1, 'Add at least one item.').max(200),
});

app.post('/api/purchases', requireAuth, asyncRoute(async (req, res) => {
  const parsed = purchaseSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || 'Check the purchase.' });
  const d = parsed.data;
  const id = bId(req);
  try {
    const createdId = db.transaction(() => {
      const lines = [];
      let subtotal = 0, taxTotal = 0;
      for (const item of d.items) {
        const prod = db.prepare('SELECT * FROM products WHERE id = ? AND business_id = ?').get(item.product_id, id);
        if (!prod) throw httpError(400, 'A product in the purchase no longer exists.');
        const taxable = round2(item.qty * item.cost);
        const tax = round2((taxable * (item.tax_rate || 0)) / 100);
        subtotal = round2(subtotal + taxable);
        taxTotal = round2(taxTotal + tax);
        lines.push({ item, prod, taxable, tax, total: round2(taxable + tax) });
      }
      const grand = round2(subtotal + taxTotal);
      const paid = d.paid == null ? grand : Math.min(d.paid, grand);
      const business = db.prepare('SELECT purchase_prefix FROM businesses WHERE id = ?').get(id);
      const seq = nextCounter(id, 'purchase');
      const purchaseNo = `${business?.purchase_prefix || 'PUR'}-${String(seq).padStart(4, '0')}`;
      const stamp = d.date || nowLocal();
      let supplierName = '';
      if (d.supplier_id) {
        const s = db.prepare('SELECT name FROM suppliers WHERE id = ? AND business_id = ?').get(d.supplier_id, id);
        supplierName = s?.name || '';
      }
      const purchaseId = newId();
      db.prepare(`INSERT INTO purchases (id, business_id, purchase_no, supplier_id, supplier_name, date, subtotal, tax_total, grand_total, paid, status, notes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(purchaseId, id, purchaseNo, d.supplier_id, supplierName, stamp, subtotal, taxTotal, grand, paid, d.status, d.notes, stamp);
      for (const { item, prod, taxable, tax, total } of lines) {
        db.prepare(`INSERT INTO purchase_items (id, business_id, purchase_id, product_id, name, qty, cost, tax_rate, taxable, tax_amount, line_total)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(newId(), id, purchaseId, prod.id, prod.name, item.qty, item.cost, item.tax_rate || 0, taxable, tax, total);
      }
      if (d.status === 'received') {
        for (const { item, prod } of lines) {
          db.prepare('UPDATE products SET stock = stock + ?, cost = ?, updated_at = ? WHERE id = ? AND business_id = ?')
            .run(item.qty, item.cost, nowLocal(), prod.id, id);
          db.prepare('INSERT INTO stock_movements (id, business_id, product_id, delta, reason, ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(newId(), id, prod.id, item.qty, 'purchase', purchaseNo, stamp);
          if (prod.track_batches && (item.batch_no || item.exp_date)) {
            db.prepare('INSERT INTO batches (id, business_id, product_id, batch_no, mfg_date, exp_date, qty, qty_in, cost, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
              .run(newId(), id, prod.id, item.batch_no || `BATCH-${purchaseNo}`, item.mfg_date || '', item.exp_date || '', item.qty, item.qty, item.cost, stamp);
          }
        }
      }
      return purchaseId;
    })();
    const purchase = db.prepare('SELECT * FROM purchases WHERE id = ?').get(createdId);
    const items = db.prepare('SELECT * FROM purchase_items WHERE business_id = ? AND purchase_id = ? ORDER BY seq ASC').all(id, createdId);
    res.status(201).json({ ...ser(purchase), items: serAll(items) });
  } catch (err) {
    if (err.expose) return res.status(err.status || 400).json({ error: err.message });
    throw err;
  }
}));

app.delete('/api/purchases/:id', requireAdmin, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad purchase id.' });
  const purchase = db.prepare('SELECT * FROM purchases WHERE id = ? AND business_id = ?').get(id, bId(req));
  if (!purchase) return res.status(404).json({ error: 'Purchase not found.' });
  db.transaction(() => {
    const items = db.prepare('SELECT * FROM purchase_items WHERE business_id = ? AND purchase_id = ?').all(bId(req), id);
    for (const item of items) {
      if (item.product_id) {
        db.prepare('UPDATE products SET stock = MAX(0, stock - ?), updated_at = ? WHERE id = ? AND business_id = ?')
          .run(item.qty, nowLocal(), item.product_id, bId(req));
        db.prepare('INSERT INTO stock_movements (id, business_id, product_id, delta, reason, ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(newId(), bId(req), item.product_id, -item.qty, 'purchase-reversal', purchase.purchase_no, nowLocal());
      }
    }
    db.prepare('DELETE FROM purchase_items WHERE business_id = ? AND purchase_id = ?').run(bId(req), id);
    db.prepare('DELETE FROM purchases WHERE id = ?').run(id);
  })();
  res.json({ ok: true });
}));

// ============================================================ expenses
export const EXPENSE_CATEGORIES = ['Rent', 'Salary', 'Utilities', 'Transport', 'Packaging', 'Marketing', 'Repair & Maintenance', 'Miscellaneous'];

app.get('/api/expenses', requireAuth, asyncRoute(async (req, res) => {
  const { q: search, category, month } = req.query;
  const where = ['business_id = ?'];
  const params = [bId(req)];
  if (search) {
    const term = likeTerm(escapeSearch(search));
    where.push("(lower(category) LIKE lower(?) ESCAPE '\\' OR lower(notes) LIKE lower(?) ESCAPE '\\')");
    params.push(term, term);
  }
  if (category) { const term = likeTerm(escapeSearch(category)); where.push("lower(category) LIKE lower(?) ESCAPE '\\'"); params.push(term); }
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    const [yy, mm] = month.split('-').map(Number);
    const next = new Date(yy, mm, 1); // first of next month
    const p = (n) => String(n).padStart(2, '0');
    const nextStamp = `${next.getFullYear()}-${p(next.getMonth() + 1)}-01 00:00:00`;
    where.push('date >= ? AND date < ?');
    params.push(`${month}-01 00:00:00`, nextStamp);
  }
  const rows = db.prepare(`SELECT * FROM expenses WHERE ${where.join(' AND ')} ORDER BY date DESC, seq DESC LIMIT 300`).all(...params);
  const curMonth = isoDate(new Date()).slice(0, 7);
  const monthAgg = db.prepare('SELECT COALESCE(SUM(amount),0) AS total FROM expenses WHERE business_id = ? AND date >= ?').get(bId(req), `${curMonth}-01 00:00:00`);
  const byCategory = db.prepare('SELECT category, COALESCE(SUM(amount),0) AS total FROM expenses WHERE business_id = ? AND date >= ? GROUP BY category ORDER BY total DESC')
    .all(bId(req), `${curMonth}-01 00:00:00`).map((r) => ({ category: r.category, total: round2(r.total) }));
  res.json({ rows: LAll(rows), monthTotal: round2(monthAgg.total), byCategory });
}));

const expenseSchema = z.object({
  category: z.string().trim().min(2).max(80),
  amount: z.number().positive().max(100000000),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/).optional(),
  payment_method: z.enum(['cash', 'upi', 'card', 'bank']).default('cash'),
  notes: z.string().trim().max(300).optional().default(''),
});

app.post('/api/expenses', requireAuth, asyncRoute(async (req, res) => {
  const parsed = expenseSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || 'Check the expense.' });
  const d = parsed.data;
  const stamp = d.date || nowLocal();
  const id = newId();
  db.prepare('INSERT INTO expenses (id, business_id, category, amount, date, payment_method, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, bId(req), d.category, d.amount, stamp, d.payment_method, d.notes, stamp);
  res.status(201).json(L(db.prepare('SELECT * FROM expenses WHERE id = ?').get(id)));
}));

app.put('/api/expenses/:id', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad expense id.' });
  const existing = db.prepare('SELECT * FROM expenses WHERE id = ? AND business_id = ?').get(id, bId(req));
  if (!existing) return res.status(404).json({ error: 'Expense not found.' });
  const parsed = expenseSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || 'Check the expense.' });
  const d = parsed.data;
  db.prepare('UPDATE expenses SET category=?, amount=?, date=?, payment_method=?, notes=? WHERE id = ?')
    .run(d.category, d.amount, d.date || existing.date, d.payment_method, d.notes, id);
  res.json(L(db.prepare('SELECT * FROM expenses WHERE id = ?').get(id)));
}));

app.delete('/api/expenses/:id', requireAdmin, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad expense id.' });
  const exp = db.prepare('SELECT amount, category FROM expenses WHERE id = ? AND business_id = ?').get(id, bId(req));
  if (exp) audit(req, 'expense.delete', exp.category, `₹${exp.amount}`);
  db.prepare('DELETE FROM expenses WHERE id = ? AND business_id = ?').run(id, bId(req));
  res.json({ ok: true });
}));

// ============================================================ reports
function rangeOrDefault(req) {
  const to = req.query.to && /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : isoDate(new Date());
  let from = req.query.from && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : null;
  if (!from) { const d = new Date(); d.setDate(d.getDate() - 29); from = isoDate(d); }
  return { ...rangeBounds(from, to), from, to };
}

app.get('/api/reports/summary', requireAuth, asyncRoute(async (req, res) => {
  const { start, end, from, to } = rangeOrDefault(req);
  const id = bId(req);

  const kpisAgg = db.prepare(`SELECT COUNT(*) AS invoices, COALESCE(SUM(grand_total),0) AS revenue,
      COALESCE(SUM(discount),0) AS discount, COALESCE(SUM(tax_total),0) AS tax, COALESCE(SUM(paid),0) AS collected,
      COALESCE(SUM(bv_total),0) AS bv
    FROM invoices WHERE business_id = ? AND date >= ? AND date <= ?`).get(id, start, end);
  const items = db.prepare('SELECT qty, taxable, tax_rate, tax_amount, line_total, product_id, name, cost FROM invoice_items WHERE business_id = ? AND date >= ? AND date <= ?').all(id, start, end);
  const expensesAgg = db.prepare('SELECT COALESCE(SUM(amount),0) AS total FROM expenses WHERE business_id = ? AND date >= ? AND date <= ?').get(id, start, end);
  const kpis = kpisAgg || { invoices: 0, revenue: 0, discount: 0, tax: 0, collected: 0 };

  // unit cost snapshot lives on the item → profit is exact even after re-pricing
  let itemsSold = 0, grossProfitRaw = 0;
  const topMap = new Map();
  const gstMap = new Map();
  for (const it of items) {
    itemsSold += it.qty;
    grossProfitRaw += it.taxable - it.qty * (it.cost ?? 0);
    const t = topMap.get(it.name) || { name: it.name, qty: 0, revenue: 0 };
    t.qty += it.qty; t.revenue += it.line_total;
    topMap.set(it.name, t);
    const g = gstMap.get(it.tax_rate) || { rate: it.tax_rate, taxable: 0, tax: 0 };
    g.taxable += it.taxable; g.tax += it.tax_amount;
    gstMap.set(it.tax_rate, g);
  }
  const topProducts = [...topMap.values()].map((t) => ({ ...t, qty: round2(t.qty), revenue: round2(t.revenue) }))
    .sort((a, b) => b.revenue - a.revenue).slice(0, 8);
  const gst = [...gstMap.values()].map((g) => ({ rate: g.rate, taxable: round2(g.taxable), tax: round2(g.tax), cgst: round2(g.tax / 2), sgst: round2(g.tax / 2) }))
    .sort((a, b) => a.rate - b.rate);

  const expenseTotal = expensesAgg.total || 0;
  const grossProfit = round2(grossProfitRaw - kpis.discount);

  const days = Math.max(1, Math.round((parseLocalDay(to) - parseLocalDay(from)) / 86400000) + 1);
  const prevTo = parseLocalDay(from); prevTo.setDate(prevTo.getDate() - 1);
  const prevFrom = new Date(prevTo); prevFrom.setDate(prevFrom.getDate() - (days - 1));
  const prevRange = rangeBounds(isoDate(prevFrom), isoDate(prevTo));
  const prevAgg = db.prepare('SELECT COALESCE(SUM(grand_total),0) AS revenue, COUNT(*) AS invoices FROM invoices WHERE business_id = ? AND date >= ? AND date <= ?').get(id, prevRange.start, prevRange.end);

  const dailyRows = db.prepare(`SELECT substr(date, 1, 10) AS day, SUM(grand_total) AS total, COUNT(*) AS invoices
    FROM invoices WHERE business_id = ? AND date >= ? AND date <= ? GROUP BY day`).all(id, start, end);
  const byDay = [];
  for (let d = parseLocalDay(from); d <= parseLocalDay(to); d.setDate(d.getDate() + 1)) {
    const key = isoDate(d);
    const found = dailyRows.find((r) => r.day === key);
    byDay.push({ day: key, total: found ? round2(found.total) : 0, invoices: found ? found.invoices : 0 });
  }

  const byPayment = db.prepare(`SELECT payment_method AS method, SUM(grand_total) AS total, COUNT(*) AS n
    FROM invoices WHERE business_id = ? AND date >= ? AND date <= ? GROUP BY payment_method ORDER BY total DESC`)
    .all(id, start, end).map((r) => ({ method: r.method, total: round2(r.total), n: r.n }));

  // category revenue — needs product → category resolution; fetch maps once
  const productIds = [...new Set(items.filter((i) => i.product_id).map((i) => i.product_id))];
  const catMap = new Map();
  if (productIds.length) {
    const placeholders = productIds.map(() => '?').join(',');
    const products = db.prepare(`SELECT id, category_id FROM products WHERE business_id = ? AND id IN (${placeholders})`).all(id, ...productIds);
    const prodCatId = new Map(products.map((p) => [p.id, p.category_id]));
    const catIds = [...new Set(products.map((p) => p.category_id).filter(Boolean))];
    const catById = new Map();
    if (catIds.length) {
      const cph = catIds.map(() => '?').join(',');
      for (const c of db.prepare(`SELECT * FROM categories WHERE business_id = ? AND id IN (${cph})`).all(id, ...catIds)) catById.set(c.id, c);
    }
    for (const it of items) {
      const cat = it.product_id ? catById.get(prodCatId.get(it.product_id)) : null;
      const key = cat ? cat.name : 'Uncategorised';
      const color = cat ? cat.color : '#8a93a6';
      const cur = catMap.get(key) || { category: key, color, revenue: 0 };
      cur.revenue += it.line_total;
      catMap.set(key, cur);
    }
  }
  const byCategory = [...catMap.values()].map((c) => ({ ...c, revenue: round2(c.revenue) })).sort((a, b) => b.revenue - a.revenue);

  const revenue = kpis.revenue;
  res.json({
    from, to,
    kpis: {
      revenue: round2(revenue), invoices: kpis.invoices, itemsSold: round2(itemsSold),
      avgBill: kpis.invoices ? round2(revenue / kpis.invoices) : 0,
      taxCollected: round2(kpis.tax),
      bv: round2(kpis.bv || 0),
      collected: round2(kpis.collected),
      expenses: round2(expenseTotal),
      grossProfit,
      netProfit: round2(grossProfit - expenseTotal),
    },
    previous: { revenue: round2(prevAgg.revenue), invoices: prevAgg.invoices },
    byDay, byPayment, topProducts, byCategory, gst,
  });
}));

app.get('/api/reports/export', requireAuth, asyncRoute(async (req, res) => {
  const { start, end, from, to } = rangeOrDefault(req);
  const rows = db.prepare(`SELECT invoice_no, date, customer_name, subtotal, discount, tax_total, grand_total, paid, status, payment_method
    FROM invoices WHERE business_id = ? AND date >= ? AND date <= ? ORDER BY date ASC, seq ASC`).all(bId(req), start, end);
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = ['Invoice No', 'Date', 'Customer', 'Subtotal', 'Discount', 'Tax', 'Grand Total', 'Paid', 'Balance', 'Status', 'Payment Method'];
  const lines = [header.map(esc).join(',')];
  for (const r of rows) {
    lines.push([r.invoice_no, r.date, r.customer_name, r.subtotal, r.discount, r.tax_total, r.grand_total, r.paid, round2(r.grand_total - r.paid), r.status, r.payment_method].map(esc).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="shopdesk-sales-${from}-to-${to}.csv"`);
  res.send(lines.join('\n'));
}));

// ============================================================ settings & backup
const BACKUP_TABLES = ['categories', 'products', 'batches', 'customers', 'suppliers', 'invoices', 'invoice_items', 'payments', 'purchases', 'purchase_items', 'expenses', 'stock_movements', 'offers', 'offer_items', 'bv_bills', 'bv_bill_items', 'counters'];
const TABLE_COLUMNS = {
  categories: ['id', 'name', 'color', 'created_at'],
  products: ['id', 'sku', 'barcode', 'name', 'category_id', 'unit', 'price', 'cost', 'tax_rate', 'bv', 'track_batches', 'hsn', 'stock', 'reorder_level', 'favorite', 'created_at', 'updated_at'],
  customers: ['id', 'name', 'phone', 'email', 'gstin', 'address', 'city', 'notes', 'created_at'],
  suppliers: ['id', 'name', 'phone', 'email', 'gstin', 'address', 'city', 'notes', 'created_at'],
  invoices: ['id', 'invoice_no', 'customer_id', 'customer_name', 'is_interstate', 'date', 'subtotal', 'discount', 'taxable', 'cgst', 'sgst', 'igst', 'tax_total', 'grand_total', 'paid', 'bv_total', 'offer_discount', 'payment_method', 'status', 'notes', 'created_by', 'created_at'],
  invoice_items: ['id', 'invoice_id', 'product_id', 'name', 'qty', 'price', 'cost', 'discount', 'tax_rate', 'taxable', 'tax_amount', 'line_total', 'bv', 'hsn', 'offer_id', 'is_free', 'date'],
  offers: ['id', 'name', 'cond_type', 'cond_value', 'cond_product_id', 'reward_type', 'reward_percent', 'reward_amount', 'reward_product_id', 'active', 'created_at'],
  offer_items: ['id', 'offer_id', 'product_id', 'qty', 'created_at'],
  bv_bills: ['id', 'invoice_id', 'bv_bill_no', 'date', 'customer_id', 'customer_name', 'total_bv', 'created_at'],
  bv_bill_items: ['id', 'bv_bill_id', 'product_id', 'name', 'qty', 'bv_unit', 'line_bv', 'is_free', 'created_at'],
  batches: ['id', 'product_id', 'batch_no', 'mfg_date', 'exp_date', 'qty', 'qty_in', 'cost', 'created_at'],
  payments: ['id', 'invoice_id', 'amount', 'method', 'note', 'date'],
  purchases: ['id', 'purchase_no', 'supplier_id', 'supplier_name', 'date', 'subtotal', 'tax_total', 'grand_total', 'paid', 'status', 'notes', 'created_at'],
  purchase_items: ['id', 'purchase_id', 'product_id', 'name', 'qty', 'cost', 'tax_rate', 'taxable', 'tax_amount', 'line_total'],
  expenses: ['id', 'category', 'amount', 'date', 'payment_method', 'notes', 'created_at'],
  stock_movements: ['id', 'product_id', 'delta', 'reason', 'ref', 'created_at'],
  counters: ['key', 'value'],
};
const BOOL_COLUMNS = new Set(['favorite', 'is_interstate', 'tax_inclusive', 'bv_enabled', 'active', 'is_free', 'track_batches']);
const NUMERIC_COLUMNS = new Set(['price', 'cost', 'tax_rate', 'stock', 'reorder_level', 'qty', 'discount', 'amount', 'delta', 'subtotal', 'taxable', 'tax_amount', 'line_total', 'grand_total', 'paid', 'tax_total', 'cgst', 'sgst', 'igst', 'value', 'default_tax', 'bv', 'bv_total', 'offer_discount', 'cond_value', 'reward_percent', 'reward_amount', 'line_bv', 'total_bv']);
const BUSINESS_RESTORE_COLUMNS = ['name', 'owner_name', 'email', 'phone', 'address', 'city', 'state', 'pincode', 'gstin', 'invoice_prefix', 'purchase_prefix', 'upi_id', 'currency', 'tax_inclusive', 'default_tax', 'footer_note', 'terms', 'plan', 'trial_ends_at', 'bv_enabled', 'bill_format', 'invoice_template', 'bill_logo', 'bill_qr', 'bill_words'];
const ID_DOMAINS = ['categories', 'products', 'batches', 'customers', 'suppliers', 'invoices', 'purchases', 'offers', 'bv_bills'];
const FK_REWRITE = [
  ['products', 'category_id', 'categories'],
  ['invoices', 'customer_id', 'customers'],
  ['invoice_items', 'invoice_id', 'invoices'],
  ['invoice_items', 'product_id', 'products'],
  ['payments', 'invoice_id', 'invoices'],
  ['purchases', 'supplier_id', 'suppliers'],
  ['purchase_items', 'purchase_id', 'purchases'],
  ['purchase_items', 'product_id', 'products'],
  ['stock_movements', 'product_id', 'products'],
  ['offers', 'cond_product_id', 'products'],
  ['offers', 'reward_product_id', 'products'],
  ['offer_items', 'offer_id', 'offers'],
  ['offer_items', 'product_id', 'products'],
  ['invoice_items', 'offer_id', 'offers'],
  ['bv_bills', 'invoice_id', 'invoices'],
  ['bv_bills', 'customer_id', 'customers'],
  ['bv_bill_items', 'bv_bill_id', 'bv_bills'],
  ['bv_bill_items', 'product_id', 'products'],
  ['batches', 'product_id', 'products'],
];

app.get('/api/settings', requireAuth, asyncRoute(async (req, res) => {
  const business = db.prepare('SELECT * FROM businesses WHERE id = ?').get(bId(req));
  res.json(ser(business));
}));

const settingsSchema = z.object({
  name: z.string().trim().min(2).max(120),
  owner_name: z.string().trim().max(120).optional().default(''),
  email: z.string().trim().max(120).optional().default(''),
  phone: z.string().trim().max(30).optional().default(''),
  address: z.string().trim().max(240).optional().default(''),
  city: z.string().trim().max(80).optional().default(''),
  state: z.string().trim().max(80).optional().default(''),
  pincode: z.string().trim().max(12).optional().default(''),
  gstin: z.string().trim().max(20).optional().default(''),
  invoice_prefix: z.string().trim().min(1).max(8).regex(/^[A-Za-z0-9]+$/, 'Letters and numbers only.'),
  purchase_prefix: z.string().trim().min(1).max(8).regex(/^[A-Za-z0-9]+$/, 'Letters and numbers only.'),
  upi_id: z.string().trim().max(60).optional().default(''),
  currency: z.enum(['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD']),
  footer_note: z.string().trim().max(300).optional().default(''),
  terms: z.string().trim().max(300).optional().default(''),
  bv_enabled: z.boolean().optional().default(false),
  bill_format: z.enum(['a4', 'thermal80', 'thermal58', 'pos']).optional().default('a4'),
  invoice_template: z.enum(['modern', 'ivory', 'ledger']).optional().default('modern'),
  bill_logo: z.boolean().optional().default(true),
  bill_qr: z.boolean().optional().default(true),
  bill_words: z.boolean().optional().default(true),
});

app.put('/api/settings', requireAdmin, asyncRoute(async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues?.[0]?.message || 'Check the settings.' });
  const d = parsed.data;
  const prev = db.prepare('SELECT name, upi_id, currency, bv_enabled, bill_format, invoice_template FROM businesses WHERE id = ?').get(bId(req));
  db.prepare(`UPDATE businesses SET name=?, owner_name=?, email=?, phone=?, address=?, city=?, state=?, pincode=?, gstin=?, invoice_prefix=?, purchase_prefix=?, upi_id=?, currency=?, footer_note=?, terms=?, bv_enabled=?, bill_format=?, invoice_template=?, bill_logo=?, bill_qr=?, bill_words=? WHERE id = ?`)
    .run(d.name, d.owner_name, d.email, d.phone, d.address, d.city, d.state, d.pincode, d.gstin.toUpperCase(), d.invoice_prefix.toUpperCase(), d.purchase_prefix.toUpperCase(), d.upi_id, d.currency, d.footer_note, d.terms, d.bv_enabled ? 1 : 0, d.bill_format, d.invoice_template, d.bill_logo ? 1 : 0, d.bill_qr ? 1 : 0, d.bill_words ? 1 : 0, bId(req));
  const notes = [];
  if (prev?.upi_id !== d.upi_id) notes.push('UPI ID changed');
  if (!!prev?.bv_enabled !== !!d.bv_enabled) notes.push(d.bv_enabled ? 'BV enabled' : 'BV disabled');
  if (prev?.currency !== d.currency) notes.push(`currency ${prev?.currency}→${d.currency}`);
  if (prev?.bill_format !== d.bill_format) notes.push(`bill format → ${d.bill_format}`);
  if (prev?.invoice_template !== d.invoice_template) notes.push(`invoice template → ${d.invoice_template}`);
  audit(req, 'settings.update', 'business', notes.join(' · ') || 'profile saved');
  res.json(ser(db.prepare('SELECT * FROM businesses WHERE id = ?').get(bId(req))));
}));

// wipe all data in this workspace but keep users + business profile (admin; destructive)
app.post('/api/settings/clear-data', requireAdmin, asyncRoute(async (req, res) => {
  audit(req, 'workspace.clear', 'all-data', 'Everything wiped except users & business profile');
  clearBusinessData(bId(req));
  res.json({ ok: true });
}));

app.get('/api/backup', requireAdmin, asyncRoute(async (req, res) => {
  const data = {};
  data.business = [ser(db.prepare('SELECT * FROM businesses WHERE id = ?').get(bId(req)))];
  data.users = serAll(db.prepare('SELECT * FROM users WHERE business_id = ?').all(bId(req)));
  for (const name of BACKUP_TABLES) {
    data[name] = serAll(db.prepare(`SELECT * FROM ${name} WHERE business_id = ?`).all(bId(req)));
  }
  res.setHeader('Content-Disposition', `attachment; filename="shopdesk-backup-${isoDate(new Date())}.json"`);
  res.json({ app: 'shopdesk', version: 4, exported_at: new Date().toISOString(), data });
}));

const normDoc = (doc) => {
  if (!doc || typeof doc !== 'object') return null;
  const out = { ...doc };
  if (out.id == null && out._id != null) out.id = String(out._id);
  delete out._id; delete out.__v; delete out.businessId; delete out.business_id; delete out.seq;
  for (const col of BOOL_COLUMNS) if (out[col] != null) out[col] = out[col] ? 1 : 0;
  for (const col of NUMERIC_COLUMNS) if (out[col] != null) out[col] = Number(out[col]) || 0;
  return out;
};

app.post('/api/restore', requireAdmin, asyncRoute(async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || !body.data || typeof body.data !== 'object') {
    return res.status(400).json({ error: 'Not a valid shopdesk backup file (expected a shopdesk export).' });
  }
  if (body.version && ![3, 4].includes(body.version)) {
    return res.status(400).json({ error: `That backup was made with an unsupported shopdesk version (v${body.version}).` });
  }
  const missing = ['business', 'users', ...BACKUP_TABLES].filter((t) => !Array.isArray(body.data[t]));
  if (missing.length) return res.status(400).json({ error: `Backup is missing sections: ${missing.join(', ')}` });

  const id = bId(req);
  try {
    // 1. normalize every row; keep valid 24-hex ids, mint new ones otherwise
    const sections = {};
    for (const name of BACKUP_TABLES) sections[name] = body.data[name].map(normDoc).filter(Boolean);
    const users = body.data.users.map(normDoc).filter(Boolean);
    const businessRow = normDoc(body.data.business[0]) || {};

    const idMaps = {};
    for (const table of ID_DOMAINS) {
      const map = new Map();
      for (const row of sections[table]) {
        const oldId = row.id ? String(row.id) : null;
        const newRowId = oldId && isValidId(oldId) ? oldId : newId();
        row.id = newRowId;
        if (oldId) map.set(oldId, newRowId);
      }
      idMaps[table] = map;
    }
    for (const row of users) row.id = row.id && isValidId(String(row.id)) ? String(row.id) : newId();
    for (const [table, col, domain] of FK_REWRITE) {
      for (const row of sections[table]) {
        const v = row[col];
        if (v == null || v === '') { row[col] = null; continue; }
        row[col] = idMaps[domain].get(String(v)) ?? (isValidId(String(v)) ? String(v) : null);
      }
    }

    // 2. wipe this workspace, then import inside one transaction
    db.transaction(() => {
      db.prepare('DELETE FROM sessions WHERE business_id = ?').run(id);
      for (const name of [...BACKUP_TABLES].reverse()) {
        db.prepare(`DELETE FROM ${name} WHERE business_id = ?`).run(id);
      }
      db.prepare('DELETE FROM users WHERE business_id = ?').run(id);

      const bizUpdate = {};
      for (const col of BUSINESS_RESTORE_COLUMNS) if (businessRow[col] !== undefined) bizUpdate[col] = businessRow[col];
      if (bizUpdate.gstin) bizUpdate.gstin = String(bizUpdate.gstin).toUpperCase();
      if (bizUpdate.invoice_prefix) bizUpdate.invoice_prefix = String(bizUpdate.invoice_prefix).toUpperCase();
      if (bizUpdate.purchase_prefix) bizUpdate.purchase_prefix = String(bizUpdate.purchase_prefix).toUpperCase();
      if (bizUpdate.tax_inclusive != null) bizUpdate.tax_inclusive = bizUpdate.tax_inclusive ? 1 : 0;
      for (const flag of ['bill_logo', 'bill_qr', 'bill_words']) if (bizUpdate[flag] != null) bizUpdate[flag] = bizUpdate[flag] ? 1 : 0;
      if (bizUpdate.bill_format && !['a4', 'thermal80', 'thermal58', 'pos'].includes(bizUpdate.bill_format)) delete bizUpdate.bill_format;
      if (bizUpdate.invoice_template && !['modern', 'ivory', 'ledger'].includes(bizUpdate.invoice_template)) delete bizUpdate.invoice_template;
      if (Object.keys(bizUpdate).length) {
        const cols = Object.keys(bizUpdate);
        db.prepare(`UPDATE businesses SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => bizUpdate[c]), id);
      }

      const insert = (table, row, extraCols = []) => {
        const cols = TABLE_COLUMNS[table].filter((c) => row[c] !== undefined);
        const finalCols = [...cols, ...extraCols];
        const values = [...cols.map((c) => row[c]), ...extraCols.map(() => id)];
        db.prepare(`INSERT INTO ${table} (${[...cols, ...extraCols.map(() => 'business_id')].join(', ')}) VALUES (${finalCols.map(() => '?').join(', ')})`).run(...values);
      };
      for (const row of users) {
        if (!row.email || !row.password_hash) continue;
        db.prepare('INSERT INTO users (id, business_id, name, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(row.id, id, row.name ?? 'User', String(row.email).toLowerCase(), row.password_hash, row.role === 'admin' ? 'admin' : 'staff', row.created_at || nowLocal());
      }
      for (const name of BACKUP_TABLES) {
        for (const row of sections[name]) {
          if (name === 'counters') {
            db.prepare('INSERT INTO counters (business_id, key, value) VALUES (?, ?, ?) ON CONFLICT(business_id, key) DO UPDATE SET value = excluded.value')
              .run(id, row.key, Number(row.value) || 0);
            continue;
          }
          insert(name, { ...row, id: row.id || newId(), created_at: row.created_at || nowLocal(), updated_at: row.updated_at || nowLocal() }, ['business_id']);
        }
      }
    })();
    res.json({ ok: true });
  } catch (err) {
    console.error('Restore failed:', err);
    res.status(400).json({ error: 'Restore failed — the backup file looks corrupt. Your current data may have been partly replaced; re-import a good backup if anything looks off.' });
  }
}));

// ============================================================ search (command palette)
app.get('/api/search', requireAuth, asyncRoute(async (req, res) => {
  const search = String(req.query.q || '').trim();
  if (search.length < 2) return res.json({ products: [], customers: [], invoices: [] });
  const id = bId(req);
  const term = likeTerm(escapeSearch(search));
  const products = db.prepare("SELECT name, sku, price, stock, unit FROM products WHERE business_id = ? AND (lower(name) LIKE lower(?) ESCAPE '\\' OR lower(sku) LIKE lower(?) ESCAPE '\\' OR lower(barcode) LIKE lower(?) ESCAPE '\\') ORDER BY name ASC LIMIT 6").all(id, term, term, term);
  const customers = db.prepare("SELECT name, phone FROM customers WHERE business_id = ? AND (lower(name) LIKE lower(?) ESCAPE '\\' OR lower(phone) LIKE lower(?) ESCAPE '\\') ORDER BY name ASC LIMIT 5").all(id, term, term);
  const invoices = db.prepare("SELECT id, invoice_no, customer_name, grand_total, status, date FROM invoices WHERE business_id = ? AND (lower(invoice_no) LIKE lower(?) ESCAPE '\\' OR lower(customer_name) LIKE lower(?) ESCAPE '\\') ORDER BY seq DESC LIMIT 5").all(id, term, term);
  res.json({ products: serAll(products), customers: serAll(customers), invoices: serAll(invoices) });
}));

// ============================================================ UPI QR for billing
const qrCache = new Map();
app.get('/api/pay-qr', requireAuth, asyncRoute(async (req, res) => {
  const amount = Math.max(0, Number(req.query.amount) || 0);
  const note = String(req.query.note || 'Bill').slice(0, 60);
  const business = db.prepare('SELECT name, upi_id FROM businesses WHERE id = ?').get(bId(req));
  const upi = business?.upi_id || 'shopdesk@upi';
  const key = `${upi}|${amount.toFixed(2)}|${note}`;
  let dataUrl = qrCache.get(key);
  if (!dataUrl) {
    const payload = `upi://pay?pa=${encodeURIComponent(upi)}&pn=${encodeURIComponent((business?.name || 'shopdesk').slice(0, 50))}&am=${amount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(note)}`;
    dataUrl = await QRCode.toDataURL(payload, { width: 220, margin: 1, color: { dark: '#0a0e17', light: '#ffffff' } });
    if (qrCache.size > 120) qrCache.clear();
    qrCache.set(key, dataUrl);
  }
  res.json({ qr: dataUrl, upi });
}));

// ============================================================ batches & expiry
app.get('/api/batches/expiring', requireAuth, asyncRoute(async (req, res) => {
  const days = Math.max(1, Math.min(365, Number(req.query.days) || 30));
  const today = isoDate();
  const rows = db.prepare(`SELECT b.*, p.name AS product_name, p.unit FROM batches b
    JOIN products p ON p.id = b.product_id AND p.business_id = b.business_id
    WHERE b.business_id = ? AND b.qty > 0 AND b.exp_date != '' AND b.exp_date >= date(?, '-365 day')
    ORDER BY b.exp_date ASC LIMIT 200`).all(bId(req), today);
  const limitDay = new Date(); limitDay.setDate(limitDay.getDate() + days);
  const out = serAll(rows).map((r) => {
    const daysLeft = Math.floor((new Date(r.exp_date) - new Date(today)) / 86400000);
    return { ...r, days_left: daysLeft, expired: daysLeft < 0 };
  }).filter((r) => r.expired || r.exp_date <= limitDay.toISOString().slice(0, 10));
  res.json(out);
}));

app.get('/api/products/:id/batches', requireAuth, asyncRoute(async (req, res) => {
  const { id } = req.params;
  if (!isValidId(id)) return res.status(400).json({ error: 'Bad product id.' });
  const rows = db.prepare('SELECT * FROM batches WHERE business_id = ? AND product_id = ? ORDER BY CASE WHEN exp_date = \'\' THEN \'9999-12-31\' ELSE exp_date END ASC').all(bId(req), id);
  res.json(serAll(rows));
}));

// ============================================================ audit trail
app.get('/api/audit', requireAdmin, asyncRoute(async (req, res) => {
  const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 60));
  const rows = db.prepare('SELECT id, user_name, action, entity, detail, created_at FROM audit_log WHERE business_id = ? ORDER BY seq DESC LIMIT ?').all(bId(req), limit);
  res.json(serAll(rows));
}));

// ============================================================ AI assistant
// shopdesk AI — chat with your business data. Reads run on the server; writes are
// proposed as a step plan and only execute after per-step approval (done in the client
// against the normal, authenticated API). The key stays on this machine either way.
const AI_DEFAULT_BASE = 'https://api.openai.com/v1';
const AI_DEFAULT_MODEL = 'gpt-4o-mini';
const AI_SYSTEM = `You are shopdesk AI, the counter assistant inside shopdesk — a GST billing, inventory and udhaar app for Indian shops. Be brief, warm and practical; Hinglish is fine. Use ₹ figures. Rules:
- NEVER invent product names, ids, prices, stock or customer details — call a tool to look them up first.
- To DO something (make a bill, record an expense, add a customer, adjust stock), call the matching WRITE tool ONCE with your best guess of the arguments; the owner approves every step before anything is saved. Do not ask for confirmation in prose — the approval UI does that.
- For questions ("what did I sell today", "what expires soon", "low stock?"), call the read tools and answer from real data.
- If the request is vague, ask ONE short question instead of guessing.
- How-to questions ("how do I do X in shopdesk?"): answer with short numbered steps for the exact screen (Billing, Products, Settings...) and point the owner to Help & Tutorials in the sidebar — every feature has a guide there.
- Books: sidebar → Ledger & Books (Money) = double-entry Dr/Cr journal, account statements, trial balance, CSV export. Reports & GST → HSN / SAC-wise summary = GSTR-1 Table 12. HSN codes live on Products → Edit.
- Keep replies under 80 words. No markdown headings.`;

const aiReadTools = () => [
  { type: 'function', function: { name: 'search_products', description: 'Search catalogue by name/SKU/barcode. Returns id, name, price, stock, bv.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'find_customer', description: 'Find a customer by name or phone. Returns name, phone, outstanding balance.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } },
  { type: 'function', function: { name: 'today_summary', description: "Today's sales count, revenue, udhaar outstanding, low-stock count.", parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'expiring_batches', description: 'Batches expiring within N days (default 30).', parameters: { type: 'object', properties: { days: { type: 'number' } } } } },
  { type: 'function', function: { name: 'low_stock', description: 'Products at or below reorder level.', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'ledger_summary', description: 'Double-entry book totals for the last N days: sales, receipts, purchases, expenses, receivable/payable balances, trial-balance status.', parameters: { type: 'object', properties: { days: { type: 'number' } } } } },
];
const AI_WRITE_TOOLS = [
  { type: 'function', function: { name: 'build_bill', description: 'Propose a bill. The owner reviews the cart at the counter before saving — you never complete a sale yourself.', parameters: { type: 'object', properties: { lines: { type: 'array', items: { type: 'object', properties: { query: { type: 'string', description: 'Product name as the owner would say it' }, qty: { type: 'number' } }, required: ['query', 'qty'] } }, customer_name: { type: 'string' }, payment_method: { type: 'string', enum: ['cash', 'upi', 'card', 'bank', 'credit'] } }, required: ['lines'] } } },
  { type: 'function', function: { name: 'record_expense', description: 'Propose recording a business expense.', parameters: { type: 'object', properties: { amount: { type: 'number' }, category: { type: 'string' }, notes: { type: 'string' } }, required: ['amount'] } } },
  { type: 'function', function: { name: 'create_customer', description: 'Propose adding a customer.', parameters: { type: 'object', properties: { name: { type: 'string' }, phone: { type: 'string' } }, required: ['name'] } } },
  { type: 'function', function: { name: 'record_adjustment', description: 'Propose a stock adjustment (e.g. write off expired/damaged goods). delta is signed.', parameters: { type: 'object', properties: { product_query: { type: 'string' }, delta: { type: 'number' }, reason: { type: 'string' } }, required: ['product_query', 'delta'] } } },
];

const getAiSettings = (businessId) => db.prepare('SELECT * FROM ai_settings WHERE business_id = ?').get(businessId);
const aiConfigured = (row) => !!(row?.enabled && row?.api_key);

app.get('/api/ai/settings', requireAdmin, asyncRoute(async (req, res) => {
  const row = getAiSettings(bId(req));
  res.json({ enabled: !!row?.enabled, base_url: row?.base_url || AI_DEFAULT_BASE, model: row?.model || AI_DEFAULT_MODEL, has_key: !!row?.api_key });
}));

app.put('/api/ai/settings', requireAdmin, asyncRoute(async (req, res) => {
  const parsed = z.object({
    enabled: z.boolean().optional().default(false),
    base_url: z.string().trim().max(200).default(AI_DEFAULT_BASE),
    model: z.string().trim().max(80).default(AI_DEFAULT_MODEL),
    api_key: z.string().trim().max(300).optional().default(''),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Check the AI settings.' });
  const d = parsed.data;
  if (d.base_url && !/^https?:\/\//i.test(d.base_url)) return res.status(400).json({ error: 'Base URL must start with http(s):// — e.g. https://api.openai.com/v1' });
  const existing = getAiSettings(bId(req));
  const key = d.api_key || existing?.api_key || '';
  db.prepare(`INSERT INTO ai_settings (business_id, enabled, base_url, model, api_key, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(business_id) DO UPDATE SET enabled=excluded.enabled, base_url=excluded.base_url, model=excluded.model, api_key=excluded.api_key, updated_at=excluded.updated_at`)
    .run(bId(req), d.enabled ? 1 : 0, d.base_url.replace(/\/+$/, ''), d.model || AI_DEFAULT_MODEL, key, nowLocal());
  audit(req, 'ai.settings', 'assistant', d.enabled ? `enabled · ${d.model}` : 'disabled');
  res.json({ enabled: !!d.enabled, base_url: d.base_url.replace(/\/+$/, ''), model: d.model || AI_DEFAULT_MODEL, has_key: !!key });
}));

// read tools — executed server-side, scoped to this business only
function runReadTool(req, name, args) {
  const id = bId(req);
  const q = String(args?.query || '').trim();
  if (name === 'search_products') {
    const term = likeTerm(escapeSearch(q));
    const rows = db.prepare(`SELECT id, sku, name, price, cost, stock, unit, bv, track_batches, hsn FROM products
      WHERE business_id = ? AND (lower(name) LIKE lower(?) ESCAPE '\\' OR lower(sku) LIKE lower(?) ESCAPE '\\' OR barcode = ?) ORDER BY name LIMIT 8`)
      .all(id, term, term, q);
    return { items: serAll(rows) };
  }
  if (name === 'find_customer') {
    const term = likeTerm(escapeSearch(q));
    const rows = db.prepare(`SELECT id, name, phone FROM customers WHERE business_id = ? AND (lower(name) LIKE lower(?) ESCAPE '\\' OR phone LIKE ?) ORDER BY name LIMIT 6`).all(id, term, likeTerm(q));
    const out = serAll(rows).map((c) => {
      const bal = db.prepare(`SELECT COALESCE(SUM(grand_total - paid),0) AS due FROM invoices WHERE business_id = ? AND customer_id = ? AND status != 'paid'`).get(id, c.id);
      return { ...c, outstanding: round2(bal.due) };
    });
    return { customers: out };
  }
  if (name === 'today_summary') {
    const today = isoDate();
    const range = dayRange(today);
    const stats = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(grand_total),0) AS sales FROM invoices WHERE business_id = ? AND date >= ? AND date < ?`).get(id, range.start, range.end);
    const outstanding = db.prepare(`SELECT COALESCE(SUM(grand_total - paid),0) AS total FROM invoices WHERE business_id = ? AND status != 'paid'`).get(id);
    const low = db.prepare('SELECT COUNT(*) AS n FROM products WHERE business_id = ? AND stock <= reorder_level').get(id);
    return { date: today, invoices: stats.n, sales: round2(stats.sales), udhaar_outstanding: round2(outstanding.total), low_stock_items: low.n };
  }
  if (name === 'expiring_batches') {
    const days = Math.max(1, Math.min(365, Number(args?.days) || 30));
    const today = isoDate();
    const rows = db.prepare(`SELECT b.batch_no, b.exp_date, b.qty, p.name AS product_name FROM batches b JOIN products p ON p.id = b.product_id WHERE b.business_id = ? AND b.qty > 0 AND b.exp_date != '' AND b.exp_date <= date(?, ?) ORDER BY b.exp_date ASC LIMIT 15`).all(id, today, `+${days} day`);
    return { days, batches: rows.map((r) => ({ ...r, days_left: Math.floor((new Date(r.exp_date) - new Date(today)) / 86400000) })) };
  }
  if (name === 'low_stock') {
    const rows = db.prepare('SELECT name, stock, unit, reorder_level FROM products WHERE business_id = ? AND stock <= reorder_level ORDER BY stock ASC LIMIT 12').all(id);
    return { items: serAll(rows) };
  }
  if (name === 'ledger_summary') {
    const days = Math.max(1, Math.min(365, Number(args?.days) || 30));
    const d0 = new Date(); d0.setDate(d0.getDate() - (days - 1));
    const from = isoDate(d0);
    const entries = deriveJournal(id, { from });
    const tb = trialBalance(entries);
    const sum = (src) => round2(entries.filter((e) => e.source === src).reduce((t, e) => t + e.total, 0));
    const net = (code) => { const r = tb.rows.find((x) => x.code === code); return r ? round2(r.balance) : 0; };
    return {
      days, from, to: isoDate(),
      sale_total: sum('sale'), receipt_total: sum('receipt'), purchase_total: sum('purchase'), expense_total: sum('expense'),
      receivable_balance: net('1100'), payable_balance: round2(-net('2000')),
      trial_balance: tb.balanced ? 'balanced' : 'OUT OF BALANCE',
    };
  }
  return { error: 'unknown tool' };
}

const AI_WRITE_NAMES = new Set(['build_bill', 'record_expense', 'create_customer', 'record_adjustment']);

app.post('/api/ai/chat', requireAuth, asyncRoute(async (req, res) => {
  const row = getAiSettings(bId(req));
  if (!aiConfigured(row)) return res.status(400).json({ error: 'Enable the AI assistant and add your API key in Settings → AI Assistant first.' });
  const parsed = z.object({
    messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) })).min(1).max(24),
    page: z.string().trim().max(60).optional().default(''),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Bad chat payload.' });

  const base = (row.base_url || AI_DEFAULT_BASE).replace(/\/+$/, '');
  const messages = [
    { role: 'system', content: `${AI_SYSTEM}\nCurrent page: ${parsed.data.page || 'unknown'}.` },
    ...parsed.data.messages.slice(-12),
  ];
  const tools = [...aiReadTools(), ...AI_WRITE_TOOLS];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    for (let round = 0; round < 5; round += 1) {
      const upstream = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${row.api_key}` },
        body: JSON.stringify({ model: row.model || AI_DEFAULT_MODEL, messages, tools, tool_choice: 'auto', temperature: 0.3, max_tokens: 800 }),
      });
      const body = await upstream.json().catch(() => null);
      if (!upstream.ok) {
        const msg = body?.error?.message || body?.message || `Provider returned HTTP ${upstream.status}`;
        return res.status(502).json({ error: `AI provider error: ${String(msg).slice(0, 200)}` });
      }
      const msg = body?.choices?.[0]?.message;
      if (!msg) return res.status(502).json({ error: 'AI provider returned an empty reply.' });

      if (!msg.tool_calls?.length) {
        return res.json({ reply: msg.content || '', plan: null });
      }
      // read tools run here; write tools become the approval plan
      const plan = [];
      messages.push(msg);
      for (const call of msg.tool_calls) {
        let args = {};
        try { args = JSON.parse(call.function?.arguments || '{}'); } catch { args = {}; }
        const name = call.function?.name;
        if (AI_WRITE_NAMES.has(name)) {
          plan.push({ tool: name, args });
          continue;
        }
        const out = runReadTool(req, name, args);
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(out) });
      }
      if (plan.length) return res.json({ reply: msg.content || '', plan });
      // otherwise loop: model continues with tool results in context
    }
    return res.status(502).json({ error: 'AI kept calling tools without finishing — try a shorter ask.' });
  } catch (err) {
    if (err.name === 'AbortError') return res.status(504).json({ error: 'AI provider timed out after 45s.' });
    console.error('ai chat error:', err);
    return res.status(502).json({ error: 'Could not reach the AI provider — check the base URL and your internet connection.' });
  } finally {
    clearTimeout(timeout);
  }
}));

app.get('/api/reports/hsn', requireAuth, asyncRoute(async (req, res) => {
  const from = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).catch('1970-01-01').parse(String(req.query.from || '1970-01-01'));
  const to = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).catch('2999-12-31').parse(String(req.query.to || '2999-12-31'));
  const rows = db.prepare(`SELECT COALESCE(NULLIF(ii.hsn, ''), '(no HSN)') AS hsn,
      COUNT(*) AS lines,
      SUM(ii.qty) AS qty,
      SUM(ii.taxable) AS taxable,
      SUM(CASE WHEN inv.is_interstate = 1 THEN ii.tax_amount ELSE 0 END) AS igst,
      SUM(CASE WHEN inv.is_interstate = 0 THEN ii.tax_amount / 2 ELSE 0 END) AS cgst,
      SUM(CASE WHEN inv.is_interstate = 0 THEN ii.tax_amount / 2 ELSE 0 END) AS sgst,
      SUM(ii.tax_amount) AS tax
    FROM invoice_items ii JOIN invoices inv ON inv.id = ii.invoice_id AND inv.business_id = ii.business_id
    WHERE ii.business_id = ? AND substr(ii.date, 1, 10) BETWEEN ? AND ?
    GROUP BY COALESCE(NULLIF(ii.hsn, ''), '(no HSN)')
    ORDER BY taxable DESC`).all(bId(req), from, to)
    .map((r) => ({ ...r, qty: round2(r.qty), taxable: round2(r.taxable), igst: round2(r.igst), cgst: round2(r.cgst), sgst: round2(r.sgst), tax: round2(r.tax) }));
  const totals = rows.reduce((acc, r) => ({ taxable: round2(acc.taxable + r.taxable), igst: round2(acc.igst + r.igst), cgst: round2(acc.cgst + r.cgst), sgst: round2(acc.sgst + r.sgst), tax: round2(acc.tax + r.tax) }), { taxable: 0, igst: 0, cgst: 0, sgst: 0, tax: 0 });
  res.json({ rows, totals, from, to });
}));

// ---- ledger (double-entry, derived) --------------------------------------
const HISTORY_CAP = 4000;
const journalQuery = (req) => {
  const from = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).catch('').parse(String(req.query.from || ''));
  const to = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).catch('').parse(String(req.query.to || ''));
  const sources = String(req.query.source || '').split(',').map((x) => x.trim()).filter(Boolean);
  const account = String(req.query.account || '').trim();
  const q = String(req.query.q || '').trim().toLowerCase();
  const min = Number(req.query.min) || 0;
  const max = Number(req.query.max) || 0;
  return { from, to, sources, account, q, min, max };
};
const applyJournalFilters = (entries, { sources, account, q, min, max }) => entries.filter((e) => {
  if (sources.length && !sources.includes(e.source)) return false;
  if (account && !e.lines.some((l) => l.account === account)) return false;
  if (q && !e.narration.toLowerCase().includes(q)) return false;
  if (min && e.total < min) return false;
  if (max && e.total > max) return false;
  return true;
});

app.get('/api/ledger/journal', requireAuth, asyncRoute(async (req, res) => {
  const f = journalQuery(req);
  const all = deriveJournal(bId(req), { from: f.from, to: f.to });
  const filtered = applyJournalFilters(all, f);
  const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 1000);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const page = filtered.slice(offset, offset + limit);
  const chart = chartFor(all);
  res.json({ entries: page, total: filtered.length, totalUnfiltered: all.length, limit, offset, accounts: chart,
    totals: { debit: round2(filtered.reduce((s, e) => s + e.total, 0)) } });
}));

app.get('/api/ledger/accounts', requireAuth, asyncRoute(async (req, res) => {
  const f = journalQuery(req);
  const all = deriveJournal(bId(req), { from: f.from, to: f.to });
  const tb = trialBalance(all);
  res.json({ accounts: tb.rows, balanced: tb.balanced, totalDebit: tb.totalDebit, totalCredit: tb.totalCredit });
}));

app.get('/api/ledger/account/:code', requireAuth, asyncRoute(async (req, res) => {
  const code = String(req.params.code || '');
  const f = journalQuery(req);
  const opening = deriveJournal(bId(req), { to: f.from ? dayBefore(f.from) : '' });
  const openTb = trialBalance(opening).rows.find((r) => r.code === code);
  const entries = deriveJournal(bId(req), { from: f.from, to: f.to });
  const lines = [];
  for (const e of entries) {
    for (const l of e.lines) {
      if (l.account !== code) continue;
      lines.push({ entryId: e.id, date: e.date, narration: e.narration, source: e.source, debit: l.debit, credit: l.credit });
    }
  }
  let bal = openTb ? round2(openTb.balance) : 0;
  const withRunning = lines.map((l) => { bal = round2(bal + round2(l.debit) - round2(l.credit)); return { ...l, balance: bal }; });
  res.json({ code, opening: openTb ? round2(openTb.balance) : 0, lines: withRunning, closing: bal });
}));

app.get('/api/ledger/trial-balance', requireAuth, asyncRoute(async (req, res) => {
  const f = journalQuery(req);
  const all = deriveJournal(bId(req), { from: f.from, to: f.to });
  res.json(trialBalance(all));
}));

app.get('/api/ledger/journal.csv', requireAuth, asyncRoute(async (req, res) => {
  const f = journalQuery(req);
  const all = applyJournalFilters(deriveJournal(bId(req), { from: f.from, to: f.to }), f).slice(0, HISTORY_CAP);
  const chart = new Map(chartFor(all).map((a) => [a.code, a.name]));
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = 'Date,Voucher,Narration,Account,Debit,Credit\n';
  const body = all.flatMap((e) => e.lines.map((l) => [dayOf(e.date), e.source.toUpperCase(), e.narration, chart.get(l.account)?.name || l.account, l.debit || 0, l.credit || 0].map(esc).join(','))).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="shopdesk-journal.csv"');
  res.send(head + body);
}));

app.get('/api/ledger/receivables-aging', requireAuth, asyncRoute(async (req, res) => {
  res.json(receivableAging(bId(req), isoDate()));
}));

// ============================================================ errors
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  if (err?.type === 'entity.parse.failed' || err?.type === 'entity.too.large') {
    return res.status(400).json({ error: 'Bad request body.' });
  }
  if (err?.name === 'ValidationError' || err?.name === 'CastError') {
    return res.status(400).json({ error: 'Check the submitted data.' });
  }
  console.error('API error:', err);
  res.status(err?.status || 500).json({ error: err?.expose ? err.message : 'Something went wrong on the server.' });
});
