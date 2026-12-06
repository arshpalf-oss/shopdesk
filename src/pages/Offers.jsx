// shopdesk — store offers (promotions the owner builds for the counter)
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BadgePercent, Plus, Pencil, Trash2, Gift, X, Zap, ShoppingBag, Check,
} from 'lucide-react';
import { api } from '../api.js';
import { useApp } from '../store.jsx';
import { useToast, Modal, EmptyState, TableSkeleton } from '../components/ui.jsx';

const blankOffer = {
  name: '',
  cond_type: 'items',
  cond_value: 2,
  cond_product_id: '',
  reward_type: 'free_items',
  reward_percent: 10,
  reward_amount: 50,
  reward_product_id: '',
  active: true,
  items: [{ product_id: '', qty: 1 }],
};

const PRESETS = [
  { label: 'Buy 2 get 1 free', patch: { name: 'Buy 2 get 1 free', cond_type: 'items', cond_value: 2, reward_type: 'free_items', items: [{ product_id: '', qty: 1 }] } },
  { label: 'Spend ₹1000, flat ₹60 off', patch: { name: 'Spend 1000 save 60', cond_type: 'amount', cond_value: 1000, reward_type: 'fixed_off', reward_amount: 60 } },
  { label: 'Buy 6, 10% off everything', patch: { name: 'Buy 6 get 10% off', cond_type: 'items', cond_value: 6, reward_type: 'percent_off', reward_percent: 10, reward_product_id: '' } },
  { label: '5+ of one item, it’s 50% off', patch: { name: 'Bulk saver', cond_type: 'product_items', cond_value: 5, reward_type: 'percent_off', reward_percent: 50, reward_product_id: '' } },
];

export default function Offers() {
  const { money, play, business } = useApp();
  const toast = useToast();

  const [offers, setOffers] = useState(null);
  const [products, setProducts] = useState([]);
  const [editing, setEditing] = useState(null); // null | 'new' | offer
  const [form, setForm] = useState(blankOffer);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);

  const load = useCallback(() => {
    Promise.all([api('/offers'), api('/products')])
      .then(([o, p]) => { setOffers(o); setProducts(p); })
      .catch((err) => { toast.error('Couldn’t load offers', err.message); setOffers([]); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { load(); }, [load]);

  const productName = useCallback((id) => products.find((p) => p.id === id)?.name || 'an item', [products]);

  const describe = useCallback((o) => {
    const cond = o.cond_type === 'items'
      ? `Buy any ${o.cond_value}+ product${o.cond_value > 1 ? 's' : ''}`
      : o.cond_type === 'amount'
        ? `Spend ${money(o.cond_value, 0)}+`
        : `Buy ${o.cond_value}+ of ${productName(o.cond_product_id)}`;
    let reward;
    if (o.reward_type === 'free_items') {
      const items = (o.items || []).filter((i) => i.product_id);
      reward = items.length ? `get ${items.map((i) => `${i.qty}× ${productName(i.product_id)} FREE`).join(' + ')}` : 'get free item(s)';
    } else if (o.reward_type === 'percent_off') {
      reward = `get ${o.reward_percent}% off ${o.reward_product_id ? productName(o.reward_product_id) : 'the whole bill'}`;
    } else {
      reward = `get ${money(o.reward_amount, 0)} flat off the bill`;
    }
    return { cond, reward };
  }, [money, productName]);

  const openNew = (patch) => { setForm({ ...blankOffer, ...(patch || {}) }); setEditing('new'); };
  const openEdit = (o) => {
    setForm({
      name: o.name,
      cond_type: o.cond_type,
      cond_value: o.cond_value,
      cond_product_id: o.cond_product_id || '',
      reward_type: o.reward_type,
      reward_percent: o.reward_percent || 10,
      reward_amount: o.reward_amount || 50,
      reward_product_id: o.reward_product_id || '',
      active: !!o.active,
      items: o.items?.length ? o.items.map((i) => ({ product_id: i.product_id, qty: i.qty })) : [{ product_id: '', qty: 1 }],
    });
    setEditing(o);
  };

  const validate = () => {
    if (!form.name.trim() || form.name.trim().length < 2) return 'Give the offer a name (2+ characters).';
    if (!(Number(form.cond_value) > 0)) return 'The trigger value must be greater than zero.';
    if (form.cond_type === 'product_items' && !form.cond_product_id) return 'Pick the product that triggers this offer.';
    if (form.reward_type === 'free_items' && !form.items.some((i) => i.product_id)) return 'Add at least one free item.';
    if (form.reward_type === 'free_items' && form.items.some((i) => i.product_id && !(Number(i.qty) > 0))) return 'Free item quantities must be at least 1.';
    if (form.reward_type === 'percent_off' && !(Number(form.reward_percent) > 0)) return 'Enter a percentage above 0.';
    if (form.reward_type === 'fixed_off' && !(Number(form.reward_amount) > 0)) return 'Enter a discount amount above ₹0.';
    return null;
  };

  const save = async (e) => {
    e.preventDefault();
    const err = validate();
    if (err) { toast.error('Almost…', err); return; }
    setSaving(true);
    const payload = {
      name: form.name.trim(),
      cond_type: form.cond_type,
      cond_value: Number(form.cond_value),
      cond_product_id: form.cond_type === 'product_items' ? form.cond_product_id : null,
      reward_type: form.reward_type,
      reward_percent: form.reward_type === 'percent_off' ? Number(form.reward_percent) : 0,
      reward_amount: form.reward_type === 'fixed_off' ? Number(form.reward_amount) : 0,
      reward_product_id: form.reward_type === 'percent_off' && form.reward_product_id ? form.reward_product_id : null,
      active: !!form.active,
      items: form.reward_type === 'free_items'
        ? form.items.filter((i) => i.product_id).map((i) => ({ product_id: i.product_id, qty: Number(i.qty) || 1 }))
        : [],
    };
    try {
      if (editing === 'new') {
        const created = await api('/offers', { method: 'POST', body: payload });
        setOffers((prev) => [created, ...(prev || [])]);
        toast.success('Offer live', `“${created.name}” will fire at the counter automatically.`);
      } else {
        const updated = await api(`/offers/${editing.id}`, { method: 'PUT', body: payload });
        setOffers((prev) => (prev || []).map((o) => (o.id === updated.id ? updated : o)));
        toast.success('Offer updated', updated.name);
      }
      setEditing(null);
      play('success');
    } catch (err2) {
      toast.error('Couldn’t save the offer', err2.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!confirmDelete) return;
    try {
      await api(`/offers/${confirmDelete.id}`, { method: 'DELETE' });
      setOffers((prev) => (prev || []).filter((o) => o.id !== confirmDelete.id));
      toast.success('Offer deleted', confirmDelete.name);
      play('remove');
    } catch (err) {
      toast.error('Couldn’t delete', err.message);
    } finally {
      setConfirmDelete(null);
    }
  };

  const toggleActive = async (offer) => {
    try {
      const updated = await api(`/offers/${offer.id}`, {
        method: 'PUT',
        body: {
          name: offer.name, cond_type: offer.cond_type, cond_value: offer.cond_value,
          cond_product_id: offer.cond_product_id || null, reward_type: offer.reward_type,
          reward_percent: offer.reward_percent || 0, reward_amount: offer.reward_amount || 0,
          reward_product_id: offer.reward_product_id || null, active: !offer.active,
          items: (offer.items || []).map((i) => ({ product_id: i.product_id, qty: i.qty })),
        },
      });
      setOffers((prev) => (prev || []).map((o) => (o.id === offer.id ? updated : o)));
      play('tab');
    } catch (err) {
      toast.error('Couldn’t switch the offer', err.message);
    }
  };

  const preview = useMemo(() => describe(form), [describe, form]);
  const bvOn = !!business?.bv_enabled;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Store <em>offers</em></h1>
          <div className="page-sub">Mix any trigger with any reward — the counter applies them automatically while billing.{bvOn && <> Offer items never earn BV.</>}</div>
        </div>
        <button className="btn btn-primary" onClick={() => openNew()}><Plus size={16} /> New offer</button>
      </div>

      {offers === null && <TableSkeleton rows={4} />}

      {offers?.length === 0 && (
        <>
          <EmptyState icon={BadgePercent} title="No offers yet" message="Build once, sell forever — the counter applies them by itself. Try a starting point:" />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center', marginTop: -8, marginBottom: 20 }}>
            {PRESETS.map((p) => (
              <button key={p.label} className="chip" onClick={() => openNew(p.patch)}>{p.label}</button>
            ))}
          </div>
        </>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {offers?.map((offer) => {
          const { cond, reward } = describe(offer);
          return (
            <div key={offer.id} className={`offer-card${offer.active ? '' : ' off'}`}>
              <div style={{ flex: 'none', width: 46, height: 46, borderRadius: 14, display: 'grid', placeItems: 'center', background: offer.active ? 'rgb(var(--lime-rgb) / .12)' : 'var(--panel-2)', border: '1px solid rgb(var(--lime-rgb) / .3)' }}>
                <Gift size={22} color={offer.active ? 'var(--lime)' : 'var(--muted)'} strokeWidth={1.9} />
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 14 }}>{offer.name}</strong>
                  {offer.active
                    ? <span className="pill" style={{ background: 'rgb(var(--lime-rgb) / .15)', color: 'var(--lime)', border: '1px solid rgb(var(--lime-rgb) / .35)', fontSize: 9 }}>LIVE</span>
                    : <span className="pill" style={{ background: 'var(--panel-2)', color: 'var(--muted)', fontSize: 9 }}>PAUSED</span>}
                </div>
                <div className="offer-desc" style={{ marginTop: 3 }}><b>{cond}</b> → {reward}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
                <button type="button" role="switch" aria-checked={offer.active} aria-label={offer.active ? 'Pause offer' : 'Activate offer'}
                  className={`toggle${offer.active ? ' on' : ''}`} onClick={() => toggleActive(offer)}>
                  <span className="knob" />
                </button>
                <button className="icon-btn subtle" style={{ color: 'var(--muted)', borderColor: 'var(--line)' }} onClick={() => openEdit(offer)} aria-label="Edit offer" title="Edit offer"><Pencil size={16} /></button>
                <button className="icon-btn" onClick={() => setConfirmDelete(offer)} aria-label="Delete offer" title="Delete offer"><Trash2 size={16} /></button>
              </div>
            </div>
          );
        })}
      </div>

      {/* ================= create / edit ================= */}
      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'New store offer' : `Edit — ${editing?.name}`} sub="Combine a trigger with a reward. The counter does the rest."
        wide
        footer={<>
          <button className="btn btn-ghost" onClick={() => setEditing(null)}>Cancel</button>
          <button className="btn btn-primary" form="offer-form" type="submit" disabled={saving}>{saving ? <span className="spinner" /> : <><Check size={15} /> Save offer</>}</button>
        </>}>
        <form id="offer-form" onSubmit={save}>
          <div className="field" style={{ marginBottom: 12 }}>
            <label htmlFor="of-name">Offer name</label>
            <input id="of-name" className="input" required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Weekend family pack" maxLength={80} />
          </div>

          {/* ---------- trigger ---------- */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 8px', color: 'var(--amber)' }}>
            <ShoppingBag size={13} />
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: '.22em' }}>WHEN…</span>
          </div>
          <div className="seg" style={{ marginBottom: 10 }}>
            {[['items', 'Any N products'], ['amount', 'Spend ₹N'], ['product_items', 'N of a product']].map(([value, label]) => (
              <button key={value} type="button" className={`seg-item${form.cond_type === value ? ' active' : ''}`} aria-pressed={form.cond_type === value}
                onClick={() => setForm({ ...form, cond_type: value })}>{label}</button>
            ))}
          </div>
          <div className="form-grid" style={{ marginBottom: 12 }}>
            <div className="field">
              <label htmlFor="of-cond-value">{form.cond_type === 'amount' ? 'Minimum spend (₹)' : 'Minimum quantity'}</label>
              <input id="of-cond-value" type="number" min="0" step="any" className="input mono" value={form.cond_value} onChange={(e) => setForm({ ...form, cond_value: e.target.value })} />
            </div>
            {form.cond_type === 'product_items' && (
              <div className="field">
                <label htmlFor="of-cond-product">Which product?</label>
                <select id="of-cond-product" className="input" value={form.cond_product_id} onChange={(e) => setForm({ ...form, cond_product_id: e.target.value })}>
                  <option value="">Pick a product…</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            )}
          </div>

          {/* ---------- reward ---------- */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '4px 0 8px', color: 'var(--lime)' }}>
            <Gift size={13} />
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: '.22em' }}>…THEN…</span>
          </div>
          <div className="seg" style={{ marginBottom: 10 }}>
            {[['free_items', 'Free item(s)'], ['percent_off', '% off'], ['fixed_off', 'Flat ₹ off']].map(([value, label]) => (
              <button key={value} type="button" className={`seg-item${form.reward_type === value ? ' active' : ''}`} aria-pressed={form.reward_type === value}
                onClick={() => setForm({ ...form, reward_type: value })}>{label}</button>
            ))}
          </div>

          {form.reward_type === 'free_items' && (
            <div style={{ marginBottom: 12 }}>
              {form.items.map((item, idx) => (
                <div className="offer-items-row" key={idx}>
                  <select className="input" style={{ flex: 1 }} aria-label={`Free item ${idx + 1}`} value={item.product_id} onChange={(e) => setForm({ ...form, items: form.items.map((it, i) => (i === idx ? { ...it, product_id: e.target.value } : it)) })}>
                    <option value="">Pick a product…</option>
                    {products.map((p) => <option key={p.id} value={p.id}>{p.name} — {money(p.price, 0)}{p.bv > 0 ? ` · BV ${p.bv}` : ''}</option>)}
                  </select>
                  <input type="number" min="1" className="input mono" style={{ width: 64 }} aria-label="Quantity" value={item.qty} onChange={(e) => setForm({ ...form, items: form.items.map((it, i) => (i === idx ? { ...it, qty: e.target.value } : it)) })} />
                  <button type="button" className="icon-btn" onClick={() => setForm({ ...form, items: form.items.filter((_, i) => i !== idx) })} aria-label="Remove free item"><X size={16} /></button>
                </div>
              ))}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setForm({ ...form, items: [...form.items, { product_id: '', qty: 1 }] })}><Plus size={13} /> Add another free item</button>
              <p style={{ fontSize: 10.5, color: 'var(--muted-2)', marginTop: 8, marginBottom: 0 }}>Free units multiply when the trigger is cleared more than once (buy 6 → “Buy 2 get 1 free” gives 3 free). {bvOn && 'BV on free items is always 0.'}</p>
            </div>
          )}

          {form.reward_type === 'percent_off' && (
            <div className="form-grid" style={{ marginBottom: 12 }}>
              <div className="field">
                <label htmlFor="of-percent">% off</label>
                <input id="of-percent" type="number" min="1" max="100" step="any" className="input mono" value={form.reward_percent} onChange={(e) => setForm({ ...form, reward_percent: e.target.value })} />
              </div>
              <div className="field">
                <label>Applies to</label>
                <select className="input" value={form.reward_product_id} onChange={(e) => setForm({ ...form, reward_product_id: e.target.value })}>
                  <option value="">The whole bill</option>
                  {products.map((p) => <option key={p.id} value={p.id}>Only: {p.name}</option>)}
                </select>
              </div>
              <p className="span-2" style={{ fontSize: 10.5, color: 'var(--muted-2)', margin: 0 }}>{bvOn ? 'Discounted items earn 0 BV — they’re marked “on offer” everywhere, including the BV bill.' : 'Marked “on offer” on the bill so you can see what the offer carried.'}</p>
            </div>
          )}

          {form.reward_type === 'fixed_off' && (
            <div className="field" style={{ marginBottom: 12, maxWidth: 220 }}>
              <label htmlFor="of-amount">Flat discount (₹)</label>
              <input id="of-amount" type="number" min="1" step="any" className="input mono" value={form.reward_amount} onChange={(e) => setForm({ ...form, reward_amount: e.target.value })} />
              <span style={{ display: 'block', fontSize: 10.5, color: 'var(--muted-2)', marginTop: 5 }}>A bill-level cut, like a coupon. Doesn’t touch any line’s BV.</span>
            </div>
          )}

          {/* ---------- live preview ---------- */}
          <div className="offer-preview" role="status">
            <Zap size={16} style={{ flex: 'none', marginTop: 2, color: 'var(--lime)' }} />
            <span><b>{form.cond_type === 'items' || form.cond_type === 'amount' || form.cond_type === 'product_items' ? preview.cond : ''}</b>{' → '}{preview.reward}</span>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5, color: 'var(--muted)', cursor: 'pointer', marginTop: 14 }}>
            <button type="button" role="switch" aria-checked={form.active} aria-label="Offer active"
              className={`toggle${form.active ? ' on' : ''}`} onClick={() => setForm({ ...form, active: !form.active })}>
              <span className="knob" />
            </button>
            Offer is live at the counter
          </label>
        </form>
      </Modal>

      {/* ================= delete confirm ================= */}
      <Modal open={!!confirmDelete} onClose={() => setConfirmDelete(null)} title="Delete this offer?"
        footer={<>
          <button className="btn btn-ghost" onClick={() => setConfirmDelete(null)}>Keep it</button>
          <button className="btn btn-danger" onClick={remove}><Trash2 size={14} /> Delete offer</button>
        </>}>
        <p style={{ color: 'var(--muted)', fontSize: 12.5 }}>“{confirmDelete?.name}” will stop applying immediately. Past bills keep their savings — this only affects future sales.</p>
      </Modal>
    </div>
  );
}
