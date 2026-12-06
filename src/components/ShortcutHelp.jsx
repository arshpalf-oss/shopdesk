// shopdesk — keyboard shortcut cheatsheet (press ? anywhere)
import React from 'react';
import { Keyboard, MousePointerClick, Zap } from 'lucide-react';
import { Modal } from './ui.jsx';

const GLOBAL_KEYS = [
  ['Ctrl / ⌘ K', 'Command palette — search products, bills, people'],
  ['Alt 1', 'Dashboard'],
  ['Alt 2', 'New Sale / Billing counter'],
  ['Alt 3', 'Bills & invoices'],
  ['Alt 4', 'Products & stock'],
  ['Alt 5', 'Purchases'],
  ['Alt 6', 'Customers'],
  ['Alt 7', 'Suppliers'],
  ['Alt 8', 'Expenses'],
  ['Alt 9', 'Reports & GST'],
  ['Alt 0', 'Settings'],
  ['?', 'This cheatsheet'],
  ['Esc', 'Close any open dialog'],
];

const COUNTER_KEYS = [
  ['F2', 'Jump to the product search box'],
  ['Ctrl / ⌘ ↵', 'Complete the current sale'],
  ['Ctrl / ⌘ K → “Close the counter”', 'End-of-day summary & cash count'],
];

export default function ShortcutHelp({ open, onClose }) {
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts" sub="Muscle memory is free inventory — bill faster with fewer taps." wide>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--lime)', marginBottom: 10 }}>
        <Keyboard size={15} />
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: '.22em' }}>EVERYWHERE IN SHOPDESK</span>
      </div>
      <div className="shortcut-grid">
        {GLOBAL_KEYS.map(([key, what]) => (
          <div className="shortcut-row" key={key}>
            <span>{what}</span>
            <kbd className="kbd">{key}</kbd>
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--teal)', margin: '16px 0 10px' }}>
        <Zap size={15} />
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: 9, letterSpacing: '.22em' }}>ON THE BILLING COUNTER</span>
      </div>
      <div className="shortcut-grid" style={{ gridTemplateColumns: '1fr' }}>
        {COUNTER_KEYS.map(([key, what]) => (
          <div className="shortcut-row" key={key}>
            <span>{what}</span>
            <kbd className="kbd">{key}</kbd>
          </div>
        ))}
      </div>

      <div className="divider" />
      <p style={{ margin: 0, fontSize: 11.5, color: 'var(--muted)', display: 'flex', gap: 8, lineHeight: 1.6 }}>
        <MousePointerClick size={15} style={{ flex: 'none', marginTop: 2, color: 'var(--amber)' }} />
        <span><b style={{ color: 'var(--text)' }}>Cart is auto-saved.</b> Refresh the page, switch tabs, even restart the app mid-bill — your cart waits for you in the counter. Press <kbd className="kbd">F2</kbd> and keep scanning.</span>
      </p>
    </Modal>
  );
}
