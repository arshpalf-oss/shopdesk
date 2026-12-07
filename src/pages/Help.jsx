// shopdesk — help & tutorials. Searchable, deep-linkable (?topic=id), fed by helpContent.js.
import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import {
  GraduationCap, Search, ChevronDown, Sparkles, Clock, ArrowLeft, BookOpen,
} from 'lucide-react';
import { HELP_SECTIONS } from '../helpContent.js';
import { useApp } from '../store.jsx';
import { useToast } from '../components/ui.jsx';

export default function Help() {
  const { play } = useApp();
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(() => searchParams.get('topic') || null);

  useEffect(() => {
    const t = searchParams.get('topic');
    if (t) setOpen(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return HELP_SECTIONS;
    return HELP_SECTIONS.filter((s) =>
      [s.title, s.intro, ...(s.steps || []), s.tip || ''].join(' ').toLowerCase().includes(q));
  }, [query]);

  const toggle = (id) => {
    play('tab');
    const next = open === id ? null : id;
    setOpen(next);
    setSearchParams(next ? { topic: next } : {}, { replace: true });
  };

  const askAi = (section) => {
    play('open');
    try { window.dispatchEvent(new CustomEvent('shopdesk:ai', { detail: { prompt: `Explain "${section.title}" step by step as it would happen in my shop.` } })); } catch { /* assistant not mounted */ }
    toast.success('shopdesk AI is listening', 'Watch the sparkles button — bottom-right.');
  };

  return (
    <div style={{ maxWidth: 880, margin: '0 auto' }}>
      <div className="page-head">
        <div>
          <h1 className="page-title">Help <em>&amp; tutorials</em></h1>
          <div className="page-sub">Every feature, explained in plain words — or ask shopdesk AI to walk you through YOUR case.</div>
        </div>
        <button className="btn btn-ghost" onClick={() => navigate(-1)}><ArrowLeft size={15} /> Back</button>
      </div>

      <div className="card card-pad" style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 14 }}>
        <Search size={17} color="var(--muted)" style={{ flex: 'none' }} />
        <input
          className="input"
          style={{ border: 'none', background: 'transparent', padding: '10px 2px', fontSize: 14, boxShadow: 'none' }}
          placeholder="Search help — try “udhaar”, “BV”, “expiry”, “GST report”…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
          aria-label="Search tutorials"
        />
        {query && <button className="icon-btn" onClick={() => setQuery('')} aria-label="Clear search">×</button>}
      </div>

      {filtered.length === 0 && (
        <div className="card card-pad" style={{ textAlign: 'center', padding: 34 }}>
          <BookOpen size={28} color="var(--muted)" style={{ margin: '0 auto 10px' }} />
          <p style={{ color: 'var(--muted)', fontSize: 13 }}>Nothing matches “{query}”. Try fewer words — or ask shopdesk AI below.</p>
          <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={() => askAi({ title: query })}><Sparkles size={15} /> Ask shopdesk AI instead</button>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {filtered.map((section) => {
          const isOpen = open === section.id;
          return (
            <div key={section.id} className="card" style={{ overflow: 'hidden' }}>
              <button
                onClick={() => toggle(section.id)}
                aria-expanded={isOpen}
                style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text)', textAlign: 'left' }}>
                <GraduationCap size={18} color={isOpen ? 'var(--lime)' : 'var(--muted)'} style={{ flex: 'none' }} />
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span style={{ display: 'block', fontWeight: 650, fontSize: 13.5 }}>{section.title}</span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3, fontSize: 10.5, color: 'var(--muted-2)' }}><Clock size={10} /> {section.minutes} min read</span>
                </span>
                <ChevronDown size={17} style={{ flex: 'none', transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform .25s', color: 'var(--muted)' }} />
              </button>
              {isOpen && (
                <div style={{ padding: '2px 18px 16px 46px', borderTop: '1px solid var(--line)' }}>
                  <p style={{ color: 'var(--muted)', fontSize: 12.5, margin: '12px 0 10px' }}>{section.intro}</p>
                  <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 7 }}>
                    {section.steps.map((step, i) => <li key={i} style={{ fontSize: 12.5, lineHeight: 1.65, color: 'var(--text)' }}>{step}</li>)}
                  </ol>
                  {section.tip && (
                    <div style={{ marginTop: 12, fontSize: 11.5, lineHeight: 1.6, color: 'var(--amber)', background: 'rgba(255,194,75,.07)', border: '1px dashed rgba(255,194,75,.4)', borderRadius: 10, padding: '9px 12px' }}>
                      <b>Pro tip — </b>{section.tip}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => askAi(section)}><Sparkles size={13} /> Explain my case with AI</button>
                    {section.page && <button className="btn btn-ghost btn-sm" onClick={() => navigate(section.page)}>Go to the screen →</button>}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
