/* ============================================================
   Trade Flow ERP — purchasing
   ============================================================ */
'use strict';

docListPage({
  id: 'purchaseorders', kind: 'purchaseOrder', title: 'Purchase Orders',
  subtitle: 'Orders placed with suppliers, with live tracking of quantities billed.',
  empty: 'Raise a purchase order to start buying.'
});
docListPage({
  id: 'purchaseinvoices', kind: 'purchaseInvoice', title: 'Purchase Invoices',
  subtitle: 'Supplier bills that update stock, payables, input GST and profit.',
  empty: 'Record your first supplier bill.'
});
