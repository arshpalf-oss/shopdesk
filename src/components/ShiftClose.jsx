// shopdesk — “Close the counter”: end-of-day summary, cash count & share sheet
import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ClipboardCheck, Printer, Copy, CheckCheck, Share2, X, Banknote, Smartphone, CreditCard,
  Landmark, BookOpen, TrendingUp, ReceiptText, ShoppingBag, Wallet,
} from 'lucide-react';
import { api, PAY_METHOD_LABEL } from '../api.js';
import { useApp } from '../store.jsx';

const METHOD_ICON = { cash: Banknote, upi: Smartphone, card: CreditCard, bank: Landmark, credit: BookOpen };

function localIso(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export default function ShiftClose({ open, onClose }) {
  const { money, play, business } = useApp();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    play('open');
    setData(null);
    setError('');
    setCopied(false);
    const today = localIso(new Date());
    api(`/reports/summary?from=${today}&to=${today}`)
      .then(setData)
      .catch((e) => setError(e.message || 'Could not load today’s numbers.'));
  }, [open, play]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    if (open) window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const summaryText = useMemo(() => {
    if (!data) return '';
    const d = new Date();
    const lines = [
      `${business?.name || 'shopdesk'} — Day close · ${d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}`,
      `Sales ₹${data.kpis.revenue.toFixed(2)} · ${data.kpis.invoices} bills · avg ₹${data.kpis.avgBill.toFixed(2)}`,
      ...data.byPayment.map((p) => `${PAY_METHOD_LABEL[p.method] || p.method}: ₹${Number(p.total).toFixed(2)} (${p.n})`),
      `Collected ₹${data.kpis.collected.toFixed(2)} · Expenses ₹${data.kpis.expenses.toFixed(2)} · Net ₹${data.kpis.netProfit.toFixed(2)}`,
      `Items sold: ${Math.round(data.kpis.itemsSold)}`,
      data.topProducts?.length ? `Top: ${data.topProducts.slice(0, 3).map((t) => `${t.name} (${Math.round(t.qty)})`).join(', ')}` : null,
    ].filter(Boolean);
    return lines.join('\n');
  }, [data, business]);

  const copySummary = async () => {
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopied(true);
      play('success');
      setTimeout(() => setCopied(false), 2200);
    } catch {
      play('error');
    }
  };

  const waLink = `https://wa.me/?text=${encodeURIComponent(summaryText)}`;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="modal-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onMouseDown={onClose} role="presentation">
          <motion.div className="modal-panel shift-print" role="dialog" aria-modal="true" aria-label="Day close summary"
            initial={{ opacity: 0, y: 34, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 18, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 340, damping: 30 }}
            onMouseDown={(e) => e.stopPropagation()}>

            <div className="modal-head no-print">
              <div>
                <h2 className="modal-title">Close the <em>counter</em></h2>
                <p className="modal-sub">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · match the cash drawer before you lock up</p>
              </div>
              <button className="icon-btn" onClick={onClose} aria-label="Close" style={{ color: 'var(--muted)' }}><X size={19} /></button>
            </div>

            {error && (
              <p style={{ color: 'var(--rose)', fontSize: 12.5, padding: '18px 6px', textAlign: 'center' }}>{error}</p>
            )}

            {!error && !data && (
              <div style={{ padding: '28px 0', textAlign: 'center', color: 'var(--muted)', fontSize: 12.5 }}>
                <span className="spinner light" style={{ width: 22, height: 22, margin: '0 auto 12px' }} />
                Adding up today’s bills…
              </div>
            )}

            {data && (
              <>
                <div className="shift-hero">
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 9.5, letterSpacing: '.24em', color: 'var(--muted)', textTransform: 'uppercase' }}>Today’s sales</div>
                  <div className="amount">{money(data.kpis.revenue, 0)}</div>
                  <div style={{ color: 'var(--muted)', fontSize: 11, marginTop: 2 }}>{data.kpis.invoices} {data.kpis.invoices === 1 ? 'bill' : 'bills'} · avg {money(data.kpis.avgBill)}</div>
                </div>

                <div className="shift-kpis">
                  <div className="shift-kpi"><b>{data.kpis.invoices}</b><span><ReceiptText size={10} style={{ verticalAlign: '-1px' }} /> Bills</span></div>
                  <div className="shift-kpi"><b>{Math.round(data.kpis.itemsSold)}</b><span><ShoppingBag size={10} style={{ verticalAlign: '-1px' }} /> Items</span></div>
                  <div className="shift-kpi"><b>{money(data.kpis.collected, 0)}</b><span><TrendingUp size={10} style={{ verticalAlign: '-1px' }} /> Collected</span></div>
                  <div className="shift-kpi"><b>{money(data.kpis.expenses, 0)}</b><span><Wallet size={10} style={{ verticalAlign: '-1px' }} /> Expenses</span></div>
                </div>

                <div className="card-title" style={{ margin: '14px 0 6px', fontSize: 11 }}>
                  <span>Where the money went — by mode</span>
                </div>
                <div className="shift-rows">
                  {data.byPayment.length === 0 && <div className="shift-row"><span style={{ color: 'var(--muted)' }}>No bills yet today — the day is still young.</span></div>}
                  {data.byPayment.map((p) => {
                    const Icon = METHOD_ICON[p.method] || Banknote;
                    return (
                      <div className="shift-row" key={p.method}>
                        <Icon size={15} color="var(--muted)" style={{ flex: 'none' }} />
                        <span>{PAY_METHOD_LABEL[p.method] || p.method} <small style={{ color: 'var(--muted-2)' }}>· {p.n} {p.n === 1 ? 'bill' : 'bills'}</small></span>
                        <b>{money(p.total)}</b>
                      </div>
                    );
                  })}
                </div>

                {data.topProducts?.length > 0 && (
                  <>
                    <div className="card-title" style={{ margin: '14px 0 6px', fontSize: 11 }}>
                      <span>Top movers today</span>
                    </div>
                    <div className="shift-rows">
                      {data.topProducts.slice(0, 3).map((t) => (
                        <div className="shift-row" key={t.name}>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.name}</span>
                          <b>{Math.round(t.qty)} pcs</b>
                        </div>
                      ))}
                    </div>
                  </>
                )}

                <p style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 14, marginBottom: 0, lineHeight: 1.6 }}>
                  <b style={{ color: 'var(--text)' }}>Cash drawer check:</b> count the cash tray — it should read the cash row above. Udhar stays on paper until it’s collected.
                </p>

                <div className="modal-foot no-print" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <button className="btn btn-ghost" onClick={copySummary}>
                    {copied ? <CheckCheck size={15} color="var(--lime)" /> : <Copy size={15} />} {copied ? 'Copied!' : 'Copy summary'}
                  </button>
                  <a className="btn btn-ghost" href={waLink} target="_blank" rel="noreferrer">
                    <Share2 size={15} /> Share on WhatsApp
                  </a>
                  <button className="btn btn-ghost" onClick={() => window.print()}><Printer size={15} /> Print</button>
                  <button className="btn btn-primary" style={{ marginLeft: 'auto' }} onClick={onClose}><ClipboardCheck size={15} /> Done</button>
                </div>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
