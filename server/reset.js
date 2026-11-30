// shopdesk — workspace data reset. Wipes every tenant-owned collection for a
// workspace while keeping the user accounts and the business profile.
import { models } from './db.js';

const WORKSPACE_COLLECTIONS = [
  models.Payment,
  models.InvoiceItem,
  models.Invoice,
  models.PurchaseItem,
  models.Purchase,
  models.Expense,
  models.StockMovement,
  models.Product,
  models.Category,
  models.Customer,
  models.Supplier,
  models.Counter,
];

/** Delete every workspace-owned document. Users and the business profile survive. */
export async function clearBusinessData(businessId) {
  await Promise.all(WORKSPACE_COLLECTIONS.map((Model) => Model.deleteMany({ businessId })));
}
