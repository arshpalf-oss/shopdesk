# shopdesk vs TallyPrime 7.2 / Zoho Inventory — Gap Analysis & Build Plan

_Checked 2026-11-25. TallyPrime **7.2 (12 Oct 2026)** is the reference release; Zoho Inventory as of its Jan–Mar 2026 changelog. Claims are tagged **[OFFICIAL]** (vendor docs/release notes), **[THIRD-PARTY]** (independent coverage), or **[INFERRED]** (engineering judgement, not vendor-confirmed). Where the source is a search result rather than a page I fetched, the URL is listed anyway for the reader to verify._

## 0. One-page summary

- **TallyPrime** = compliance-first. GST/IMS reconciliation, e-Invoice/e-Way Bill (30-day sessions in 7.2), TDS/TCS returns, GSTR-9 export, TallyDrive backups, audit-trail-friendly **Edit Log** builds. New in 2026: personalised invoice/PO print templates, TallyIra (AI that reads PDF/image invoices into draft vouchers), JSON import/export [OFFICIAL].
- **Zoho Inventory** = operations-first. Multi-warehouse, transfers, bins, batch & serial tracking with expiry, composite items/kits, price lists, backorders, shipping carriers, e-commerce/marketplace integrations, REST API + webhooks + Deluge [OFFICIAL].
- **Neither asks shopkeepers to understand accounting.** shopdesk already matches Tally's *billing-critical* core (GST invoices, udhaar, stock, reports, backup) and Zoho's *item core* (categories, units, variants no, composites no).
- **shopdesk's moat is simplicity + offline + AI.** This round adds: batch/expiry tracking, stock adjustments, an append-only audit log, in-app tutorials for every feature, and **shopdesk AI** — a chat-first assistant (like Tally's TallyIra, but action-oriented) that drafts bills/actions and requires per-step approval.

## 1. Part 1 — Feature inventory (ours vs theirs)

| Area | TallyPrime 7.2 | Zoho Inventory | shopdesk (before this round) | After this round |
|---|---|---|---|---|
| Items: groups/variants/units | Groups, UoM, variants via stock items [OFFICIAL] | Items + variants from one page, unit groups (kg→g), barcode [OFFICIAL] | Units, categories | Units, categories (variants/unit-conversion = skip) |
| Composite/BOM kits | Bill of Materials in manufacturing [OFFICIAL] | Composite items (assembly + kit), even Free plan [OFFICIAL] | ✗ | ✗ (listed as differentiator-next) |
| Multi-location (godown/bins) | Multi-godown [OFFICIAL] | Warehouses, bins, transfers, location reorder points, per-location price [OFFICIAL] | ✗ single stock pool | ✗ (next major milestone) |
| Batch & expiry | Batch-wise + expiry in stock vouchers [OFFICIAL] | Batch + serial tracking; per-batch MRP (2026-Q1), FIFO cost lots [OFFICIAL] | ✗ | **✓ batch + mfg/expiry dates, FEFO deduction, near-expiry alerts, write-off** |
| Serial numbers | ✓ [OFFICIAL] | ✓ (paid plans) [OFFICIAL] | ✗ | ✗ |
| Valuation (FIFO/avg/std) | Multiple methods | FIFO, WAC, specific cost lot | Weighted-ish (cost price stored) | FEFO for batches; valuation module = skip |
| Replenishment alerts | ✓ reorder levels | Per-warehouse reorder points + auto PO | ✓ low-stock badges | + near-expiry alerts |
| Sales: quote/SO/returns | Quotations, sales orders, credit/debit notes [OFFICIAL] | Quotes→SO→invoice→packing→shipment→returns [OFFICIAL] | Quotation ✗, returns ✗ | ✗ (credit notes = next) |
| Purchases: PO/receipt/dropship | PO, GRN, dropship via Job Work | PO→receive→bill, dropshipping, backorders [OFFICIAL] | Purchases (received only) | + batches on receipt, PO = skip |
| Manufacturing / job work | ✓ (BOM, job work) | Composite/assembly only [OFFICIAL] | ✗ | ✗ skip |
| Accounting/ledgers/banking | Double-entry, Connected Banking, O/R/P, statements Schedule III [OFFICIAL] | Via Zoho Books (companion) [OFFICIAL] | Udhaar khata (receivables only), expenses | + **audit trail** |
| GST | IMS recon w/ GSTIN fetch, e-Invoice (30-day session), e-Way Bill, GSTR-1/3B/9 export, TDS/TCS [OFFICIAL] | Via Zoho Books; Inventory does tax-inclusive pricing [OFFICIAL] | GST invoice + GSTR-style summary/CSV export | Same + e-Invoice noted as not-possible offline |
| Channels/integrations | Connected Banking (ICICI etc.), JSON export [OFFICIAL] | 30+ carriers, marketplaces, Zoho Books/CRM, REST/webhooks/Deluge [OFFICIAL] | ✗ | ✗ skip |
| Users & roles | ✓ multi-user, Edit Log builds | ✓ roles + warehouse scoping | Admin/staff roles ✓ | + audit log viewer |
| Backup | TallyDrive auto backup (7.0) [OFFICIAL] | Cloud-hosted [OFFICIAL] | In-app backup/restore ✓ | ✓ |
| Offline | Full desktop/LAN [OFFICIAL] | Web/cloud (offline partial) [OFFICIAL] | **Full offline (desktop .exe planned)** | ✓ |
| AI | TallyIra / Docs by Ira — reads invoices → draft vouchers (7.0+, needs TSS) [OFFICIAL] | Zia (companion apps) [THIRD-PARTY] | ✗ | **✓ shopdesk AI (chat, plan-approve actions, voice)** |
| Audit trail | Edit Log (MCA-adjacent compliance builds) [OFFICIAL] | Activity logs (by plan) [OFFICIAL] | ✗ | **✓ append-only audit_log** |

## 2. Part 2 — Architecture (as visible from outside)

**TallyPrime [INFERRED from official behaviour + docs wording]:** desktop-first client; per-company data stored locally (proprietary binary-ish format, company folder); LAN multi-user via Tally instance; XML/HTTP interface & TDL (Tally Definition Language) for customisation; ODBC export; JSON import/export added in 7.0 [OFFICIAL]. Cloud = browser access sold separately (TallyPrime Cloud Access) [OFFICIAL]. Integration surface: TDL + XML/JSON over HTTP + ODBC + DLL [OFFICIAL]. Notable: **works fully offline**; sync = TallyDrive backup, not real-time DB replication [OFFICIAL]; compliance services (e-Invoice/e-Way Bill) require internet + Tally login session (30 days in 7.2) [OFFICIAL]. Failure behaviour: concurrent edits serialized by the engine; corruption mitigated by backup restore [INFERRED].

**Zoho Inventory [INFERRED]:** cloud multi-tenant (Zoho data centres; region-specific DCs, e.g. `in.zoho.com`) [OFFICIAL]; REST + OAuth; rate limits per plan; webhooks; Deluge serverless functions; data export via UI/API; no offline mode [OFFICIAL]. Failure behaviour: API errors surfaced to caller; sync = retry or manual [INFERRED].

**ER sketch — inventory core (both products, simplified) [INFERRED]:**

```mermaid
erDiagram
  ITEM ||--o{ BATCH : "has"
  ITEM ||--o{ STOCK_MOVEMENT : "moves"
  LOCATION ||--o{ STOCK_MOVEMENT : "at"
  BATCH { string batch_no string exp_date int qty }
  INVOICE ||--o{ INVOICE_ITEM : contains
  INVOICE_ITEM ||--o| BATCH : "deducts (FEFO)"
  LEDGER ||--o{ VOUCHER : "double-entry (tally) / books-linked (zoho)"
  ITEM { string name string uom }
  LOCATION { string godown }
  INVOICE { string no date total }
  LEDGER { string name string type }
  VOUCHER { string no date }
```

shopdesk implements exactly the `ITEM → BATCH → INVOICE_ITEM` chain added this round; `LOCATION` deliberately deferred (schema impact everywhere).

## 3. Part 3 — Use cases (fit call per scenario)

| Scenario | TallyPrime | Zoho Inventory | shopdesk after this round |
|---|---|---|---|
| **Pharmacy / vet clinic pharmacy** | Batch+expiry+GST; strong [OFFICIAL]. Learning curve high. | Batch+serial+expiry, alerts; best fit [OFFICIAL] but plan-gated + internet required. | FEFO + expiry alerts + GST + offline. **Fit: good for single counter, free.** |
| **FMCG distributor** | Godowns + batch; route accounting. | Multi-warehouse, transfers, reorder; best fit. | Single location; **fit: weak until multi-godown ships.** |
| **Electronics retailer** | Serial + GST; solid. | Serial + carriers + marketplaces; strong. | Serial numbers missing; **fit: weak.** |
| **Small manufacturer** | BOM, job work — its home turf. | Composite items, assemblies. | Neither reachable today; **fit: poor.** |
| **Multichannel seller** | Needs sync via integrators/TDL. | 30+ carriers, marketplace sync, stock sync [OFFICIAL]. | Offline POS only; **fit: poor** (by design). |
| **Veterinary clinic pharmacy** | As pharmacy. | As pharmacy; wholesale price lists for B2B. | Pharmacy + udhaar + AI natural-language entry; **fit: good.** |

## 4. Part 4 — Synthesis

- **Must-have parity (done/this round):** GST invoicing, stock ledger via movements, reorder alerts, batch+expiry, audit trail, backup, roles.
- **Differentiators to lean on:** fully offline; zero subscription; your data stays a local file; AI assistant with approval-gated actions; voice entry; in-app tutorials; BV for direct-selling; store offers engine.
- **Deliberately skipped (say why):** e-Invoice/e-Way Bill (need internet + IRP credentials — cannot work offline by design); double-entry ledgers (different product category; udhaar covers receivables for retail); marketplaces/carriers (cloud-only value); manufacturing (new persona); multi-godown (big schema change — tracked as next milestone); variants/unit-conversion (demand-unproven).
- **AI stance:** TallyIra = read documents into vouchers (companion plug-in, TSS-licensed). Zoho Zia = insights inside Zoho suite. shopdesk AI = **action-oriented for retail counters**: “make a bill for Ramesh: 2 soap, 1 tea, cash” → drafts the cart line-by-line for approval; “record ₹4,000 diesel expense” → staged expense for approval; “what expires this month” → live answer from the local DB. All writes wait for explicit per-step approval. Works with any OpenAI-compatible API the owner configures (including local Ollama) — or the key stays server-side only.

## 5. Implementation status in `arena/f34d25d9-shopdesk` (as of 2026-12-07)

Shipped and verified (build green, `npm test` 24/24, mock-provider AI end-to-end, 8-step API smoke):

- **Batch & expiry (FEFO):** `batches` table; `track_batches` on products; purchase capture per line; invoice pass sells soonest-expiry first, blocks expired stock (explicit error, nothing written); `GET /api/batches/expiring`; per-product batch list; Expiry watch card in Reports with one-tap write-off (audited); Dashboard KPI; Products price-cell expiry chips.
- **Audit trail:** `audit_log` table; writes logged for product price/BV edits, deletes, bill/expense deletes, stock write-offs, settings changes, AI settings; `GET /api/audit` (admin, seq-desc); Settings → Audit trail card.
- **shopdesk AI:** `ai_settings` table + `/api/ai/settings` GET/PUT (admin; key stored locally, never round-trips); `/api/ai/chat` with 5 read tools executed server-side and 4 write tools (`build_bill`, `record_expense`, `create_customer`, `record_adjustment`) returned as a per-step approval plan — nothing is saved until the owner taps Approve per step; UI = floating assistant (Alt+A, voice via Web Speech en-IN), `build_bill` fills the counter cart via `shopdesk:cart-refresh` and never completes the sale; Settings → AI card; works with any OpenAI-compatible endpoint (OpenAI, OpenRouter, Groq, local Ollama).
- **Tutorials:** Help & Tutorials page (sidebar → Manage) — 16 plain-language guides with deep links (`/help?topic=…`), searchable, each with “Explain my case with AI”; command palette entry + Ctrl+K; `?` cheatsheet already existed.
- **Palette:** “Ask shopdesk AI”, “Help & Tutorials” entries.

Not yet built (future milestones): multi-godown, variants/unit conversion, GSTR-1/3B filing formats, e-Invoice (IRP), Tally/Zoho import, marketplace sync. Kept deliberately out of scope per §4.

Open caveats: the preview has had no browser click-through (no GUI in the sandbox); visual QA on a real machine is still owed. The AI provider path is verified against a mock OpenAI-compatible server, not against a paid live model.

## Sources (access date 2026-11-25)
- TallyPrime Release 7.2 release notes — https://help.tallysolutions.com/release-notes-tallyprime-7-2/ [OFFICIAL]
- TallyPrime Release 7.1 release notes — https://help.tallysolutions.com/release-notes-tallyprime-7-1/ [OFFICIAL]
- Zoho Inventory composite items — https://www.zoho.com/us/inventory/help/items/composite-items.html [OFFICIAL]
- Zoho Inventory warehouse operations — https://www.zoho.com/us/inventory/help/warehouses/warehouse-operations.html [OFFICIAL]
- Zoho Inventory feature list — https://www.zoho.com/us/inventory/kb/general-overview/zom-feature-list.html [OFFICIAL]
- Zoho Inventory FAQ — https://www.zoho.com/us/inventory/inventory-faq/ [OFFICIAL]
- Zoho Inventory What’s New Jan–Mar 2026 — https://help.zoho.com/portal/en/community/topic/whats-new-in-zoho-inventory-january-march-2026-1 [OFFICIAL]
- TallyPrime 7.2 coverage — https://tallyexperts.co.in/tallyprime-7-2-new-features/ [THIRD-PARTY]
