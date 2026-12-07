// shopdesk — Ledger & Books: double-entry journal, account statements, trial balance.
// Every operational transaction (sale, receipt, purchase, expense, write-off) posts a
// balanced Dr/Cr entry. The books are derived live — always in sync with operations.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpenCheck, Scale, ScrollText, Building2, Download, Search, X, ChevronDown, Landmark, BadgeCheck, AlertTriangle, Hourglass,
} from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../store.jsx';
import { useToast } from '../components/ui.jsx';

const iso = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };

const PRESETS = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 days' },
  { id: '30d', label: '30 days' },
  { id: '90d', label: '90 days' },
  { id: 'fy', label: 'FY 26–27' },
  { id: 'all', label: 'All time' },
];
const SOURCES = [
  { id: 'sale', label: 'Sales' },
  { id: 'receipt', label: 'Receipts' },
  { id: 'purchase', label: 'Purchases' },
  { id: 'purchase_payment', label: 'Purchase payments' },
  { id: 'expense', label: 'Expenses' },
  { id: 'stock_writeoff', label: 'Write-offs' },
];
const GROUP_ORDER = ['Assets', 'Liabilities', 'Income', 'Trading', 'Expenses'];

export default function Ledger() {
  const { money } = useApp();
  const toast = useToast();
  const [tab, setTab] = useState('journal');
  const [preset, setPreset] = useState('30d');
  const [from, setFrom] = useState(iso(addDays(-29)));
  const [to, setTo] = useState(iso(new Date()));

  // ---- filters (journal & account statement) ----
  const [source, setSource] = useState('');
  const [account, setAccount] = useState('');
  const [q, setQ] = useState('');
  const [minAmt, setMinAmt] = useState('');
  const [maxAmt, setMaxAmt] = useState('');

  const [journal, setJournal] = useState(null);
  const [trial, setTrial] = useState(null);
  const [stmt, setStmt] = useState(null);
  const [stmtCode, setStmtCode] = useState('');
  const [aging, setAging] = useState(null);
  const [loading, setLoading] = useState(false);

  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (source) p.set('source', source);
    if (account) p.set('account', account);
    if (q.trim()) p.set('q', q.trim());
    if (minAmt) p.set('min', minAmt);
    if (maxAmt) p.set('max', maxAmt);
    return p.toString();
  }, [from, to, source, account, q, minAmt, maxAmt]);

  const loadJournal = useCallback(() => {
    setLoading(true);
    api(`/ledger/journal?${qs}&limit=500`)
      .then(setJournal)
      .catch((err) => toast.error('Ledger failed', err.message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qs]);

  useEffect(() => { loadJournal(); }, [loadJournal]);
  useEffect(() => { api('/ledger/receivables-aging').then(setAging).catch(() => setAging({ buckets: [], total: 0, bills: 0, customers: [] })); }, [journal]);
  useEffect(() => {
    if (tab === 'trial') api(`/ledger/trial-balance?${qs}`).then(setTrial).catch((err) => toast.error('Trial balance failed', err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, qs]);
  useEffect(() => {
    if (tab === 'account' && stmtCode) {
      api(`/ledger/account/${encodeURIComponent(stmtCode)}?${qs}`).then(setStmt).catch((err) => toast.error('Statement failed', err.message));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, stmtCode, qs]);

  const applyPreset = (id) => {
    setPreset(id);
    const end = iso(new Date());
    if (id === 'today') { setFrom(end); setTo(end); }
    else if (id === '7d') { setFrom(iso(addDays(-6))); setTo(end); }
    else if (id === '30d') { setFrom(iso(addDays(-29))); setTo(end); }
    else if (id === '90d') { setFrom(iso(addDays(-89))); setTo(end); }
    else if (id === 'fy') { setFrom('2026-04-01'); setTo(end); }
    else if (id === 'all') { setFrom(''); setTo(''); }
  };

  const clearFilters = () => { setSource(''); setAccount(''); setQ(''); setMinAmt(''); setMaxAmt(''); };
  const hasFilters = source || account || q.trim() || minAmt || maxAmt;
  const filterCount = [source, account, q.trim(), minAmt, maxAmt].filter(Boolean).length;

  const exportCsv = () => { window.location.href = `/api/ledger/journal.csv?${qs}`; };

  const accounts = journal?.accounts || [];
  const accountName = (code) => accounts.find((a) => a.code === code)?.name || code;
  const totalDebit = journal?.totals?.debit || 0;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Ledger &amp; Books</h1>
          <p className="page-sub">Double-entry books — every sale, receipt, purchase, expense and write-off posts a balanced Dr/Cr entry. Derived live from your operations; hand any screen to your CA.</p>
        </div>
        <button className="btn btn-ghost" onClick={exportCsv} title="Download journal as CSV"><Download size={15} /> Export journal CSV</button>
      </div>

      {/* ---- range + presets ---- */}
      <div className="card card-pad section-gap" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {PRESETS.map((p) => <button key={p.id} className={`chip${preset === p.id ? ' active' : ''}`} onClick={() => applyPreset(p.id)}>{p.label}</button>)}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginLeft: 'auto' }}>
          <label style={{ fontSize: 11, color: 'var(--muted)' }}>From <input type="date" className="input" style={{ width: 'auto', display: 'inline-block' }} value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setPreset(''); }} /></label>
          <label style={{ fontSize: 11, color: 'var(--muted)' }}>To <input type="date" className="input" style={{ width: 'auto', display: 'inline-block' }} value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPreset(''); }} /></label>
        </div>
      </div>

      {/* ---- filter bar ---- */}
      <div className="card card-pad section-gap">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Search size={14} color="var(--muted)" />
          <input className="input" style={{ flex: '1 1 180px', minWidth: 140 }} placeholder="Search narration — customer, bill no, product…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input" style={{ width: 'auto' }} value={source} onChange={(e) => setSource(e.target.value)} aria-label="Voucher type">
            <option value="">All voucher types</option>
            {SOURCES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <select className="input" style={{ width: 'auto', maxWidth: 220 }} value={account} onChange={(e) => setAccount(e.target.value)} aria-label="Account">
            <option value="">All accounts</option>
            {GROUP_ORDER.map((g) => {
              const inGroup = accounts.filter((a) => a.group === g);
              if (!inGroup.length) return null;
              return <optgroup key={g} label={g}>{inGroup.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}</optgroup>;
            })}
          </select>
          <input className="input" style={{ width: 100 }} type="number" min="0" placeholder="Min ₹" value={minAmt} onChange={(e) => setMinAmt(e.target.value)} aria-label="Minimum amount" />
          <input className="input" style={{ width: 100 }} type="number" min="0" placeholder="Max ₹" value={maxAmt} onChange={(e) => setMaxAmt(e.target.value)} aria-label="Maximum amount" />
          {hasFilters && <button className="btn btn-ghost btn-sm" onClick={clearFilters}><X size={12} /> Clear ({filterCount})</button>}
        </div>
      </div>

      {/* ---- tabs ---- */}
      <div className="chip-row section-gap" role="tablist" style={{ alignItems: 'center' }}>
        <button className={`chip${tab === 'journal' ? ' active' : ''}`} onClick={() => setTab('journal')} role="tab" aria-selected={tab === 'journal'}><ScrollText size={14} /> Journal</button>
        <button className={`chip${tab === 'account' ? ' active' : ''}`} onClick={() => setTab('account')} role="tab" aria-selected={tab === 'account'}><Building2 size={14} /> Ledger account</button>
        <button className={`chip${tab === 'trial' ? ' active' : ''}`} onClick={() => setTab('trial')} role="tab" aria-selected={tab === 'trial'}><Scale size={14} /> Trial balance</button>
      </div>

      {/* ================= JOURNAL ================= */}
      {tab === 'journal' && (
        <div className="card card-pad section-gap">
          <div className="card-title">
            <span>Journal — all vouchers</span>
            <small>{journal ? `${journal.total} entr${journal.total === 1 ? 'y' : 'ies'} · ${money(totalDebit, 0)} total Dr` : 'Loading…'}</small>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Date</th><th>Voucher</th><th>Narration</th><th>Account</th><th className="num">Debit (₹)</th><th className="num">Credit (₹)</th></tr></thead>
              <tbody>
                {journal === null ? <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--muted)', padding: 22 }}>Opening the books…</td></tr>
                  : journal.entries.length === 0 ? <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--muted)', padding: 26 }}>Nothing in range{hasFilters ? ' with these filters' : ''}. Complete a sale or widen the dates.</td></tr>
                  : journal.entries.flatMap((e) => e.lines.map((l, i) => (
                    <tr key={`${e.id}-${i}`} style={i === 0 ? { borderTop: '2px solid var(--border)' } : undefined}>
                      <td className="mono" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>{i === 0 ? String(e.date).slice(0, 10) : ''}</td>
                      <td style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '.08em', color: 'var(--muted)' }}>{i === 0 ? e.source.replace('_', ' ') : ''}</td>
                      <td style={{ fontSize: 12, maxWidth: 340 }}>{i === 0 ? e.narration : ''}</td>
                      <td style={{ fontSize: 12 }}>{accountName(l.account)}</td>
                      <td className="num mono">{l.debit ? money(l.debit) : ''}</td>
                      <td className="num mono">{l.credit ? money(l.credit) : ''}</td>
                    </tr>
                  )))}
              </tbody>
            </table>
          </div>
          {journal && journal.total > journal.entries.length && (
            <p style={{ color: 'var(--muted-2)', fontSize: 10.5, marginTop: 8 }}>Showing first {journal.entries.length} of {journal.total} matching entries. Narrow the range or filters — or export the full CSV.</p>
          )}
        </div>
      )}

      {/* ================= ACCOUNT STATEMENT ================= */}
      {tab === 'account' && (
        <div className="card card-pad section-gap">
          <div className="card-title">
            <span>Ledger account statement</span>
            <small>opening → running → closing</small>
          </div>
          <div style={{ position: 'relative', marginBottom: 12 }}>
            <select className="input" style={{ width: '100%' }} value={stmtCode} onChange={(e) => setStmtCode(e.target.value)} aria-label="Pick account">
              <option value="">Pick an account…</option>
              {GROUP_ORDER.map((g) => {
                const inGroup = accounts.filter((a) => a.group === g);
                if (!inGroup.length) return null;
                return <optgroup key={g} label={g}>{inGroup.map((a) => <option key={a.code} value={a.code}>{a.name}</option>)}</optgroup>;
              })}
            </select>
            <ChevronDown size={14} style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: 'var(--muted)' }} />
          </div>
          {!stmtCode ? <p style={{ color: 'var(--muted)', padding: '8px 2px' }}>Pick any account — Debtors and Creditors are the ones CAs ask for first.</p>
            : stmt === null ? <p style={{ color: 'var(--muted)', padding: '8px 2px' }}>Posting to the ledger…</p>
            : (
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>Date</th><th>Narration</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
                  <tbody>
                    <tr style={{ color: 'var(--muted)' }}><td colSpan={2}>Opening balance</td><td className="num mono"></td><td className="num mono"></td><td className="num mono">{money(stmt.opening)}</td></tr>
                    {stmt.lines.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)', padding: 18 }}>No movement in this range.</td></tr>}
                    {stmt.lines.map((l, i) => (
                      <tr key={i}>
                        <td className="mono" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>{String(l.date).slice(0, 10)}</td>
                        <td style={{ fontSize: 12 }}>{l.narration}</td>
                        <td className="num mono">{l.debit ? money(l.debit) : ''}</td>
                        <td className="num mono">{l.credit ? money(l.credit) : ''}</td>
                        <td className="num mono" style={{ fontWeight: 600 }}>{money(l.balance)}</td>
                      </tr>
                    ))}
                    <tr style={{ background: 'rgb(var(--lime-rgb) / .06)' }}><td colSpan={2} style={{ fontWeight: 800, fontFamily: 'var(--font-display)' }}>Closing balance</td><td className="num mono" style={{ fontWeight: 800 }}>{money(stmt.closing)}</td><td className="num"></td><td className="num mono" style={{ fontWeight: 800, color: 'var(--lime)' }}>{stmt.closing >= 0 ? `${money(stmt.closing)} Dr` : `${money(-stmt.closing)} Cr`}</td></tr>
                  </tbody>
                </table>
              </div>
            )}
        </div>
      )}

      {/* ================= TRIAL BALANCE ================= */}
      {tab === 'trial' && (
        <div className="card card-pad section-gap">
          <div className="card-title">
            <span>Trial balance</span>
            <small>{from || 'beginning'} → {to || 'today'}</small>
          </div>
          {trial === null ? <p style={{ color: 'var(--muted)', padding: 8 }}>Adding up both sides…</p> : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 12, marginBottom: 12, fontSize: 12.5,
                background: trial.balanced ? 'rgb(var(--lime-rgb) / .08)' : 'rgba(251,111,146,.1)',
                border: `1px solid ${trial.balanced ? 'rgb(var(--lime-rgb) / .3)' : 'rgba(251,111,146,.35)'}` }}>
                {trial.balanced
                  ? <><BadgeCheck size={17} color="var(--lime)" /><span><strong>Books balance.</strong> Total debits {money(trial.totalDebit)} = total credits {money(trial.totalCredit)}.</span></>
                  : <><AlertTriangle size={17} color="var(--rose)" /><span><strong>Out of balance by {money(Math.abs(trial.totalDebit - trial.totalCredit))}.</strong> This should never happen — please report it with the date range.</span></>}
              </div>
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>Account</th><th>Group</th><th className="num">Debit (₹)</th><th className="num">Credit (₹)</th><th className="num">Net</th></tr></thead>
                  <tbody>
                    {trial.rows.map((r) => (
                      <tr key={r.code}>
                        <td>{r.name}<div className="cell-sub">{r.code.startsWith('EXP:') ? 'expense head' : `A/c ${r.code}`}</div></td>
                        <td style={{ fontSize: 11, color: 'var(--muted)' }}>{r.group}</td>
                        <td className="num mono">{r.debit ? money(r.debit) : ''}</td>
                        <td className="num mono">{r.credit ? money(r.credit) : ''}</td>
                        <td className="num mono" style={{ fontWeight: 600 }}>{money(Math.abs(r.balance))} {r.side}</td>
                      </tr>
                    ))}
                    {trial.rows.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', color: 'var(--muted)', padding: 22 }}>No transactions in this range.</td></tr>}
                  </tbody>
                  {trial.rows.length > 0 && (
                    <tfoot>
                      <tr>
                        <td colSpan={2} style={{ fontWeight: 800, fontFamily: 'var(--font-display)' }}>TOTAL</td>
                        <td className="num mono" style={{ fontWeight: 800, color: 'var(--lime)' }}>{money(trial.totalDebit)}</td>
                        <td className="num mono" style={{ fontWeight: 800, color: 'var(--lime)' }}>{money(trial.totalCredit)}</td>
                        <td className="num mono" />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
              <p style={{ color: 'var(--muted-2)', fontSize: 10.5, marginTop: 10 }}>
                Assets carry Dr balances; liabilities, income carry Cr. Purchases &amp; expenses stay on the Dr side (trading shortcut — no inventory valuation yet). Output tax is a liability until you file GSTR-3B and pay it.
              </p>
            </>
          )}
        </div>
      )}

      {/* ---------- udhaar aging: the 'what hurts' lens ---------- */}
      <div className="card card-pad section-gap">
        <div className="card-title">
          <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Hourglass size={16} color="var(--amber)" /> Udhaar aging — money stuck outside</span>
          <small>{aging ? `${money(aging.total, 0)} across ${aging.bills} bill${aging.bills === 1 ? '' : 's'}` : 'Reading the khata…'}</small>
        </div>
        {aging === null ? <p style={{ color: 'var(--muted)', fontSize: 12 }}>Bucketing outstanding bills…</p>
          : aging.bills === 0 ? <p style={{ color: 'var(--muted)', fontSize: 12.5, padding: '4px 2px' }}>Zero udhaar outstanding — every bill is settled. That’s what “healthy” looks like.</p>
          : (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                {aging.buckets.map((b) => (
                  <div key={b.id} style={{ flex: '1 1 110px', minWidth: 104, border: '1px solid var(--line)', borderRadius: 12, padding: '10px 12px', background: b.id === 'm3plus' ? 'rgba(251,111,146,.07)' : 'var(--panel)' }}>
                    <div style={{ fontSize: 10, letterSpacing: '.08em', textTransform: 'uppercase', color: 'var(--muted)' }}>{b.label}</div>
                    <div className="mono" style={{ fontSize: 16, fontWeight: 700, marginTop: 3, color: b.id === 'm3plus' ? 'var(--rose)' : undefined }}>{money(b.total, 0)}</div>
                    <div style={{ fontSize: 10, color: 'var(--muted-2)' }}>{b.n} bill{b.n === 1 ? '' : 's'}</div>
                  </div>
                ))}
              </div>
              {aging.customers.length > 0 && (
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>Customer</th><th className="num">Bills</th><th className="num">Oldest</th><th className="num">Due</th></tr></thead>
                    <tbody>
                      {aging.customers.slice(0, 8).map((c) => (
                        <tr key={c.name}>
                          <td>{c.name}</td>
                          <td className="num mono">{c.bills}</td>
                          <td className="num mono" style={{ color: c.oldest_days > 30 ? 'var(--rose)' : 'var(--amber)' }}>{c.oldest_days}d</td>
                          <td className="num mono" style={{ fontWeight: 700 }}>{money(c.due)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {aging.customers.length > 8 && <p style={{ color: 'var(--muted-2)', fontSize: 10.5, marginTop: 6 }}>+{aging.customers.length - 8} more customers — Export journal CSV and filter “Receipts” for the full picture.</p>}
            </>
          )}
      </div>

      <p style={{ color: 'var(--muted-2)', fontSize: 10.5, marginTop: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
        <Landmark size={13} /> Books are derived live from operational data — deleting a bill/purchase/expense re-derives the journal instantly. For a permanent legal record, use Settings → Backup regularly, and the audit log already captures every change.
      </p>
    </div>
  );
}
