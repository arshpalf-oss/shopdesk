// shopdesk — settings: business, billing, account, backup
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Store, ReceiptText, ShieldCheck, Save, Download, Upload, Lock, KeyRound, UserRound, Building2, TriangleAlert, Trash2, BadgeCheck,
  Monitor, Moon, Sun, Sparkles, Volume2, VolumeX, RotateCw, Wand2, ScrollText, Printer,
} from 'lucide-react';
import { api } from '../api.js';
import { CURRENCIES } from '../api.js';
import { useApp } from '../store.jsx';
import { useToast, Modal } from '../components/ui.jsx';

export default function Settings() {
  const { user, business, refreshBusiness, appearance, setAppearance, resetAppearance, play } = useApp();
  const toast = useToast();
  const isAdmin = user?.role === 'admin';

  const [form, setForm] = useState(null);
  const [savingBiz, setSavingBiz] = useState(false);
  const [dirty, setDirty] = useState(false);

  // AI assistant settings
  const [aiForm, setAiForm] = useState({ enabled: false, base_url: 'https://api.openai.com/v1', model: 'gpt-4o-mini', api_key: '', has_key: false });
  const [aiSaving, setAiSaving] = useState(false);
  // audit trail (admin)
  const [audit, setAudit] = useState(null);

  // account section
  const [displayName, setDisplayName] = useState(user?.name || '');
  const [savingName, setSavingName] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [changing, setChanging] = useState(false);

  // backup / reset
  const fileRef = useRef(null);
  const [restoreFile, setRestoreFile] = useState(null);
  const [restorePayload, setRestorePayload] = useState(null);
  const [restoring, setRestoring] = useState(false);
  const [confirmAction, setConfirmAction] = useState(null); // 'clear'
  const [resetting, setResetting] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState(() => {
    try { return Number(localStorage.getItem('shopdesk-last-backup-at') || 0); } catch { return 0; }
  });
  const recordBackup = () => {
    try { localStorage.setItem('shopdesk-last-backup-at', String(Date.now())); } catch { /* private mode */ }
    setLastBackupAt(Date.now());
    play('success');
  };

  useEffect(() => {
    if (business && !dirty) setForm({ ...business });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [business]);

  useEffect(() => {
    if (!isAdmin) return;
    api('/ai/settings').then((d) => setAiForm({ ...d, api_key: '' })).catch(() => {});
    api('/audit?limit=60').then(setAudit).catch(() => setAudit([]));
  }, [isAdmin]);

  const saveAi = async (e) => {
    e.preventDefault();
    setAiSaving(true);
    try {
      const d = await api('/ai/settings', { method: 'PUT', body: { enabled: aiForm.enabled, base_url: aiForm.base_url, model: aiForm.model, api_key: aiForm.api_key } });
      setAiForm({ ...d, api_key: '' });
      toast.success('AI assistant saved', d.enabled ? `Live — ${d.model}. Press Alt+A anywhere.` : 'Disabled — nothing calls the provider now.');
      play('success');
    } catch (err) {
      toast.error('Couldn’t save AI settings', err.message);
    } finally {
      setAiSaving(false);
    }
  };

  const set = (key, value) => { setForm((f) => ({ ...f, [key]: value })); setDirty(true); };

  const saveBusiness = async (e) => {
    e.preventDefault();
    setSavingBiz(true);
    try {
      await api('/settings', {
        method: 'PUT',
        body: {
          name: form.name, owner_name: form.owner_name, email: form.email, phone: form.phone,
          address: form.address, city: form.city, state: form.state, pincode: form.pincode, gstin: form.gstin,
          invoice_prefix: form.invoice_prefix, purchase_prefix: form.purchase_prefix, upi_id: form.upi_id,
          currency: form.currency, footer_note: form.footer_note, terms: form.terms,
          bv_enabled: !!form.bv_enabled,
          bill_format: form.bill_format || 'a4', invoice_template: form.invoice_template || 'modern',
          bill_logo: !!form.bill_logo, bill_qr: !!form.bill_qr, bill_words: !!form.bill_words,
        },
      });
      await refreshBusiness();
      setDirty(false);
      toast.success('Settings saved', 'Your invoice and business details are live.');
    } catch (err) {
      toast.error('Save failed', err.message);
    } finally {
      setSavingBiz(false);
    }
  };

  const saveName = async (e) => {
    e.preventDefault();
    setSavingName(true);
    try {
      await api('/auth/profile', { method: 'PUT', body: { name: displayName } });
      toast.success('Name updated', 'It will show on new bills you create.');
      window.location.reload();
    } catch (err) {
      toast.error('Couldn’t update name', err.message);
      setSavingName(false);
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    setChanging(true);
    try {
      await api('/auth/change-password', { method: 'POST', body: { current, next } });
      setCurrent(''); setNext('');
      toast.success('Password changed', 'Use the new password next sign-in.');
    } catch (err) {
      toast.error('Password not changed', err.message);
    } finally {
      setChanging(false);
    }
  };

  const pickRestoreFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      if (!payload?.tables) throw new Error('missing tables');
      setRestorePayload(payload);
      setRestoreFile({ name: file.name, size: (file.size / 1024).toFixed(0) });
    } catch {
      toast.error('Not a shopdesk backup', 'Choose a .json file exported from the Backup button.');
    }
  };

  const doRestore = async () => {
    setRestoring(true);
    try {
      await api('/restore', { method: 'POST', body: restorePayload });
      toast.success('Backup restored', 'Everything is back. Reloading…');
      setTimeout(() => window.location.reload(), 700);
    } catch (err) {
      toast.error('Restore failed', err.message);
      setRestoring(false);
    }
  };

  const doAction = async (action, doneMsg) => {
    setResetting(true);
    try {
      await api('/settings/clear-data', { method: 'POST' });
      play('remove');
      toast.success(doneMsg[0], doneMsg[1]);
      setTimeout(() => window.location.reload(), 700);
    } catch (err) {
      toast.error('Action failed', err.message);
      setResetting(false);
      setConfirmAction(null);
    }
  };

  const adminLock = !isAdmin && (
    <div className="error-banner" style={{ borderColor: 'rgba(255,194,75,.35)', background: 'rgba(255,194,75,.07)', color: '#ffd97a', marginBottom: 12 }}>
      <Lock size={16} style={{ flex: 'none' }} />
      <span>You’re signed in as staff. Only the owner (admin) can change business and billing settings.</span>
    </div>
  );

  if (!form) return <div className="skeleton" style={{ height: 400 }} />;

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">Settings &amp; <em>backup</em></h1>
          <div className="page-sub">The control room. Changes apply to every new bill instantly.</div>
        </div>
        {isAdmin && (
          <button className="btn btn-primary" form="business-form" type="submit" disabled={savingBiz || !dirty}>
            {savingBiz ? <span className="spinner" /> : <><Save size={16} /> Save changes{dirty ? ' •' : ''}</>}
          </button>
        )}
      </div>

      {adminLock}

      {/* ============ appearance & feel ============ */}
      <div className="card card-pad section-gap" style={{ marginTop: 0 }}>
        <div className="card-title"><span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Wand2 size={17} color="var(--lime)" /> Appearance &amp; feel</span><small>saved on this device</small></div>
        <p style={{ color: 'var(--muted)', fontSize: 12, marginTop: 0 }}>Every switch here takes effect instantly and is remembered on this device. Nothing is locked in — retune it whenever the mood changes.</p>

        {/* theme */}
        <div className="field" style={{ marginBottom: 16 }}>
          <label id="ap-theme-label">Theme</label>
          <div className="seg" role="group" aria-labelledby="ap-theme-label" style={{ maxWidth: 420 }}>
            {[['system', 'System', Monitor], ['dark', 'Dark', Moon], ['light', 'Light', Sun]].map(([value, label, Icon]) => (
              <button key={value} type="button" className={`seg-item${appearance.theme === value ? ' active' : ''}`}
                aria-pressed={appearance.theme === value}
                onClick={() => { setAppearance({ theme: value }); play('tab'); }}>
                <Icon size={14} style={{ marginRight: 6, verticalAlign: '-2px' }} />{label}
              </button>
            ))}
          </div>
        </div>

        {/* accent */}
        <div className="field" style={{ marginBottom: 16 }}>
          <label>Accent</label>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {[
              ['lime', '#b7f04f', '#4d7c0f'],
              ['amber', '#fbbf24', '#b45309'],
              ['violet', '#c4b5fd', '#6d28d9'],
              ['cyan', '#67e8f9', '#0e7490'],
              ['rose', '#fda4af', '#be123d'],
            ].map(([name, darkSwatch, lightSwatch]) => (
              <button key={name} type="button" onClick={() => { setAppearance({ accent: name }); play('tab'); }}
                aria-label={`Accent ${name}`} aria-pressed={appearance.accent === name}
                style={{
                  width: 40, height: 40, borderRadius: 12, cursor: 'pointer',
                  border: appearance.accent === name ? '2px solid var(--text)' : '2px solid transparent',
                  outline: appearance.accent === name ? '2px solid var(--lime)' : 'none',
                  background: `linear-gradient(135deg, ${darkSwatch} 0 50%, ${lightSwatch} 50% 100%)`,
                  boxShadow: '0 4px 14px rgba(0,0,0,.35)', transition: 'transform .18s, box-shadow .18s',
                }} />
            ))}
          </div>
        </div>

        <div className="form-grid" style={{ alignItems: 'start' }}>
          {/* density */}
          <div className="field">
            <label id="ap-density-label">Density</label>
            <div className="seg" role="group" aria-labelledby="ap-density-label">
              {[['roomy', 'Roomy'], ['comfortable', 'Comfortable'], ['compact', 'Compact']].map(([value, label]) => (
                <button key={value} type="button" className={`seg-item${appearance.density === value ? ' active' : ''}`}
                  aria-pressed={appearance.density === value}
                  onClick={() => { setAppearance({ density: value }); play('tab'); }}>{label}</button>
              ))}
            </div>
          </div>

          {/* motion */}
          <div className="field">
            <label id="ap-motion-label">Motion</label>
            <div className="seg" role="group" aria-labelledby="ap-motion-label">
              {[['full', 'Full motion'], ['reduced', 'Reduced']].map(([value, label]) => (
                <button key={value} type="button" className={`seg-item${appearance.motion === value ? ' active' : ''}`}
                  aria-pressed={appearance.motion === value}
                  onClick={() => { setAppearance({ motion: value }); play('tab'); }}>{label}</button>
              ))}
            </div>
          </div>
        </div>

        <div className="form-grid" style={{ alignItems: 'start', marginTop: 4 }}>
          {/* text size */}
          <div className="field">
            <label id="ap-textscale-label">Text size</label>
            <div className="seg" role="group" aria-labelledby="ap-textscale-label">
              {[['sm', 'Small · A'], ['md', 'Standard'], ['lg', 'Large · A+']].map(([value, label]) => (
                <button key={value} type="button" className={`seg-item${appearance.textScale === value ? ' active' : ''}`}
                  aria-pressed={appearance.textScale === value}
                  onClick={() => { setAppearance({ textScale: value }); play('tab'); }}>{label}</button>
              ))}
            </div>
            <span style={{ display: 'block', fontSize: 10, color: 'var(--muted-2)', marginTop: 6 }}>Bigger text is kinder to older eyes at a busy counter.</span>
          </div>

          {/* corner radius */}
          <div className="field">
            <label id="ap-radius-label">Corners</label>
            <div className="seg" role="group" aria-labelledby="ap-radius-label">
              {[['sharp', 'Sharp'], ['soft', 'Soft'], ['round', 'Round']].map(([value, label]) => (
                <button key={value} type="button" className={`seg-item${appearance.radius === value ? ' active' : ''}`}
                  aria-pressed={appearance.radius === value}
                  onClick={() => { setAppearance({ radius: value }); play('tab'); }}>{label}</button>
              ))}
            </div>
            <span style={{ display: 'block', fontSize: 10, color: 'var(--muted-2)', marginTop: 6 }}>Sharp feels like a ledger, round feels like a toy. Your pick.</span>
          </div>
        </div>

        {/* comfort switches */}
        <div className="form-grid" style={{ alignItems: 'start', marginTop: 4 }}>
          <div className="field">
            <label id="ap-glow-label">Ambient glow &amp; aurora</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button type="button" role="switch" aria-checked={appearance.glow} aria-labelledby="ap-glow-label"
                className={`toggle${appearance.glow ? ' on' : ''}`}
                onClick={() => { setAppearance({ glow: !appearance.glow }); play('tab'); }}>
                <span className="knob" />
              </button>
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>{appearance.glow ? 'Glowing' : 'Off — saves battery, fewer distractions'}</span>
            </div>
          </div>

          <div className="field">
            <label id="ap-contrast-label">High contrast</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button type="button" role="switch" aria-checked={appearance.contrast === 'high'} aria-labelledby="ap-contrast-label"
                className={`toggle${appearance.contrast === 'high' ? ' on' : ''}`}
                onClick={() => { setAppearance({ contrast: appearance.contrast === 'high' ? 'normal' : 'high' }); play('tab'); }}>
                <span className="knob" />
              </button>
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>{appearance.contrast === 'high' ? 'Bolder text & borders' : 'Standard contrast'}</span>
            </div>
          </div>

          <div className="field">
            <label id="ap-blur-label">Popup backdrop blur</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button type="button" role="switch" aria-checked={appearance.blur !== false} aria-labelledby="ap-blur-label"
                className={`toggle${appearance.blur !== false ? ' on' : ''}`}
                onClick={() => { setAppearance({ blur: appearance.blur === false }); play('pop'); }}>
                <span className="knob" />
              </button>
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>{appearance.blur !== false ? 'Menus & dialogs blur the background' : 'Background stays still — dim only'}</span>
            </div>
          </div>

          <div className="field">
            <label id="ap-celebrate-label">Celebrate the sale</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button type="button" role="switch" aria-checked={appearance.celebrate !== false} aria-labelledby="ap-celebrate-label"
                className={`toggle${appearance.celebrate !== false ? ' on' : ''}`}
                onClick={() => { setAppearance({ celebrate: appearance.celebrate === false }); play('pop'); }}>
                <span className="knob" />
              </button>
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>{appearance.celebrate !== false ? 'Confetti burst when a bill is complete' : 'Quiet completion — just the ka-ching'}</span>
            </div>
          </div>

          <div className="field">
            <label id="ap-autoprint-label">Print after every sale</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button type="button" role="switch" aria-checked={!!appearance.autoprint} aria-labelledby="ap-autoprint-label"
                className={`toggle${appearance.autoprint ? ' on' : ''}`}
                onClick={() => { setAppearance({ autoprint: !appearance.autoprint }); play('pop'); }}>
                <span className="knob" />
              </button>
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>{appearance.autoprint ? 'Sale done → bill opens, ready to print' : 'Sale done → success screen with one-tap print'}</span>
            </div>
          </div>
        </div>

        {/* sounds */}
        <div className="field" style={{ marginBottom: 6 }}>
          <label id="ap-sound-label">Interface sounds</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <button type="button" role="switch" aria-checked={appearance.sounds} aria-labelledby="ap-sound-label"
              className={`toggle${appearance.sounds ? ' on' : ''}`}
              onClick={() => { setAppearance({ sounds: !appearance.sounds }); if (!appearance.sounds) setTimeout(() => play('success'), 60); }}>
              <span className="knob" />
            </button>
            {appearance.sounds ? <Volume2 size={16} color="var(--lime)" /> : <VolumeX size={16} color="var(--muted)" />}
            <input type="range" min="0" max="100" step="5" value={Math.round(appearance.volume * 100)}
              aria-label="Sound volume"
              disabled={!appearance.sounds}
              onChange={(e) => setAppearance({ volume: Number(e.target.value) / 100 })}
              style={{ width: 180, accentColor: 'var(--lime)', cursor: 'pointer' }} />
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--muted)', minWidth: 34 }}>{Math.round(appearance.volume * 100)}%</span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={!appearance.sounds} onClick={() => play('success')}><Sparkles size={13} /> Test chime</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { resetAppearance(); play('undo'); }}><RotateCw size={13} /> Reset all</button>
          </div>
        </div>
      </div>


      {/* ============ business profile ============ */}
      <form id="business-form" onSubmit={saveBusiness} className="card card-pad section-gap" style={{ marginTop: 0 }}>
        <div className="card-title"><span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Building2 size={17} color="var(--lime)" /> Business profile</span><small>prints on every bill</small></div>
        <div className="form-grid">
          <div className="field span-2"><label htmlFor="b-name">Business name</label>
            <input id="b-name" className="input" disabled={!isAdmin} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Sharma Stores" /></div>
          <div className="field"><label htmlFor="b-owner">Owner / proprietor</label>
            <input id="b-owner" className="input" disabled={!isAdmin} value={form.owner_name} onChange={(e) => set('owner_name', e.target.value)} /></div>
          <div className="field"><label htmlFor="b-phone">Phone</label>
            <input id="b-phone" className="input" disabled={!isAdmin} value={form.phone} onChange={(e) => set('phone', e.target.value)} /></div>
          <div className="field"><label htmlFor="b-email">Email</label>
            <input id="b-email" type="email" className="input" disabled={!isAdmin} value={form.email} onChange={(e) => set('email', e.target.value)} /></div>
          <div className="field"><label htmlFor="b-gstin">GSTIN</label>
            <input id="b-gstin" className="input mono" disabled={!isAdmin} value={form.gstin} onChange={(e) => set('gstin', e.target.value.toUpperCase())} placeholder="09ABCDE1234F1Z5" /></div>
          <div className="field span-2"><label htmlFor="b-addr">Address</label>
            <input id="b-addr" className="input" disabled={!isAdmin} value={form.address} onChange={(e) => set('address', e.target.value)} /></div>
          <div className="field"><label htmlFor="b-city">City</label>
            <input id="b-city" className="input" disabled={!isAdmin} value={form.city} onChange={(e) => set('city', e.target.value)} /></div>
          <div className="field" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div><label htmlFor="b-state">State</label>
              <input id="b-state" className="input" disabled={!isAdmin} value={form.state} onChange={(e) => set('state', e.target.value)} /></div>
            <div><label htmlFor="b-pin">Pincode</label>
              <input id="b-pin" className="input mono" disabled={!isAdmin} value={form.pincode} onChange={(e) => set('pincode', e.target.value)} /></div>
          </div>
        </div>
      </form>

      {/* ============ billing & GST ============ */}
      <div className="card card-pad section-gap">
        <div className="card-title"><span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><ReceiptText size={17} color="var(--teal)" /> Billing &amp; documents</span><small>numbering &amp; printouts</small></div>
        <div className="form-grid">
          <div className="field"><label htmlFor="s-invprefix">Invoice prefix</label>
            <input id="s-invprefix" className="input mono" disabled={!isAdmin} maxLength={8} value={form.invoice_prefix} onChange={(e) => set('invoice_prefix', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} /></div>
          <div className="field"><label htmlFor="s-purprefix">Purchase prefix</label>
            <input id="s-purprefix" className="input mono" disabled={!isAdmin} maxLength={8} value={form.purchase_prefix} onChange={(e) => set('purchase_prefix', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} /></div>
          <div className="field"><label htmlFor="s-upi">UPI ID — scan &amp; pay at the counter</label>
            <input id="s-upi" className="input mono" disabled={!isAdmin} value={form.upi_id} onChange={(e) => set('upi_id', e.target.value)} placeholder="yourshop@ybl" />
            <span style={{ display: 'block', fontSize: 10.5, color: 'var(--muted-2)', marginTop: 5 }}>Powers the live QR on the billing screen — the customer scans it and pays the exact bill amount. The bill is generated only after you confirm payment.</span></div>
          <div className="field"><label htmlFor="s-currency">Currency</label>
            <select id="s-currency" className="input" disabled={!isAdmin} value={form.currency} onChange={(e) => set('currency', e.target.value)}>
              {Object.entries(CURRENCIES).map(([code, c]) => <option key={code} value={code}>{c.label}</option>)}
            </select></div>
          <div className="field span-2"><label htmlFor="s-footer">Bill footer note</label>
            <input id="s-footer" className="input" disabled={!isAdmin} value={form.footer_note} onChange={(e) => set('footer_note', e.target.value)} placeholder="Thank you for shopping with us!" /></div>
          <div className="field span-2"><label htmlFor="s-terms">Terms &amp; conditions (prints small)</label>
            <textarea id="s-terms" className="input" rows={2} disabled={!isAdmin} value={form.terms} onChange={(e) => set('terms', e.target.value)} /></div>

          {/* BV — Business Value master switch */}
          <div className="span-2" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 'var(--radius-sm)', border: `1px solid ${form.bv_enabled ? 'rgba(167,139,250,.4)' : 'var(--line)'}`, background: form.bv_enabled ? 'rgba(167,139,250,.08)' : 'var(--panel)' }}>
            <button type="button" role="switch" aria-checked={!!form.bv_enabled} aria-labelledby="s-bv-label" disabled={!isAdmin}
              className={`toggle${form.bv_enabled ? ' on' : ''}`} style={form.bv_enabled ? { background: 'rgba(167,139,250,.3)', borderColor: 'rgba(167,139,250,.6)' } : undefined}
              onClick={() => set('bv_enabled', !form.bv_enabled)}>
              <span className="knob" style={form.bv_enabled ? { transform: 'translateX(20px)', background: 'var(--violet)' } : undefined} />
            </button>
            <div style={{ minWidth: 0 }}>
              <label id="s-bv-label" style={{ cursor: 'pointer' }}><b>BV — Business Value</b> <span style={{ color: 'var(--muted-2)', fontWeight: 400 }}>· for direct-selling &amp; MLM shops</span></label>
              <div style={{ fontSize: 10.5, color: 'var(--muted)', marginTop: 2, lineHeight: 1.55 }}>Products carry an optional BV. Every sale with BV items prints <b>two bills</b> — the ₹ tax invoice and a BV statement. BV accrues to the customer’s ledger. <b>Items earned free or discounted via store offers always show BV 0.</b> Enabling adds the BV field to products.</div>
            </div>
          </div>
        </div>
      </div>

      {/* ============ billing & print formats ============ */}
      <div className="card card-pad section-gap">
        <div className="card-title"><span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Printer size={17} color="var(--lime)" /> Billing &amp; print formats</span><small>A4 · thermal 58/80 mm · POS slip</small></div>
        <p style={{ color: 'var(--muted)', fontSize: 12, marginTop: 0, lineHeight: 1.6 }}>
          Pick what prints when you tap Print on a bill. <b>Thermal</b> widths are for direct thermal receipt printers, <b>POS slip</b> is a roomier counter receipt, and <b>A4</b> is the full GST tax invoice. You can switch format per print too — this is just the default.
        </p>

        {/* default document */}
        <div className="field" style={{ marginBottom: 14 }}>
          <label>Default document</label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
            {[
              ['a4', 'A4 · GST Invoice', 'Full tax invoice — services, wholesale, B2B'],
              ['thermal80', 'Thermal · 80 mm', 'Everyday retail counter receipt'],
              ['thermal58', 'Thermal · 58 mm', 'Compact — mobile & canteen printers'],
              ['pos', 'POS · Counter slip', 'Roomier receipt with GST summary block'],
            ].map(([value, title, desc]) => (
              <button key={value} type="button" disabled={!isAdmin} onClick={() => set('bill_format', value)} aria-pressed={form.bill_format === value || (!form.bill_format && value === 'a4')}
                className={`pick-tile${(form.bill_format || 'a4') === value ? ' active' : ''}`}>
                <b>{title}</b><span>{desc}</span>
              </button>
            ))}
          </div>
        </div>

        {/* A4 design */}
        {(form.bill_format || 'a4') === 'a4' && (
          <div className="field" style={{ marginBottom: 14 }}>
            <label>Invoice design <small style={{ color: 'var(--muted-2)', fontWeight: 400 }}>· aesthetic, minimal, premium</small></label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
              {[
                ['modern', 'Modern Classic', 'Clean sans · lime accent · the shopdesk signature'],
                ['ivory', 'Ivory Minimal', 'Serif letterspaced elegance — boutique & premium retail'],
                ['ledger', 'Ledger Carbon', 'Mono carbon-copy grid — khatabook energy, boardroom finish'],
              ].map(([value, title, desc]) => (
                <button key={value} type="button" disabled={!isAdmin} onClick={() => set('invoice_template', value)} aria-pressed={(form.invoice_template || 'modern') === value}
                  className={`pick-tile${(form.invoice_template || 'modern') === value ? ' active' : ''}`}>
                  <b>{title}</b><span>{desc}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* content toggles */}
        <div className="form-grid" style={{ alignItems: 'start' }}>
          {[
            ['bill_logo', 'Shop logo on bills', 'Prints your shopdesk mark in the header'],
            ['bill_qr', 'UPI payment QR', 'Customers scan-to-pay straight from the paper bill (needs UPI ID)'],
            ['bill_words', 'Amount in words', '₹ 1,180 → “One Thousand One Hundred Eighty Rupees only”'],
          ].map(([key, label, hint]) => (
            <div className="field" key={key}>
              <label id={`ap-${key}`}>{label}</label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button type="button" role="switch" aria-checked={form[key] !== 0 && form[key] !== false} aria-labelledby={`ap-${key}`} disabled={!isAdmin}
                  className={`toggle${form[key] !== 0 && form[key] !== false ? ' on' : ''}`}
                  onClick={() => set(key, !(form[key] !== 0 && form[key] !== false))}>
                  <span className="knob" />
                </button>
                <span style={{ fontSize: 10.5, color: 'var(--muted)', lineHeight: 1.5 }}>{hint}</span>
              </div>
            </div>
          ))}
        </div>
        <span style={{ display: 'block', fontSize: 10, color: 'var(--muted-2)', marginTop: 10 }}>Applies to new prints immediately — “Save changes” above (top-right of this page) stores the formats. Existing bills reprint with whatever you pick per-visit.</span>
      </div>

      <div className="grid-dashboard-2">
        {/* ============ account ============ */}
        <div className="card card-pad" style={{ alignSelf: 'start' }}>
          <div className="card-title"><span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><ShieldCheck size={17} color="var(--violet)" /> Your account</span><small>{user?.email}</small></div>
          {business && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '-4px 0 12px', flexWrap: 'wrap' }}>
              <span className="badge" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 999, fontSize: 10.5, fontWeight: 700, letterSpacing: '.04em', color: '#0b120a', background: 'linear-gradient(135deg, var(--lime), var(--teal))' }}><BadgeCheck size={12} /> {business.plan === 'trial' ? 'Early access · free' : business.plan === 'pro' ? 'Pro' : 'Free plan'}</span>
              {business.plan === 'trial' && business.trial_ends_at && (
                <span style={{ fontSize: 10.5, color: 'var(--muted)' }}>Trial ends {new Date(business.trial_ends_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} — all features included</span>
              )}
            </div>
          )}
          <form onSubmit={saveName} style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
            <div className="field" style={{ flex: 1 }}><label htmlFor="a-name">Display name</label>
              <input id="a-name" className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></div>
            <button type="submit" className="btn btn-ghost" style={{ alignSelf: 'flex-end' }} disabled={savingName || displayName.trim().length < 2}>{savingName ? <span className="spinner light" /> : <UserRound size={15} />}</button>
          </form>
          <form onSubmit={changePassword} style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
            <div className="card-title" style={{ fontSize: 12, marginBottom: 10 }}><span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><KeyRound size={14} /> Change password</span></div>
            <div className="field" style={{ marginBottom: 10 }}><label htmlFor="a-cur">Current password</label>
              <input id="a-cur" type="password" className="input" required value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" /></div>
            <div className="field" style={{ marginBottom: 12 }}><label htmlFor="a-next">New password (min 8)</label>
              <input id="a-next" type="password" className="input" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></div>
            <button type="submit" className="btn btn-ghost" disabled={changing}>{changing ? <span className="spinner light" /> : 'Update password'}</button>
          </form>
        </div>

        {/* ============ backup / danger ============ */}
        <div className="card card-pad" style={{ alignSelf: 'start', borderColor: 'rgba(251,111,146,.22)' }}>
          <div className="card-title"><span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Store size={17} color="var(--amber)" /> Backup &amp; restore</span><small>owner only</small></div>
          <p style={{ color: 'var(--muted)', fontSize: 12, lineHeight: 1.6, marginTop: 0 }}>
            One click exports <b>everything</b> — products, bills, customers, stock movements — as a single JSON file. Keep it in Drive or a pen-drive; restore it on any machine.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16 }}>
            <button className="btn btn-primary" disabled={!isAdmin} onClick={() => { recordBackup(); window.location.href = '/api/backup'; }}><Download size={15} /> Download backup</button>
            <button className="btn btn-ghost" disabled={!isAdmin} onClick={() => fileRef.current?.click()}><Upload size={15} /> Restore from file</button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={pickRestoreFile} />
          </div>
          <p style={{ margin: '0 0 12px', fontSize: 10.5, fontFamily: 'var(--font-mono)', color: lastBackupAt ? (Date.now() - lastBackupAt > 7 * 86400000 ? 'var(--amber)' : 'var(--teal)') : 'var(--muted-2)' }}>
            {lastBackupAt
              ? `Last backup: ${new Date(lastBackupAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} · ${Math.max(0, Math.floor((Date.now() - lastBackupAt) / 86400000))} day(s) ago`
              : 'No backup recorded yet on this device — tap Download backup.'}
          </p>
          <div className="divider" />
          <div className="card-title" style={{ fontSize: 12, marginTop: 4 }}><span style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--rose)' }}><TriangleAlert size={14} /> Danger zone</span></div>
          <p style={{ color: 'var(--muted)', fontSize: 11.5, marginTop: 0 }}>Wipe every bill, product, customer, purchase and expense in <b>this workspace</b> — a clean slate for a new season. Your sign-in and business profile are kept.</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-danger btn-sm" disabled={!isAdmin} onClick={() => setConfirmAction('clear')}><Trash2 size={13} /> Clear all data</button>
          </div>
        </div>
      </div>

      {/* ============ AI assistant + audit trail ============ */}
      <div className="grid-dashboard-2" style={{ marginTop: 14 }}>
        {/* AI assistant */}
        <div className="card card-pad" style={{ alignSelf: 'start', borderColor: 'rgba(167,139,250,.3)' }}>
          <div className="card-title"><span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><Sparkles size={17} color="var(--violet)" /> shopdesk AI — talk to your shop</span><small>bring your own key</small></div>
          <p style={{ color: 'var(--muted)', fontSize: 12, lineHeight: 1.65, marginTop: 0 }}>
            Ask <b>“what did I sell today?”</b>, <b>“make a bill for Anita: 2 soap 1 tea”</b>, <b>“what expires this month?”</b> — or dictate by voice.
            shopdesk AI drafts the work and <b>waits for your Approve on every step</b>. Reads run on this machine; your key only ever talks to your provider.
          </p>
          <form onSubmit={saveAi}>
            <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 12px', borderRadius: 'var(--radius-sm)', border: `1px solid ${aiForm.enabled ? 'rgba(167,139,250,.4)' : 'var(--line)'}`, background: aiForm.enabled ? 'rgba(167,139,250,.08)' : 'var(--panel)', cursor: 'pointer', marginBottom: 10 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Enable shopdesk AI</span>
              <button type="button" role="switch" aria-checked={aiForm.enabled} aria-label="Enable AI assistant" className={`toggle${aiForm.enabled ? ' on' : ''}`}
                style={aiForm.enabled ? { background: 'rgba(167,139,250,.3)', borderColor: 'rgba(167,139,250,.6)' } : undefined}
                onClick={() => setAiForm((f) => ({ ...f, enabled: !f.enabled }))}>
                <span className="knob" style={aiForm.enabled ? { transform: 'translateX(20px)', background: 'var(--violet)' } : undefined} />
              </button>
            </label>
            <div className="form-grid">
              <div className="field span-2"><label htmlFor="ai-url">API base URL (OpenAI-compatible)</label>
                <input id="ai-url" className="input mono" value={aiForm.base_url} onChange={(e) => setAiForm((f) => ({ ...f, base_url: e.target.value }))} placeholder="https://api.openai.com/v1" /></div>
              <div className="field"><label htmlFor="ai-model">Model</label>
                <input id="ai-model" className="input mono" value={aiForm.model} onChange={(e) => setAiForm((f) => ({ ...f, model: e.target.value }))} placeholder="gpt-4o-mini" /></div>
              <div className="field"><label htmlFor="ai-key">API key {aiForm.has_key && <span style={{ color: 'var(--teal)' }}>· saved</span>}</label>
                <input id="ai-key" type="password" className="input mono" autoComplete="new-password" value={aiForm.api_key} onChange={(e) => setAiForm((f) => ({ ...f, api_key: e.target.value }))} placeholder={aiForm.has_key ? '•••••••• saved — type to replace' : 'sk-… or leave blank for local models'} /></div>
            </div>
            <p style={{ fontSize: 10.5, color: 'var(--muted-2)', margin: '8px 2px 10px', lineHeight: 1.6 }}>
              Works with OpenAI, OpenRouter, Groq, or a local Ollama (<b>http://localhost:11434/v1</b>, key can be anything). Key is stored only in your local database — never sent anywhere except your provider. Alt+A opens the assistant anywhere in the app.
            </p>
            <button type="submit" className="btn btn-primary" disabled={aiSaving}>{aiSaving ? <span className="spinner" /> : 'Save AI settings'}</button>
          </form>
        </div>

        {/* Audit trail */}
        <div className="card card-pad" style={{ alignSelf: 'start' }}>
          <div className="card-title"><span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><ScrollText size={17} color="var(--amber)" /> Audit trail</span><small>who changed what · append-only</small></div>
          <div style={{ maxHeight: 330, overflowY: 'auto' }} className="scroll-thin">
            {audit === null ? <p style={{ color: 'var(--muted)', fontSize: 12 }}>Loading…</p>
              : audit.length === 0 ? <p style={{ color: 'var(--muted)', fontSize: 12 }}>Nothing logged yet — price edits, deletions and settings changes will appear here.</p>
              : audit.map((a) => (
                <div key={a.id} className="low-stock-row" style={{ borderColor: 'transparent' }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 11.5, fontWeight: 650 }}><span className="mono" style={{ color: 'var(--amber)', marginRight: 6 }}>{a.action}</span>{a.entity}</div>
                    <div className="low-stock-meta">{a.detail}</div>
                  </div>
                  <div style={{ textAlign: 'right', flex: 'none' }}>
                    <div className="mono" style={{ fontSize: 10, color: 'var(--muted)' }}>{new Date(String(a.created_at).replace(' ', 'T')).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</div>
                    <div style={{ fontSize: 9.5, color: 'var(--muted-2)' }}>{a.user_name}</div>
                  </div>
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* ============ restore confirm ============ */}
      <Modal open={!!restoreFile} onClose={() => setRestoreFile(null)} title="Restore this backup?"
        sub={restoreFile && `${restoreFile.name} · ${restoreFile.size} KB`}
        footer={<>
          <button className="btn btn-ghost" onClick={() => setRestoreFile(null)}>Cancel</button>
          <button className="btn btn-primary" onClick={doRestore} disabled={restoring}>{restoring ? <span className="spinner" /> : 'Overwrite & restore'}</button>
        </>}>
        <p style={{ color: 'var(--muted)', fontSize: 12.5 }}><b style={{ color: 'var(--rose)' }}>Everything current will be replaced</b> — bills, products, customers. Your sign-in sessions are cleared too. This cannot be undone.</p>
      </Modal>

      {/* ============ danger-zone confirm ============ */}
      <Modal open={!!confirmAction} onClose={() => setConfirmAction(null)}
        title="Clear all workspace data?"
        footer={<>
          <button className="btn btn-ghost" onClick={() => setConfirmAction(null)}>Keep my data</button>
          <button className="btn btn-danger" onClick={() => doAction(confirmAction, ['Workspace cleared', 'Every bill, product and customer was deleted.'])} disabled={resetting}>
            {resetting ? <span className="spinner light" /> : <><Trash2 size={14} /> Delete everything</>}
          </button>
        </>}>
        <p style={{ color: 'var(--muted)', fontSize: 12.5 }}>Every bill, product, customer, supplier, purchase, expense and stock movement in this workspace will be permanently deleted. Your business profile and logins stay.</p>
      </Modal>
    </div>
  );
}
