// shopdesk AI — the counter assistant. Chat, ask, or command; every ACTION waits for
// per-step approval. Reads (live data) run on the server; writes happen here, through
// the normal authenticated API, only after the owner taps Approve.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Sparkles, X, Send, Mic, MicOff, Check, ShieldCheck, CircleAlert, Trash2, ChevronRight, ReceiptText, Loader2,
} from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../store.jsx';
import { useToast } from './ui.jsx';

const CART_KEY = 'shopdesk-cart-v1';
const newLineId = () => `l-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const EXAMPLES = [
  'What did I sell today?',
  'Make a bill for Anita: 2 soaps and 1 tea, cash',
  'What expires in the next 30 days?',
  'Record a ₹500 transport expense',
];

const loadChat = () => {
  try { return JSON.parse(sessionStorage.getItem('shopdesk-ai-chat') || '[]'); } catch { return []; }
};

export default function AiAssistant() {
  const { play } = useApp();
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState(loadChat);
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [listening, setListening] = useState(false);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const recognitionRef = useRef(null);
  const idRef = useRef(0);
  const nextId = () => { idRef.current += 1; return `m-${Date.now()}-${idRef.current}`; };

  const SpeechRec = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

  useEffect(() => { sessionStorage.setItem('shopdesk-ai-chat', JSON.stringify(messages.slice(-40))); }, [messages]);
  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }); }, [messages, thinking]);

  const toggle = useCallback((force) => {
    setOpen((v) => {
      const next = force ?? !v;
      if (next) play('open');
      return next;
    });
  }, [play]);

  // Alt+A toggles · Escape closes · 'shopdesk:ai' events open (optionally with a prompt)
  useEffect(() => {
    const onKey = (e) => {
      if (e.altKey && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); toggle(); }
      if (e.key === 'Escape') setOpen(false);
    };
    const onEvent = (e) => {
      toggle(true);
      const prompt = e?.detail?.prompt;
      if (prompt) setTimeout(() => sendRef.current?.(prompt), 80);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('shopdesk:ai', onEvent);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('shopdesk:ai', onEvent); };
  }, [toggle]);

  useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 60); }, [open]);

  const send = useCallback(async (raw) => {
    const text = String(raw ?? input).trim();
    if (!text || thinking) return;
    play('add');
    setInput('');
    const userMsg = { id: nextId(), role: 'user', content: text };
    setMessages((prev) => [...prev, userMsg]);
    setThinking(true);
    try {
      const history = [...messages, userMsg].slice(-12).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
      const res = await api('/ai/chat', { method: 'POST', body: { messages: history, page: location.pathname } });
      setMessages((prev) => [...prev, {
        id: nextId(),
        role: 'assistant',
        content: res.reply || (res.plan ? 'Here’s what I’ll do — approve each step:' : ''),
        plan: res.plan ? res.plan.map((step) => ({ ...step, status: 'pending', result: '' })) : null,
      }]);
    } catch (err) {
      setMessages((prev) => [...prev, { id: nextId(), role: 'assistant', content: `⚠ ${err.message}`, plan: null, error: true }]);
      play('error');
    } finally {
      setThinking(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input, thinking, messages, location.pathname, play]);
  const sendRef = useRef(send);
  useEffect(() => { sendRef.current = send; }, [send]);

  const updateStep = (msgId, stepIdx, patch) => {
    setMessages((prev) => prev.map((m) => (m.id !== msgId ? m : {
      ...m,
      plan: m.plan.map((s, i) => (i === stepIdx ? { ...s, ...patch } : s)),
    })));
  };

  const approveStep = async (msgId, stepIdx) => {
    const msg = messages.find((m) => m.id === msgId);
    const step = msg?.plan?.[stepIdx];
    if (!step || step.status !== 'pending') return;
    updateStep(msgId, stepIdx, { status: 'running' });
    try {
      let result = 'Done.';
      if (step.tool === 'build_bill') {
        const prods = await api('/products');
        const lines = step.args.lines || [];
        const saved = (() => { try { return JSON.parse(localStorage.getItem(CART_KEY) || '[]'); } catch { return []; } })();
        const added = [], skipped = [];
        for (const line of lines) {
          const q = String(line.query || '').toLowerCase().trim();
          const p = prods.find((x) => x.name.toLowerCase().includes(q) || (x.sku || '').toLowerCase() === q);
          if (!p || p.stock <= 0) { skipped.push(line.query); continue; }
          const qty = Math.max(1, Math.min(Number(line.qty) || 1, p.stock));
          const existing = saved.find((l) => l.product_id === p.id);
          if (existing) existing.qty = Math.min((existing.qty || 0) + qty, p.stock);
          else saved.push({ product_id: p.id, name: p.name, unit: p.unit, price: p.price, cost: p.cost, tax_rate: p.tax_rate, discount: 0, qty, stock: p.stock, bv: p.bv || 0, line_id: newLineId() });
          added.push(`${qty}× ${p.name}`);
        }
        localStorage.setItem(CART_KEY, JSON.stringify(saved));
        window.dispatchEvent(new CustomEvent('shopdesk:cart-refresh'));
        navigate('/billing');
        result = added.length
          ? `In the cart: ${added.join(', ')}${skipped.length ? ` · skipped: ${skipped.join(', ')}` : ''} — review at the counter, then complete the sale.`
          : 'Nothing added — no matching products found.';
      } else if (step.tool === 'record_expense') {
        const amount = Number(step.args.amount) || 0;
        if (amount <= 0) throw new Error('Amount must be greater than 0');
        const rawCat = String(step.args.category || '').trim().slice(0, 80);
        const category = rawCat.length >= 2 ? rawCat : 'Miscellaneous';
        await api('/expenses', { method: 'POST', body: { amount, category, payment_method: 'cash', notes: String(step.args.notes || 'Recorded via shopdesk AI').slice(0, 300) } });
        result = `Expense ₹${amount.toFixed(2)} recorded.`;
      } else if (step.tool === 'create_customer') {
        if (!String(step.args.name || '').trim()) throw new Error('Name is required');
        const created = await api('/customers', { method: 'POST', body: { name: String(step.args.name).trim(), phone: String(step.args.phone || '').trim(), gstin: '' } });
        result = `Customer “${created.name}” added.`;
      } else if (step.tool === 'record_adjustment') {
        const prods = await api(`/products?q=${encodeURIComponent(step.args.product_query || '')}`);
        const p = Array.isArray(prods) ? prods[0] : null;
        if (!p) throw new Error(`No product matches “${step.args.product_query}”`);
        const delta = Number(step.args.delta) || 0;
        await api(`/products/${p.id}/adjust-stock`, { method: 'POST', body: { delta, reason: String(step.args.reason || 'AI adjustment').slice(0, 120) } });
        result = `${p.name}: stock ${delta >= 0 ? '+' : ''}${delta}.`;
      }
      updateStep(msgId, stepIdx, { status: 'done', result });
      play('success');
    } catch (err) {
      updateStep(msgId, stepIdx, { status: 'error', result: err.message });
      play('error');
    }
  };

  const skipStep = (msgId, stepIdx) => { updateStep(msgId, stepIdx, { status: 'skipped', result: 'Skipped.' }); play('remove'); };

  const stepLabel = (step) => {
    const a = step.args || {};
    if (step.tool === 'build_bill') return `Add to cart — ${(a.lines || []).map((l) => `${l.qty}× ${l.query}`).join(', ') || '…'}${a.payment_method ? ` · ${String(a.payment_method).toUpperCase()}` : ''}`;
    if (step.tool === 'record_expense') return `Record expense — ₹${Number(a.amount) || 0}${a.category ? ` · ${a.category}` : ''}`;
    if (step.tool === 'create_customer') return `Add customer — “${a.name || '?'}”${a.phone ? ` · ${a.phone}` : ''}`;
    if (step.tool === 'record_adjustment') return `Adjust stock — ${a.delta >= 0 ? '+' : ''}${a.delta} · ${a.product_query || ''}`;
    return step.tool;
  };

  const toggleMic = () => {
    if (!SpeechRec) { toast.error('Voice not available', 'Use Chrome or Edge — voice input needs the Web Speech API.'); return; }
    if (listening) { recognitionRef.current?.stop(); setListening(false); return; }
    const rec = new SpeechRec();
    recognitionRef.current = rec;
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => { const transcript = e.results?.[0]?.[0]?.transcript || ''; setInput((v) => (v ? `${v} ${transcript}` : transcript)); };
    rec.onerror = () => { setListening(false); toast.error('Mic trouble', 'Check microphone permission and try again.'); };
    rec.onend = () => setListening(false);
    try { rec.start(); setListening(true); play('open'); } catch { setListening(false); }
  };

  return (
    <>
      {/* FAB */}
      <button className="ai-fab" onClick={() => toggle()} aria-label="Open shopdesk AI (Alt+A)" title="shopdesk AI — Alt+A">
        <Sparkles size={22} strokeWidth={2} />
        <span className="ai-fab-ring" aria-hidden="true" />
      </button>

      {/* panel */}
      <AnimatePresence>
        {open && (
          <motion.aside
            className="ai-panel"
            role="dialog" aria-label="shopdesk AI assistant"
            initial={{ x: 480, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 480, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 360, damping: 36 }}>
            <div className="ai-head">
              <span className="ai-head-icon"><Sparkles size={17} /></span>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="ai-title">shopdesk <em>AI</em></div>
                <div className="ai-sub">asks, looks up, drafts — you approve every step</div>
              </div>
              <button className="icon-btn subtle" title="Clear conversation" aria-label="Clear conversation" onClick={() => { setMessages([]); play('remove'); }}><Trash2 size={15} /></button>
              <button className="icon-btn subtle" aria-label="Close assistant" onClick={() => setOpen(false)}><X size={17} /></button>
            </div>

            <div className="ai-messages scroll-thin" ref={listRef} aria-live="polite">
              {messages.length === 0 && (
                <div className="ai-empty">
                  <Sparkles size={30} strokeWidth={1.4} color="var(--violet)" style={{ margin: '0 auto 10px' }} />
                  <div className="ai-empty-title">Say it, don’t tap it.</div>
                  <div className="ai-empty-sub">I read your live stock, today’s sales, khata and expiry batches. For actions I draft — you approve.</div>
                  <div className="ai-chips">
                    {EXAMPLES.map((ex) => <button key={ex} className="chip" style={{ textAlign: 'left' }} onClick={() => send(ex)}>{ex}</button>)}
                  </div>
                </div>
              )}
              {messages.map((m) => (
                <div key={m.id} className={`ai-msg ${m.role}${m.error ? ' err' : ''}`}>
                  <div className="ai-bubble">{m.content}</div>
                  {m.plan?.map((step, i) => (
                    <div key={i} className={`ai-step ${step.status}`}>
                      <div className="ai-step-head"><ReceiptText size={13} style={{ flex: 'none' }} /><span>{stepLabel(step)}</span></div>
                      {step.status === 'pending' && (
                        <div className="ai-step-actions">
                          <button className="btn btn-primary btn-sm" onClick={() => approveStep(m.id, i)}><Check size={13} /> Approve</button>
                          <button className="btn btn-ghost btn-sm" onClick={() => skipStep(m.id, i)}>Skip</button>
                        </div>
                      )}
                      {step.status === 'running' && <div className="ai-step-note running"><Loader2 size={12} className="spin-inline" /> doing it…</div>}
                      {step.status === 'done' && <div className="ai-step-note done"><ShieldCheck size={12} /> {step.result}</div>}
                      {step.status === 'error' && <div className="ai-step-note err"><CircleAlert size={12} /> {step.result}</div>}
                      {step.status === 'skipped' && <div className="ai-step-note skipped">Skipped.</div>}
                    </div>
                  ))}
                </div>
              ))}
              {thinking && (
                <div className="ai-msg assistant">
                  <div className="ai-bubble ai-thinking"><i /><i /><i /></div>
                </div>
              )}
            </div>

            <form className="ai-input-row" onSubmit={(e) => { e.preventDefault(); send(); }}>
              {SpeechRec && (
                <button type="button" className={`ai-mic${listening ? ' live' : ''}`} onClick={toggleMic} aria-label={listening ? 'Stop listening' : 'Speak your command'} title="Voice — en-IN">
                  {listening ? <MicOff size={16} /> : <Mic size={16} />}
                </button>
              )}
              <input
                ref={inputRef}
                className="input ai-input"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={listening ? 'Listening… speak now' : 'e.g. “Bill for Anita: 2 soap 1 tea, UPI”'}
                aria-label="Message shopdesk AI"
                maxLength={600}
              />
              <button type="submit" className="ai-send" disabled={!input.trim() || thinking} aria-label="Send">
                <ChevronRight size={19} strokeWidth={2.4} />
              </button>
            </form>
            <div className="ai-foot">Runs on your API key (Settings → AI Assistant). Nothing is saved without your Approve tap.</div>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}
