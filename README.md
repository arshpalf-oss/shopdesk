# shopdesk

**Every business. One desk. Now on the desktop.**

shopdesk is a billing + inventory suite for **every kind of business** — kirana stores, pharmacies, electronics shops, bakeries, boutiques, cafes, hardware and wholesale. Full GST tax invoicing, barcode-fast POS, live stock control, udhaar (credit) khata, expense bookkeeping and accountant-ready reports. It runs **entirely on your computer**: no internet connection, no cloud account, no subscription. Double-click the shopdesk icon and your shop opens.

This is the **v4.0 desktop edition**: an Electron desktop app with a local SQLite database stored in the app's data folder on your machine. No MongoDB, no Vercel, no internet is required — the only network calls the app ever makes would be optional Google Fonts loads (it works fully offline without them). No demo accounts, no pre-baked data — create your workspace and it starts empty, exactly how a fresh shop should.

---

## Install & run (the double-click experience)

**Option A — Windows installer (recommended)**

1. Get `shopdesk Setup <version>.exe` (or `shopdesk-portable.exe`) from the `release/` folder produced by `npm run dist`.
2. Double-click it. The installer creates a desktop shortcut and a Start Menu entry.
3. Launch **shopdesk**. Create your workspace (business name, your name, email, password) — the counter is yours.

Your data lives in one file: `shopdesk.db` inside the app's user-data folder (`%APPDATA%/shopdesk` on Windows). **Back it up with Settings → Backup & restore (or the equivalent JSON export) — it is the single source of truth.** You can also just copy `shopdesk.db`.

**Option B — run from source (any OS with Node 20+)**

```bash
npm install
npm run build   # build the UI once
npm start       # serves the app on http://127.0.0.1:8787
```

**Build the Windows .exe yourself** (needs internet access on the build machine, one time):

```bash
npm install          # downloads Electron
npm run dist         # → release/shopdesk Setup 4.0.0-local.exe  +  release/shopdesk-portable.exe
```

`electron-builder` fetches the Electron/Windows toolchain from GitHub on first build; everything after cached is offline.

---

## Local development

Frontend HMR: `npm run dev:client` (Vite on :5173, proxies `/api` → :8787) + `npm run dev` (API on :8787).
`npm start` serves the production build and the API from one port (:8787). `npm run electron:dev` opens the desktop shell against the local build.

---

## What's inside

### Sell
- **Billing counter (POS)** — scan/search, category chips, cart with qty controls and per-line discounts, auto CGST/SGST or interstate IGST, bill-level discount, **cash-tender change calculator**, UPI/card/bank/udhaar modes, inline customer quick-add. F2 focuses search, Ctrl+Enter completes the sale.
- **Close the counter** — one tap in the topbar (or ⌘K → “Close the counter”) for the day’s summary: sales, bill count, cash/UPI/card/udhaar split, expenses, top movers — copy it, WhatsApp it to yourself, or print it for the ledger.
- **Bills & Invoices** — filters, pagination, payment recording, CSV export, printable **GST tax invoice** (amount in words, live UPI QR).
- **Keyboard-first** — `Alt+1–9/0` jumps pages, `?` shows the full shortcut sheet, `Ctrl/⌘K` palette does everything, cart survives refresh mid-bill.

### Stock
- **Products** — SKU/barcode (one-click generator), categories with colors, GST slabs, cost & margin, reorder levels, favorites, low/out alerts, **one-click +25 restock**, stock adjustment with reasons, full **movement ledger**, delete protection for billed products.
- **Purchases** — multi-line stock-in, supplier selection, cost price updates, stock lands automatically; delete reverses it.

### People
- **Customers (khata)** — GSTIN-aware, lifetime value, outstanding udhaar, visit history, slide-in drawer, "Bill now" deep-link.
- **Suppliers** — vendor book with purchase counts and all-time value.

### Money
- **Expenses** — month ledger with categories and breakdown.
- **Reports & GST** — Today/7D/30D/90D/FY 26–27/custom ranges, revenue/bills/avg-bill/items/tax KPIs with previous-period delta, daily revenue curve, payment-mix donut, top products, revenue by category, **CGST/SGST-wise GST summary**, CSV export.

### Platform (the desktop part)
- **Your data, your machine** — everything is stored in one SQLite file on this computer. Stock decrements are guarded at the SQL level inside real transactions; a failed sale rolls back automatically. Bill numbering uses an atomic per-workspace counter. Sessions live in the database (30-day expiry).
- **Signup & auth** — business + owner created in one step; every workspace starts empty. Scrypt password hashing, httpOnly session cookies, owner/staff roles, rate-limited login.
- **Backup & restore** — one-click JSON export of the whole workspace; restore replaces only your workspace. Accepts v3 (Mongo-era) and v4 (desktop) exports — ids are remapped safely. The file contains password hashes — treat it like a secret.
- **Workspace lifecycle** — admin-only **Clear all data**: wipe bills, products, customers and stock in this workspace for a fresh start. Keeps logins and the business profile.
- **Plans** — every workspace starts on `trial` (14 days, all features, no card). Plan badge lives in Settings → Your account. (No billing is wired — this is a local single-machine app.)
- **The vibe, your way** — aurora gradient field, film grain, floating receipt on the hero, word-rotating business types, animated KPIs, spring modals/toasts, confetti on every sale, ⌘K/Ctrl+K palette — plus synthesized UI sounds (chime on sale, coin on payment, gentle error buzz). **Everything is adjustable in Settings → Appearance & feel**: System/Dark/Light theme, five accent packs, roomy/comfortable/compact density, full/reduced motion, text size, corner style (sharp/soft/round), ambient glow on/off, high contrast, sound on/off with volume. Saved on your device, never forced.
- **Backup babysitter** — a gentle amber nudge appears in the topbar if it’s been 7+ days since your last JSON backup; Settings shows exactly when you last backed up.
- **WhatsApp udhaar reminders** — in any customer’s drawer, one tap opens WhatsApp with a polite, prefilled reminder of their outstanding amount.

---

## Tech

| Layer     | Choice |
|-----------|--------|
| Frontend  | React 19, React Router 7, framer-motion, lucide-react, hand-rolled SVG charts & CSS design system |
| Backend   | Express 5 (ESM), zod validation — runs in-process inside the Electron main process (desktop) or standalone via `node server/index.js` (dev) |
| Storage   | SQLite via sql.js (pure JS/WASM — no native module, no database server). One file: `shopdesk.db` in the app user-data folder. Writes are exported atomically (tmp file + rename) after every statement/transaction |
| Shell     | Electron — its own window, no browser needed. The SPA is served from the bundled `dist/` by the in-process Express API |
| Packaging | electron-builder → Windows NSIS installer (`shopdesk Setup ….exe`) and portable (`shopdesk-portable.exe`) |
| Tests     | `node --test` — billing math unit tests · API route-table/auth tests · **full integration suite** that signs up a workspace and exercises the whole counter flow against the real database |

### Scripts

```bash
npm run dev           # API server (+ serves dist/ if built), .env auto-loaded
npm run dev:client    # Vite HMR on :5173, proxies /api → :8787
npm run electron:dev  # open the desktop shell locally
npm run build         # production SPA build → dist/
npm start             # serve API + SPA on :8787
npm test              # unit + API surface + integration tests (no DB needed, uses in-memory SQLite)
npm run test:smoke    # render every route against a running server
npm run dist          # build SPA + package Windows .exe (needs internet for Electron download)
npm run dist:dir      # package without installer (fast sanity check)
```

### Environment variables

| Name           | Required | Default                        | Purpose |
|----------------|----------|--------------------------------|---------|
| `SHOPDESK_DB`  | no       | `./data/shopdesk.db` (dev) · `<userData>/shopdesk.db` (desktop) | SQLite file location; `:memory:` for tests |
| `PORT`         | no       | `8787`                         | port for `npm start` / dev |

### API sketch

```
POST /api/auth/signup · POST /api/auth/login · POST /api/auth/logout · GET /api/auth/me
PUT  /api/auth/profile · POST /api/auth/change-password
GET  /api/dashboard · GET /api/health (liveness) · GET /api/ready (DB readiness)
CRUD /api/products (+ /:id/adjust-stock · /:id/movements) · CRUD /api/categories
CRUD /api/customers · GET /api/customers/:id (stats + recent bills) · CRUD /api/suppliers
GET  /api/invoices · POST /api/invoices · POST /api/invoices/:id/payments · DELETE /api/invoices/:id
GET  /api/purchases (+ POST · /:id · DELETE /:id) · CRUD /api/expenses
GET  /api/reports/summary · GET /api/reports/export (CSV)
GET  /api/settings · PUT /api/settings · POST /api/settings/clear-data
GET  /api/backup · POST /api/restore · GET /api/search (⌘K) · GET /api/pay-qr (UPI QR)
```

### Backup format

`GET /api/backup` → `{ app: 'shopdesk', version: 4, exported_at, data: { business, users, categories, … } }`. The file contains password hashes — treat it like a secret. v3 (Mongo-era) exports are accepted on restore and remapped to safe ids.

### Project layout

```
electron/main.cjs   desktop shell (starts the API in-process, opens the window)
server/             app.js (routes) · index.js (dev entry) · db.js (SQLite layer) · auth.js · reset.js · billing.js
src/                React SPA (store, api client, pages, components, design system, WebAudio sound kit)
tests/              billing unit tests · API surface tests · integration tests · jsdom smoke runner
public/             static assets (icons, logo)
```

### Operational notes & honest caveats

- **Where is my data?** One file: `shopdesk.db` in the app's user-data folder. Deleting it deletes your shop's data; copying it backs it up. There is no cloud copy — by design.
- **Concurrency**: stock decrement is guarded by a conditional `UPDATE … WHERE stock >= qty` inside a transaction; a failed sale rolls back automatically. Bill numbering uses an atomic per-workspace counter.
- **Single machine**: this is a single-shop, single-computer app. Staff logins exist (owner/staff roles) but all users share the same local database.
- **Money & dates**: stored as `REAL` (₹ up to 2^53 — fine) and `YYYY-MM-DD HH:MM:SS` strings (lexicographically comparable, matches GST invoicing needs).
- **No billing/payment collection is wired** — the trial badge is informational and stays local.
- Google Fonts load from the CDN when online; offline, the design system falls back to system fonts with no loss of functionality.
- **Not code-signed**: the Windows installer may trigger SmartScreen ("unknown publisher"). Click **More info → Run anyway**. Signing requires a code-signing certificate, which is a purchase, not a code change.

---

## Roadmap

- Team management (invite staff, per-role permissions matrix)
- Zoho Books / Tally export adapter
- WhatsApp bill sharing
- Automatic nightly backup to a second folder / USB drive

shopdesk v4.0 — the whole shop on one desk, entirely on your computer.
