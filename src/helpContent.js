// shopdesk — in-app tutorials. One entry per feature; shown by /help, searchable,
// deep-linkable (?topic=billing), and fed to the AI assistant as its how-to knowledge.
export const HELP_SECTIONS = [
  {
    id: 'billing', page: '/billing', title: 'Billing counter — make a sale', minutes: 2,
    intro: 'The counter is where bills are made. Scan or tap products, the bill writes itself.',
    steps: [
      'Press F2 (or tap the search box) and type a name, SKU or barcode — Enter on an exact match adds it instantly.',
      'Tap quantity +/− on any line. Offer lines appear automatically as “FREE · offer” — no taps needed.',
      'Pick a customer (or Quick-add with the person-plus icon) — needed for udhaar and BV.',
      'Choose the tender: Cash (tendered amount + change), UPI (scan-to-pay QR — the bill will NOT generate until you confirm the customer paid), Card, Bank, or Credit (udhaar).',
      'Ctrl+Enter completes the sale. Stock deducts, khata updates, BV accrues — automatically.',
    ],
    tip: 'The Complete Sale button is disabled until everything it needs is valid — cart non-empty, cash not short, UPI payment confirmed. It never lets you create a half-bill.',
  },
  {
    id: 'scanpay', page: '/billing', title: 'UPI Scan & Pay — bill prints only after payment', minutes: 1,
    intro: 'Let the customer scan your QR and pay the exact amount — and only then is the bill created.',
    steps: [
      'Settings → Business profile → set your UPI ID (e.g. shop@ybl). This powers the QR on the counter.',
      'On the billing screen, pick the UPI tender — a QR for the exact bill amount appears.',
      'The customer scans it in any UPI app (GPay, PhonePe, Paytm, BHIM) and pays.',
      'Tap “Customer scanned & paid · ₹…” — this confirms receipt and unlocks Complete Sale.',
      'If the amount changes after confirmation, the confirmation voids itself — collect again and re-confirm.',
    ],
    tip: 'No UPI ID set? The QR panel shows a setup hint instead of a dead code. Cashier confirmation is the attestation — use it when you see the money arrive.',
  },
  {
    id: 'offers', page: '/offers', title: 'Store offers — automatic “buy 2 get 1 free”', minutes: 3,
    intro: 'Build promotions once; the counter applies them by itself on every bill.',
    steps: [
      'Open Offers → New offer. Pick a trigger: any N products, spend ₹N, or N of one product.',
      'Pick a reward: free item(s) (multiple, with quantities), % off the whole bill or one product, or a flat ₹ off.',
      'Save — LIVE offers fire automatically at the counter. Watch for the chips above the cart.',
      'Dismiss (×) an offer on one bill — restore it with the dashed restore chip.',
      'Free/offer-discounted lines show 0 BV on the BV statement — by design.',
    ],
    tip: '“Buy 2 get 1 free” gives 3 free when the basket clears the trigger 3 times (buy 6). Free units multiply — say it in the offer name to set expectations.',
  },
  {
    id: 'products', page: '/products', title: 'Products — catalogue, stock, batches', minutes: 3,
    intro: 'Everything you sell, with reorder levels, margins and optional batch/expiry tracking.',
    steps: [
      'Add Product → SKU (auto-suggested), name, price, cost, GST rate, opening stock.',
      'Tick “Track batch & expiry” for pharma/FMCG — purchases then ask for batch no / MFG / expiry, and sales deduct FEFO (first-expiry-first-out). Expired stock can never be sold.',
      'Set a reorder level — the dashboard, products list and a red badge nag you.',
      'BV field appears only when BV is enabled in Settings (direct-selling shops).',
      'Use the wrench icon to adjust stock (damaged, expired, correction) — every movement is logged.',
    ],
    tip: 'Expiry watch on Reports shows batches expiring in 30/60/90 days with one-tap write-off for expired ones.',
  },
  {
    id: 'purchases', page: '/purchases', title: 'Purchases — stock in from suppliers', minutes: 2,
    intro: 'Record what you buy; stock and cost update, suppliers get paid notes, batches get captured.',
    steps: [
      'Purchases → New purchase → search and tap products to add lines.',
      'For batch-tracked products, each line asks batch no / MFG / EXP — fill it for expiry tracking to work.',
      'Paid = what you paid now; the rest becomes payable to the supplier (their khata).',
      'Status “received” updates stock immediately; “pending” holds it out of stock.',
      'View the full history any time; deleting a purchase reverses stock.',
    ],
    tip: 'Buy with the vendor’s bill number in Notes — future-you will thank past-you during reconciliation.',
  },
  {
    id: 'customers', page: '/customers', title: 'Customers — khata, udhaar, BV', minutes: 2,
    intro: 'Walk-ins are fine; named customers get credit history, udhaar and BV balance.',
    steps: [
      'Customers → New customer — name and phone are enough.',
      'Bill to a customer on Credit — their balance grows; settle from their page (“Record payment”).',
      'The drawer shows lifetime bills, udhaar due, last visit and (BV shops) BV earned.',
      'Search by name or phone; print or share their history anytime.',
    ],
    tip: 'Credit sale then immediate UPI QR on refund? Use /invoice/:id/print to print the bill twice — once for them, once for your file.',
  },
  {
    id: 'suppliers', page: '/suppliers', title: 'Suppliers — payables', minutes: 1,
    intro: 'Track what you owe each vendor from purchases; settle in place.',
    steps: [
      'Add supplier → name, phone, GSTIN, opening balance if migrating from another system.',
      'Purchases against a supplier grow their outstanding; record payments from the supplier drawer.',
      'Payouts outside purchases can be entered as expenses too — keep one source of truth.',
    ],
    tip: 'GSTIN on the supplier = faster e-invoice/IMS reconciliation later (and nicer purchase records).',
  },
  {
    id: 'expenses', page: '/expenses', title: 'Expenses — shop running costs', minutes: 1,
    intro: 'Rent, salary, transport — anything that eats margin. Net profit on Reports subtracts these.',
    steps: [
      'Expenses → New → amount, category, payment method, note.',
      'Filter by month or search notes.',
      'Delete only with admin rights — deletions are audit-logged.',
    ],
    tip: 'Small daily chai/stationery entries are where profit quietly leaks — log them anyway.',
  },
  {
    id: 'reports', page: '/reports', title: 'Reports — GST & profit', minutes: 3,
    intro: 'Accountant-ready GST summary, revenue trends, payment mix, top products, BV and expiry watch.',
    steps: [
      'Pick a preset (Today/7/30/90/FY) or exact dates, then Export CSV for your CA.',
      'GST summary splits CGST/SGST (or IGST for interstate bills) — use it directly for GSTR-1.',
      'Payment mix shows cash/UPI/card reality; Top products ranks by revenue.',
      'BV earned (BV shops) is the loyalty counter; Expiry watch lists batches expiring soon with write-off.',
    ],
    tip: 'The CSV export is UTF-8 with GST columns — open in Excel, not a text editor.',
  },
  {
    id: 'bv', page: '/settings', title: 'BV — Business Value (direct selling)', minutes: 2,
    intro: 'Two bills per sale — ₹ tax invoice and a BV statement — for MLM-style reward plans.',
    steps: [
      'Settings → Business profile → flip on “BV — Business Value”.',
      'Add optional BV to products (e.g. 10 BV on a ₹200 soap).',
      'Every sale with BV items auto-creates a BV statement — print from the success screen or the bill.',
      'BV accrues to the CUSTOMER (ledger + BV bills count) — you get the GST side, they get the plan side.',
      'Items via offers earn 0 BV — always, everywhere.',
    ],
    tip: 'The BV statement is legal-tender-free and self-describing — no accountant translation needed.',
  },
  {
    id: 'invoices', page: '/invoices', title: 'Bills & Invoices — find, print, delete', minutes: 2,
    intro: 'Every bill, searchable, printable, deletable (admin, audit-logged).',
    steps: [
      'Filter by status (paid/partial/unpaid) or search number/customer.',
      'Open a bill → print GST copy; if the bill carries BV, a “BV bill” button appears too.',
      'Record part-payments (udhaar settlements) right from the bill.',
      'Delete is permanent (admin only) — the audit log records who and when.',
    ],
    tip: 'Print puts the UPI QR for payment on the bill — unpaid customers scan and pay from the paper.',
  },
  {
    id: 'settings', page: '/settings', title: 'Settings — profile, UPI, appearance, AI', minutes: 3,
    intro: 'Business profile (GSTIN, prefixes, UPI, currency, BV), your account, and appearance.',
    steps: [
      'Business profile: name, GSTIN, invoice/purchase prefixes, UPI ID (powers counter QR), footer note, terms.',
      'Appearance: theme (system/dark/light), accent colour, density, radius, glow, text size — live preview.',
      'AI Assistant: toggle it, point it at any OpenAI-compatible API (OpenAI, OpenRouter, or a local Ollama), paste your key. The key never leaves this computer except to your provider.',
      'Audit trail (bottom of page, admin): who changed prices, deleted bills, or toggled BV — last 60 entries.',
      'Danger zone: clear all workspace data or download a full JSON backup — use both with care.',
    ],
    tip: 'Backups are plain JSON — keep one in your email and one on a pen drive. Restores replace everything except your login.',
  },
  {
    id: 'ai', page: '/billing', title: 'shopdesk AI — say it, don’t tap it', minutes: 3,
    intro: 'Talk to your business: ask questions, or describe what you want done — every action waits for your approval.',
    steps: [
      'Alt+A (or the sparkles button, bottom-right) opens the assistant — anywhere in the app.',
      'Ask: “What did I sell today?” · “Low stock?” · “What expires in 30 days?” · “Show Ramesh’s udhaar”.',
      'Command: “Bill for Anita: 2 soap and 1 tea, cash” — the assistant builds the cart line-by-line and shows it for review. Nothing is saved until YOU complete the sale at the counter.',
      'Or: “Record ₹4,000 diesel expense under transport” — one approval card; Approve → saved, Skip → ignored.',
      'Approvals apply step-by-step: approve the search, approve the line, approve the save. Each step is visible — nothing happens silently.',
      'Mic button (Chrome/Edge) dictates instead of typing — “do the bill” style Hinglish works.',
    ],
    tip: 'shopdesk AI uses your own API key (Settings → AI Assistant). No key yet? It still answers from this app’s built-in help — enable it for live data and actions.',
  },
  {
    id: 'shortcuts', page: '/', title: 'Keyboard shortcuts', minutes: 1,
    intro: 'Faster than the mouse. Learn three, save an hour a week.',
    steps: [
      'F2 → focus counter search (from anywhere).',
      'Ctrl+Enter → complete the sale on the billing screen.',
      'Alt+1…0 → jump pages (Dashboard, Billing, Invoices, Products, Purchases, Customers, Suppliers, Expenses, Reports, Settings).',
      'Alt+A → shopdesk AI.  → ? → this cheatsheet. Esc → close dialogs.',
      'Ctrl+K → command palette — everything by name.',
    ],
    tip: '? opens the shortcut overlay — press it right now in another tab and look.',
  },
  {
    id: 'backup', page: '/settings', title: 'Backup & restore', minutes: 1,
    intro: 'Your data is one local SQLite file — own it. Export JSON anytime, restore on any machine.',
    steps: [
      'Settings → Danger zone → Download backup (full JSON: products, bills, customers, offers, BV, batches).',
      'Keep copies: pen drive + email-to-self covers most disasters.',
      'Restore from the same card — replaces ALL workspace data, keeps your login.',
      'Before any bulk delete: backup first. The audit log remembers, backups resurrect.',
    ],
    tip: 'The desktop .exe (coming) stores the file in your Windows user folder — same backup flow.',
  },
  {
    id: 'audit', page: '/settings', title: 'Audit trail — who did what', minutes: 1,
    intro: 'An append-only log of sensitive changes: price edits, deletions, settings flips — for when “something changed” and nobody remembers.',
    steps: [
      'Settings → Audit trail (admin only): last 60 entries with user, action and detail.',
      'Logged: product price/BV edits, product deletes, bill deletes, expense deletes, settings changes, stock write-offs, AI settings.',
      'Cannot be edited or deleted from inside the app — that is the point.',
    ],
    tip: 'India auditor-friendly: pair it with weekly JSON backups and you’re audit-proof for a typical retail CA.',
  },
];

export const HELP_INDEX = HELP_SECTIONS.map((s) => ({ id: s.id, title: s.title, page: s.page, minutes: s.minutes }));
