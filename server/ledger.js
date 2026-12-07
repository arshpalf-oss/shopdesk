// shopdesk — double-entry ledger, derived from operational tables.
// Rather than event-sourcing into separate journal tables (which would drift
// from reality), the journal is COMPUTED on read from invoices, payments,
// purchases, expenses and stock write-offs. Every derived entry balances
// (Σ debits = Σ credits) — the trial balance is a real check, not decoration.
import { db, round2 } from './db.js';

// ---- chart of accounts (codes follow a conventional Tally-ish layout) ----
export const CHART = [
  { code: '1000', name: 'Cash in Hand', group: 'Assets', normal: 'dr' },
  { code: '1010', name: 'UPI / Paytm / GPay', group: 'Assets', normal: 'dr' },
  { code: '1020', name: 'Card (POS / swipe)', group: 'Assets', normal: 'dr' },
  { code: '1030', name: 'Bank Account', group: 'Assets', normal: 'dr' },
  { code: '1100', name: 'Accounts Receivable (Debtors)', group: 'Assets', normal: 'dr' },
  { code: '1200', name: 'Input Tax Credit (purchase GST)', group: 'Assets', normal: 'dr' },
  { code: '2000', name: 'Accounts Payable (Creditors)', group: 'Liabilities', normal: 'cr' },
  { code: '2100', name: 'Output CGST Payable', group: 'Liabilities', normal: 'cr' },
  { code: '2110', name: 'Output SGST Payable', group: 'Liabilities', normal: 'cr' },
  { code: '2120', name: 'Output IGST Payable', group: 'Liabilities', normal: 'cr' },
  { code: '3000', name: 'Sales (taxable)', group: 'Income', normal: 'cr' },
  { code: '4000', name: 'Purchases', group: 'Trading', normal: 'dr' },
  { code: '4200', name: 'Stock Write-off / Loss', group: 'Expenses', normal: 'dr' },
];
export const METHOD_ACCOUNT = { cash: '1000', upi: '1010', card: '1020', bank: '1030' };
const accountName = (code) => CHART.find((a) => a.code === code)?.name || (code.startsWith('EXP:') ? `Expenses — ${code.slice(4)}` : code);

const dayOf = (s) => String(s || '').slice(0, 10);

// Derive every balanced journal entry for a business. `before`/`from`/`to`
// are YYYY-MM-DD bounds on the entry date. Pass no bounds for everything.
export function deriveJournal(businessId, { from = '', to = '' } = {}) {
  const entries = [];
  const push = (date, narration, source, sourceId, ref, lines) => {
    const clean = lines.filter((l) => round2(l.debit || 0) !== 0 || round2(l.credit || 0) !== 0);
    if (!clean.length) return;
    const totalDr = round2(clean.reduce((s, l) => s + round2(l.debit || 0), 0));
    const totalCr = round2(clean.reduce((s, l) => s + round2(l.credit || 0), 0));
    if (Math.abs(totalDr - totalCr) > 0.02) {
      // never emit an unbalanced entry — log loudly instead
      console.error('[ledger] UNBALANCED entry skipped', { source, sourceId, totalDr, totalCr });
      return;
    }
    if (from && dayOf(date) < from) return;
    if (to && dayOf(date) > to) return;
    entries.push({ id: `${source}:${sourceId}${ref ? `:${ref}` : ''}`, date, narration, source, sourceId, ref, lines: clean, total: totalDr });
  };

  // ---- 1. Sales -----------------------------------------------------------
  const invoices = db.prepare('SELECT * FROM invoices WHERE business_id = ? ORDER BY date ASC, seq ASC').all(businessId);
  const itemsByInvoice = new Map();
  for (const row of db.prepare(`SELECT invoice_id, group_concat(name || ' ×' || printf('%g', qty), ', ') AS items FROM invoice_items WHERE business_id = ? GROUP BY invoice_id`).all(businessId)) {
    itemsByInvoice.set(row.invoice_id, row.items);
  }
  const shortItems = (t) => (t && t.length > 110 ? `${t.slice(0, 107)}…` : t || '');
  for (const inv of invoices) {
    const taxable = round2(inv.taxable);
    const cgst = round2(inv.cgst), sgst = round2(inv.sgst), igst = round2(inv.igst);
    const items = shortItems(itemsByInvoice.get(inv.id));
    push(inv.date, `Sale ${inv.invoice_no} — ${inv.customer_name || 'Walk-in Customer'}${items ? ` · ${items}` : ''}${inv.is_interstate ? ' (inter-state)' : ''}`, 'sale', inv.id, '', [
      { account: '1100', debit: round2(inv.grand_total), credit: 0 },
      { account: '3000', debit: 0, credit: taxable },
      { account: '2100', debit: 0, credit: cgst },
      { account: '2110', debit: 0, credit: sgst },
      { account: '2120', debit: 0, credit: igst },
    ]);
  }

  // ---- 2. Receipts against invoices (sale-time cash + udhaar collections) -
  const payments = db.prepare(`SELECT p.*, i.invoice_no, i.customer_name FROM payments p JOIN invoices i ON i.id = p.invoice_id AND i.business_id = p.business_id WHERE p.business_id = ? ORDER BY p.date ASC, p.seq ASC`).all(businessId);
  for (const p of payments) {
    const acc = METHOD_ACCOUNT[p.method] || '1000';
    push(p.date, `Receipt ${p.invoice_no || ''} — ${p.customer_name || 'customer'} · ${p.method}${p.note ? ` · ${p.note}` : ''}`.trim(), 'receipt', p.id, p.invoice_id, [
      { account: acc, debit: round2(p.amount), credit: 0 },
      { account: '1100', debit: 0, credit: round2(p.amount) },
    ]);
  }

  // ---- 3. Purchases (+ payment at billing time) ----------------------------
  const purchases = db.prepare('SELECT * FROM purchases WHERE business_id = ? ORDER BY date ASC, seq ASC').all(businessId);
  const itemsByPurchase = new Map();
  for (const row of db.prepare(`SELECT purchase_id, group_concat(name || ' ×' || printf('%g', qty), ', ') AS items FROM purchase_items WHERE business_id = ? GROUP BY purchase_id`).all(businessId)) {
    itemsByPurchase.set(row.purchase_id, row.items);
  }
  for (const pur of purchases) {
    const subtotal = round2(pur.subtotal), tax = round2(pur.tax_total), grand = round2(pur.grand_total);
    const items = shortItems(itemsByPurchase.get(pur.id));
    push(pur.date, `Purchase ${pur.purchase_no} — ${pur.supplier_name || 'supplier'}${items ? ` · ${items}` : ''}`, 'purchase', pur.id, '', [
      { account: '4000', debit: subtotal, credit: 0 },
      { account: '1200', debit: tax, credit: 0 },
      { account: '2000', debit: 0, credit: grand },
    ]);
    const paid = round2(pur.paid);
    if (paid > 0) {
      push(pur.date, `Paid against ${pur.purchase_no} at billing (method not tracked for purchases)`, 'purchase_payment', pur.id, 'paid', [
        { account: '2000', debit: paid, credit: 0 },
        { account: '1000', debit: 0, credit: paid },
      ]);
    }
  }

  // ---- 4. Expenses (salary, rent, electricity…) ----------------------------
  const expenses = db.prepare('SELECT * FROM expenses WHERE business_id = ? ORDER BY date ASC, seq ASC').all(businessId);
  for (const exp of expenses) {
    const amount = round2(exp.amount);
    if (amount <= 0) continue;
    const cat = String(exp.category || 'Miscellaneous').trim() || 'Miscellaneous';
    const acc = `EXP:${cat}`;
    const cr = METHOD_ACCOUNT[exp.payment_method] || '1000';
    push(exp.date, `Expense — ${cat}${exp.notes ? ` · ${exp.notes}` : ''}`, 'expense', exp.id, '', [
      { account: acc, debit: amount, credit: 0 },
      { account: cr, debit: 0, credit: amount },
    ]);
  }

  // ---- 5. Stock write-offs / adjustments (not sales or purchases) ----------
  const products = new Map(db.prepare('SELECT id, name, cost FROM products WHERE business_id = ?').all(businessId).map((p) => [p.id, p]));
  const adjustments = db.prepare(`SELECT * FROM stock_movements WHERE business_id = ? AND reason = 'adjustment' AND delta < 0 ORDER BY created_at ASC`).all(businessId);
  for (const adj of adjustments) {
    const prod = products.get(adj.product_id);
    const est = round2(Math.abs(adj.delta) * (prod?.cost || 0));
    if (est <= 0) continue;
    push(adj.created_at, `Stock write-off — ${prod?.name || 'product'} · ${adj.ref || ''} (est. at current cost)`.trim(), 'stock_writeoff', adj.id, '', [
      { account: '4200', debit: est, credit: 0 },
      { account: '4000', debit: 0, credit: est },
    ]);
  }

  entries.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.id.localeCompare(b.id));
  return entries;
}

// Account metadata for every code that appears (dynamic expense accounts included)
export function chartFor(entries) {
  const seen = new Map(CHART.map((a) => [a.code, { ...a }]));
  for (const e of entries) {
    for (const l of e.lines) {
      if (!seen.has(l.account)) {
        if (l.account.startsWith('EXP:')) {
          seen.set(l.account, { code: l.account, name: `Expenses — ${l.account.slice(4)}`, group: 'Expenses', normal: 'dr' });
        }
      }
    }
  }
  return [...seen.values()];
}

export function trialBalance(entries) {
  const totals = new Map();
  for (const e of entries) {
    for (const l of e.lines) {
      const t = totals.get(l.account) || { debit: 0, credit: 0 };
      t.debit = round2(t.debit + round2(l.debit || 0));
      t.credit = round2(t.credit + round2(l.credit || 0));
      totals.set(l.account, t);
    }
  }
  const chart = new Map(chartFor(entries).map((a) => [a.code, a]));
  const rows = [...totals.entries()].map(([code, t]) => {
    const meta = chart.get(code) || { code, name: accountName(code), group: 'Expenses', normal: 'dr' };
    const balance = round2(t.debit - t.credit);
    return { code, name: meta.name, group: meta.group, normal: meta.normal, debit: t.debit, credit: t.credit, balance, side: balance >= 0 ? 'Dr' : 'Cr' };
  }).sort((a, b) => a.code.localeCompare(b.code));
  const totalDebit = round2(rows.reduce((s, r) => s + r.debit, 0));
  const totalCredit = round2(rows.reduce((s, r) => s + r.credit, 0));
  return { rows, totalDebit, totalCredit, balanced: Math.abs(totalDebit - totalCredit) < 0.02 };
}


// Receivable aging — bucket unpaid/partial bills by days outstanding.
// The 'what hurts' lens: money that left the shop as goods but hasn't come back as cash.
export function receivableAging(businessId, todayIso) {
  const rows = db.prepare(`SELECT customer_name, grand_total, paid, date FROM invoices
    WHERE business_id = ? AND status IN ('unpaid','partial') AND (grand_total - paid) > 0.005 ORDER BY date ASC`).all(businessId);
  const today = new Date(`${todayIso}T00:00:00`);
  const buckets = [
    { id: 'current', label: '0–7 days', max: 7, total: 0, n: 0 },
    { id: 'w2', label: '8–15 days', max: 15, total: 0, n: 0 },
    { id: 'w4', label: '16–30 days', max: 30, total: 0, n: 0 },
    { id: 'm2', label: '31–60 days', max: 60, total: 0, n: 0 },
    { id: 'm3plus', label: '60+ days', max: Infinity, total: 0, n: 0 },
  ];
  const byCustomer = new Map();
  let total = 0;
  for (const r of rows) {
    const due = round2(r.grand_total - r.paid);
    const days = Math.floor((today - new Date(String(r.date).replace(' ', 'T'))) / 86400000);
    const bucket = days <= 7 ? buckets[0] : days <= 15 ? buckets[1] : days <= 30 ? buckets[2] : days <= 60 ? buckets[3] : buckets[4];
    bucket.total = round2(bucket.total + due);
    bucket.n += 1;
    total = round2(total + due);
    const key = r.customer_name || 'Walk-in Customer';
    const c = byCustomer.get(key) || { name: key, due: 0, bills: 0, oldest_days: 0 };
    c.due = round2(c.due + due);
    c.bills += 1;
    c.oldest_days = Math.max(c.oldest_days, Number.isFinite(days) ? days : 0);
    byCustomer.set(key, c);
  }
  const customers = [...byCustomer.values()].sort((a, b) => b.due - a.due);
  return { buckets: buckets.map(({ id, label, total, n }) => ({ id, label, total, n })), total, bills: rows.length, customers };
}
