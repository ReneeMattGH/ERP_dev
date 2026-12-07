/* ============================================================
   Trade Flow ERP — dashboard
   ============================================================ */
'use strict';

App.register('dashboard', {
  title: 'Dashboard',
  render(root) {
    const user = Session.user || {};
    const today = todayISO();
    const month = today.slice(0, 7);

    const salesInv = db.salesInvoices.filter(i => i.status !== 'Cancelled');
    const purInv = db.purchaseInvoices.filter(i => i.status !== 'Cancelled');
    const monthSales = salesInv.filter(i => monthKey(i.date) === month);
    const monthPurchase = purInv.filter(i => monthKey(i.date) === month);
    const salesTotal = sum(monthSales, i => invoiceTotal(i));
    const purchaseTotal = sum(monthPurchase, i => invoiceTotal(i));

    const receivable = r2(sum(db.customers, c =>
      openDocs('receipt', c.id).filter(d => d.balance > 0.005).reduce((a, d) => a + d.balance, 0)));
    const payable = r2(sum(db.suppliers, s =>
      openDocs('payment', s.id).filter(d => d.balance > 0.005).reduce((a, d) => a + d.balance, 0)));
    const cash = r2(sum(db.bankAccounts, a => num(a.opening)) + sum(db.receipts, x => num(x.amount)) - sum(db.payments, x => num(x.amount)));

    const stockMap = stockCompute('', '9999-12-31');
    const stockVal = r2(Object.values(stockMap).reduce((a, s) => a + s.value, 0));
    const lowStock = Object.values(stockMap).filter(s => {
      const q = s.qty, rl = num(s.item.reorder);
      return q <= 0 || (rl > 0 && q <= rl);
    });
    const openSO = db.salesOrders.filter(o => o.status !== 'Cancelled' && billingTotals(soBilling(o)).balance > 0).length;
    const pendingPO = db.purchaseOrders.filter(o => o.status !== 'Cancelled' && billingTotals(poBilling(o)).balance > 0).length;

    const overdue = db.salesInvoices.filter(i => {
      if (i.status === 'Cancelled' || i.status === 'Paid') return false;
      const bal = invoiceTotal(i) - allocatedTo('receipt', i.id);
      return bal > 0.005 && i.dueDate && i.dueDate < today;
    });

    /* last 6 months trend */
    const months = [];
    const now = new Date();
    for (let k = 5; k >= 0; k--) {
      const d = new Date(now.getFullYear(), now.getMonth() - k, 1);
      const key = d.getFullYear() + '-' + pad2(d.getMonth() + 1);
      months.push({
        key,
        label: d.toLocaleDateString('en-IN', { month: 'short' }),
        sales: r2(sum(salesInv.filter(i => monthKey(i.date) === key), i => invoiceTotal(i))),
        purchase: r2(sum(purInv.filter(i => monthKey(i.date) === key), i => invoiceTotal(i)))
      });
    }
    const maxVal = Math.max(1, ...months.map(m => Math.max(m.sales, m.purchase)));
    const hasTrend = months.some(m => m.sales > 0 || m.purchase > 0);

    const recent = [
      ...salesInv.map(i => ({ kind: 'Sales invoice', id: i.id, no: i.number, date: i.date, party: nameOf('customers', i.customerId), amount: invoiceTotal(i), status: i.status, page: 'salesinvoices' })),
      ...purInv.map(i => ({ kind: 'Purchase invoice', id: i.id, no: i.number, date: i.date, party: nameOf('suppliers', i.supplierId), amount: invoiceTotal(i), status: i.status, page: 'purchaseinvoices' }))
    ].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 7);

    const setupSteps = [
      { done: !!db.company.name, label: 'Add your company details', page: 'company' },
      { done: db.customers.length > 0, label: 'Create your first customer', page: 'customers' },
      { done: db.items.length > 0, label: 'Add items or services', page: 'items' },
      { done: db.suppliers.length > 0, label: 'Add a supplier', page: 'suppliers' },
      { done: salesInv.length > 0, label: 'Issue your first sales invoice', page: 'salesinvoices' }
    ];
    const setupDone = setupSteps.every(s => s.done);

    root.innerHTML = `
      ${head(`Welcome back, ${(user.name || 'there').split(' ')[0]}`, 'Here is how your business is doing right now.', `
        <button class="btn btn-ghost" data-go="salesinvoices">New sales invoice</button>
        <button class="btn btn-primary" data-go="customers">Add customer</button>`)}

      <div class="cols-4" style="margin-bottom:16px">
        ${stat('Sales this month', money0(salesTotal), `${monthSales.length} invoice${monthSales.length === 1 ? '' : 's'}`)}
        ${stat('Purchases this month', money0(purchaseTotal), `${monthPurchase.length} invoice${monthPurchase.length === 1 ? '' : 's'}`)}
        ${stat('Receivable', money0(receivable), overdue.length ? `${overdue.length} overdue invoice${overdue.length === 1 ? '' : 's'}` : 'All within terms', overdue.length ? 'v-warn' : '')}
        ${stat('Cash & bank', money0(cash), `${db.bankAccounts.length} accounts`)}
      </div>

      <div style="display:grid;grid-template-columns:1.6fr 1fr;gap:16px;align-items:start" class="dash-grid">
        <div class="card">
          <div class="card-head">
            <div><h3>Sales &amp; purchase trend</h3><div class="muted">Last six months, tax inclusive</div></div>
            <div class="toolbar"><span class="badge brand">Sales</span><span class="badge">Purchase</span></div>
          </div>
          <div style="display:flex;gap:18px;align-items:flex-end;height:190px;padding:10px 4px 0">
            ${!hasTrend ? `<div class="muted" style="margin:auto;font-size:13px;text-align:center">No invoiced sales or purchases in the last six months yet.</div>` : months.map(m => `
              <div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end">
                <div style="display:flex;gap:4px;align-items:flex-end;height:100%;width:100%;justify-content:center">
                  <div title="Sales ${money(m.sales)}" style="width:38%;max-width:26px;height:${Math.max(2, (m.sales / maxVal) * 100)}%;border-radius:5px 5px 0 0;background:linear-gradient(180deg,#6366f1,#4338ca)"></div>
                  <div title="Purchase ${money(m.purchase)}" style="width:38%;max-width:26px;height:${Math.max(2, (m.purchase / maxVal) * 100)}%;border-radius:5px 5px 0 0;background:#cbd5e1"></div>
                </div>
                <span class="tag">${m.label}</span>
              </div>`).join('')}
          </div>
        </div>

        <div class="stack">
          <div class="card">
            <div class="card-head"><h3>Working capital</h3></div>
            <div class="kv">
              <div class="k">Receivable from customers</div><div class="v">${money(receivable)}</div>
              <div class="k">Payable to suppliers</div><div class="v">${money(payable)}</div>
              <div class="k">Stock value (avg cost)</div><div class="v">${money(stockVal)}</div>
              <div class="k">Open sales orders</div><div class="v">${openSO}</div>
              <div class="k">Open purchase orders</div><div class="v">${pendingPO}</div>
            </div>
          </div>
          ${setupDone ? '' : `<div class="card">
            <div class="card-head"><div><h3>Finish setting up</h3><div class="muted">${setupSteps.filter(s => s.done).length} of ${setupSteps.length} complete</div></div></div>
            <div class="stack" style="gap:7px">
              ${setupSteps.map(s => `<button class="nav-link" style="padding:4px 0;color:${s.done ? 'var(--muted)' : 'var(--ink-2)'}" data-go="${s.page}">
                <span style="color:${s.done ? 'var(--ok)' : 'var(--line-2)'};font-weight:700">${s.done ? '✓' : '○'}</span>
                <span style="text-decoration:${s.done ? 'line-through' : 'none'}">${esc(s.label)}</span></button>`).join('')}
            </div>
          </div>`}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1.6fr 1fr;gap:16px;margin-top:16px;align-items:start" class="dash-grid">
        <div class="card" style="padding:0;overflow:hidden">
          <div class="card-head" style="padding:16px 16px 0"><div><h3>Recent documents</h3></div><button class="btn btn-ghost btn-sm" data-go="reports">All reports</button></div>
          <div class="table-wrap" style="border:0;margin-top:10px">
            <table><thead><tr><th>Document</th><th>Party</th><th>Date</th><th class="num">Amount</th><th>Status</th><th></th></tr></thead>
            <tbody>${recent.map(r => `<tr>
              <td><div class="cell-main">${esc(r.no)}</div><div class="cell-sub">${esc(r.kind)}</div></td>
              <td>${esc(r.party)}</td>
              <td>${fmtDate(r.date)}</td>
              <td class="num">${money(r.amount)}</td>
              <td>${badge(r.status)}</td>
              <td><button class="btn btn-ghost btn-sm" data-go="${r.page}">Open</button></td>
            </tr>`).join('') || `<tr><td colspan="6">${UI.empty('No documents yet', 'Create a quotation, order or invoice to see it here.')}</td></tr>`}</tbody></table>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><div><h3>Stock alerts</h3><div class="muted">${lowStock.length} item${lowStock.length === 1 ? '' : 's'} need attention</div></div></div>
          ${lowStock.length ? lowStock.slice(0, 6).map(s => {
            const st = stockStatus(s.qty, s.item.reorder);
            return `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid #f1f5f9">
              <div><div class="cell-main">${esc(s.item.code)}</div><div class="cell-sub">${esc(s.item.desc)}</div></div>
              <div style="text-align:right"><div style="font-weight:650">${qtyFmt(s.qty)} ${esc(s.item.uom || '')}</div><div class="cell-sub" style="color:var(--${st[1] === 'ok' ? 'ok' : st[1] === 'warn' ? 'warn' : 'bad'})">${st[0]}</div></div>
            </div>`;
          }).join('') : `<p class="muted">Every item is comfortably in stock.</p>`}
          <div style="margin-top:10px"><button class="btn btn-ghost btn-sm" data-go="stockreport">Open stock report</button></div>
        </div>
      </div>

      <style>@media(max-width:1100px){.dash-grid{grid-template-columns:1fr!important}}</style>`;

    root.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => App.go(b.dataset.go)));
  }
});
