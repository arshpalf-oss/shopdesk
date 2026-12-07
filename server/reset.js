// shopdesk — workspace data reset. Wipes every tenant-owned table for a
// workspace while keeping the user accounts and the business profile.
import { db } from './db.js';

const WORKSPACE_TABLES = [
  'payments',
  'batches',
  'invoice_items',
  'invoices',
  'bv_bill_items',
  'bv_bills',
  'offer_items',
  'offers',
  'purchase_items',
  'purchases',
  'expenses',
  'stock_movements',
  'products',
  'categories',
  'customers',
  'suppliers',
  'counters',
];

/** Delete every workspace-owned row. Users and the business profile survive. */
export function clearBusinessData(businessId) {
  const tx = db.transaction(() => {
    for (const table of WORKSPACE_TABLES) {
      db.prepare(`DELETE FROM ${table} WHERE business_id = ?`).run(businessId);
    }
  });
  tx();
}
