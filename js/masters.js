/* ============================================================
   Trade Flow ERP — master data pages
   ============================================================ */
'use strict';

function downloadCSV(filename, header, rows) {
  const q = x => `"${String(x ?? '').replace(/"/g, '""')}"`;
  const csv = [header.map(q).join(','), ...rows.map(r => r.map(q).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1200);
}

/* generic CRUD master page */
function crudPage(cfg) {
  App.register(cfg.id, {
    title: cfg.title,
    render(root) {
      const coll = cfg.coll;
      let q = '';

      const shell = () => {
        root.innerHTML = `${head(cfg.title, cfg.subtitle, `
            ${cfg.exportColumns ? '<button class="btn btn-ghost" data-export>Export CSV</button>' : ''}
            <button class="btn btn-primary" data-new>New ${cfg.singular}</button>`)}
          <div class="card">
            <div class="toolbar" style="margin-bottom:12px">
              <div class="grow" style="max-width:380px"><input id="mSearch" placeholder="${esc(cfg.searchPlaceholder || 'Search…')}" /></div>
              <span class="muted" id="mCount"></span>
            </div>
            <div class="table-wrap">
              <table>
                <thead><tr>${cfg.columns.map(c => `<th class="${c.align || ''}">${esc(c.label)}</th>`).join('')}<th class="num">Actions</th></tr></thead>
                <tbody id="mBody"></tbody>
              </table>
            </div>
          </div>`;
      };

      const filtered = () => {
        const term = norm(q);
        return db[coll].filter(it => !term || cfg.searchText(it).toLowerCase().includes(term));
      };

      const paint = () => {
        const rows = filtered();
        const body = root.querySelector('#mBody');
        body.innerHTML = rows.map(it => `<tr>
          ${cfg.columns.map(c => `<td class="${c.align || ''}">${c.render(it)}</td>`).join('')}
          <td><div class="row-actions">
            ${cfg.accountFor ? `<button class="btn btn-ghost btn-sm" data-acct="${it.id}">Portal login</button>` : ''}
            <button class="btn btn-ghost btn-sm" data-edit="${it.id}">Edit</button>
            <button class="btn btn-danger btn-sm" data-del="${it.id}">Delete</button>
          </div></td></tr>`).join('')
          || `<tr><td colspan="${cfg.columns.length + 1}">${UI.empty(`No ${cfg.title.toLowerCase()} yet`, cfg.empty) }</td></tr>`;
        root.querySelector('#mCount').textContent = `${rows.length} of ${db[coll].length} record${db[coll].length === 1 ? '' : 's'}`;
      };

      const openForm = (item) => {
        UI.openModal({
          title: (item ? 'Edit ' : 'New ') + cfg.singular.toLowerCase(),
          wide: !!cfg.wideForm,
          submitLabel: item ? 'Save changes' : 'Create ' + cfg.singular.toLowerCase(),
          body: cfg.form(item),
          onSubmit(form) {
            const obj = cfg.read(form, item);
            if (item) obj.id = item.id;
            if (cfg.validate) cfg.validate(obj, item);
            if (item) {
              Object.assign(item, obj);
              delete item._opening;
              Audit.log('UPDATE', cfg.singular, obj.code || obj.name || obj.email, '');
            } else {
              obj.id = cfg.idFor ? cfg.idFor(obj) : uid(cfg.idPrefix || 'M');
              db[coll].push(obj);
              if (cfg.afterCreate) cfg.afterCreate(obj, form);
              delete obj._opening;
              Audit.log('CREATE', cfg.singular, obj.code || obj.name || obj.email, '');
            }
            save();
            paint();
            UI.toast((item ? 'Updated ' : 'Created ') + cfg.singular.toLowerCase() + '.', 'ok');
          }
        });
      };

      shell();
      paint();

      root.querySelector('#mSearch').addEventListener('input', debounce(e => { q = e.target.value; paint(); }, 120));
      root.querySelector('[data-new]').addEventListener('click', () => openForm(null));
      const exp = root.querySelector('[data-export]');
      if (exp) exp.addEventListener('click', () => {
        const rows = filtered();
        if (!rows.length) { UI.toast('Nothing to export.', 'bad'); return; }
        downloadCSV(`${cfg.id}-${todayISO()}.csv`, cfg.exportColumns.map(c => c.label), rows.map(cfg.exportRow));
      });
      root.querySelector('#mBody').addEventListener('click', async e => {
        const ed = e.target.closest('[data-edit]');
        const dl = e.target.closest('[data-del]');
        const acct = e.target.closest('[data-acct]');
        if (acct) {
          const item = db[coll].find(x => x.id === acct.dataset.acct);
          if (item) PartyAccount.open(cfg.accountFor, item);
          return;
        }
        if (ed) {
          const item = db[coll].find(x => x.id === ed.dataset.edit);
          if (item) openForm(item);
        }
        if (dl) {
          const item = db[coll].find(x => x.id === dl.dataset.del);
          if (!item) return;
          const blocked = cfg.guardDelete ? cfg.guardDelete(item) : null;
          if (blocked) { UI.toast(blocked, 'bad'); return; }
          if (!(await UI.confirm(`Delete ${esc(item.name || item.code)}? This cannot be undone.`, { confirmLabel: 'Delete' }))) return;
          db[coll] = db[coll].filter(x => x.id !== item.id);
          Audit.log('DELETE', cfg.singular, item.code || item.name, '');
          save(); paint(); UI.toast(cfg.singular + ' deleted.');
        }
      });
    }
  });
}

/* ---------------- customers ---------------- */
crudPage({
  id: 'customers', coll: 'customers', title: 'Customers', singular: 'Customer', idPrefix: 'CUS', accountFor: 'Customer',
  subtitle: 'Everyone you sell to. Used across quotations, orders, invoices and receivables.',
  searchPlaceholder: 'Search code, name, GSTIN, city, phone…', empty: 'Add your first customer to start quoting and invoicing.',
  idFor: o => (o.code || uid('CUS')),
  columns: [
    { label: 'Customer', render: c => `<div class="cell-main">${esc(c.name)}</div><div class="cell-sub">${esc(c.code)}</div>` },
    { label: 'GSTIN', render: c => esc(c.gstin || '—') },
    { label: 'City / State', render: c => `${esc(c.city || '—')}<div class="cell-sub">${esc(c.state || '')}</div>` },
    { label: 'Contact', render: c => `${esc(c.phone || '—')}<div class="cell-sub">${esc(c.email || '')}</div>` },
    { label: 'Territory', render: c => esc(c.territory || '—') },
    { label: 'Sales person', render: c => esc(employeeNameOfSalesPerson(c.salesPersonId) || '—') },
    { label: 'Receivable', align: 'num', render: c => money(openDocs('receipt', c.id).filter(d => d.balance > 0.005).reduce((a, d) => a + d.balance, 0)) },
    { label: 'Portal', render: c => { const a = accountOf(c.id); return a ? (a.status === 'Active' ? '<span class="badge ok">Active</span>' : '<span class="badge bad">Paused</span>') : '<span class="muted">Not set up</span>'; } }
  ],
  exportColumns: [{ label: 'Code' }, { label: 'Name' }, { label: 'GSTIN' }, { label: 'Phone' }, { label: 'Email' }, { label: 'City' }, { label: 'State' }, { label: 'Address' }],
  exportRow: c => [c.code, c.name, c.gstin, c.phone, c.email, c.city, c.state, c.address],
  searchText: c => [c.code, c.name, c.gstin, c.city, c.state, c.phone, c.email, c.territory].join(' '),
  form: (c) => `
    ${F.row(F.input('code', 'Customer code', c ? c.code : uniqueCode('customers', 'CUS'), { req: true }) +
      F.input('name', 'Customer name', c ? c.name : '', { req: true }))}
    ${F.row(F.input('gstin', 'GSTIN', c ? c.gstin : '', { placeholder: '33ABCDE1234F1Z5' }) +
      F.input('phone', 'Phone', c ? c.phone : ''))}
    ${F.row(F.input('email', 'Email', c ? c.email : '', { type: 'email' }) +
      F.input('city', 'City', c ? c.city : ''))}
    ${F.row(F.input('state', 'State', c ? c.state : (db.company.state || 'Tamil Nadu'), { req: true, placeholder: 'State determines CGST+SGST or IGST' }) + '')}
    ${F.textarea('address', 'Address', c ? c.address : '', { rows: 2 })}
    ${F.row(F.select('territory', 'Territory', c ? c.territory : '', db.territories.filter(t => t.status !== 'Inactive').map(t => t.name), { blank: '— None —' }) +
      F.select('salesPersonId', 'Sales person', c ? c.salesPersonId : '',
        db.salesPersons.filter(s => s.status !== 'Inactive').map(s => ({ value: s.id, label: employeeOfSalesPerson(s).name + ' (' + s.code + ')' })), { blank: '— None —' }))}`,
  read: (f, c) => ({
    code: v(f, 'code') || (c ? c.code : ''), name: v(f, 'name'), gstin: v(f, 'gstin').toUpperCase(),
    phone: v(f, 'phone'), email: v(f, 'email'), city: v(f, 'city'), state: v(f, 'state') || 'Tamil Nadu',
    address: v(f, 'address'), territory: v(f, 'territory'), salesPersonId: v(f, 'salesPersonId')
  }),
  validate: o => {
    if (!o.code || !o.name) throw new Error('Customer code and name are required.');
    if (db.customers.some(x => norm(x.code) === norm(o.code) && x.id !== o.id)) throw new Error('That customer code already exists.');
  },
  guardDelete: c => {
    const used = db.quotations.some(q => q.customerId === c.id) || db.salesOrders.some(x => x.customerId === c.id) ||
      db.salesInvoices.some(x => x.customerId === c.id) || db.receipts.some(x => x.partyId === c.id) ||
      db.partyOpening.some(x => x.partyId === c.id);
    return used ? 'This customer is used in documents or accounts and cannot be deleted.' : null;
  }
});
function employeeNameOfSalesPerson(id) {
  const sp = byId('salesPersons', id);
  if (!sp) return '';
  const e = byId('employees', sp.employeeId);
  return e ? e.name : '';
}

/* ---------------- suppliers ---------------- */
crudPage({
  id: 'suppliers', coll: 'suppliers', title: 'Suppliers', singular: 'Supplier', idPrefix: 'SUP', accountFor: 'Supplier',
  subtitle: 'Vendors you purchase from. Used in purchase orders, bills and payables.',
  searchPlaceholder: 'Search code, name, GSTIN, city…', empty: 'Add a supplier to start raising purchase orders.',
  idFor: o => (o.code || uid('SUP')),
  columns: [
    { label: 'Supplier', render: s => `<div class="cell-main">${esc(s.name)}</div><div class="cell-sub">${esc(s.code)}</div>` },
    { label: 'GSTIN', render: s => esc(s.gstin || '—') },
    { label: 'City / State', render: s => `${esc(s.city || '—')}<div class="cell-sub">${esc(s.state || '')}</div>` },
    { label: 'Contact', render: s => `${esc(s.phone || '—')}<div class="cell-sub">${esc(s.email || '')}</div>` },
    { label: 'Payable', align: 'num', render: s => money(openDocs('payment', s.id).filter(d => d.balance > 0.005).reduce((a, d) => a + d.balance, 0)) },
    { label: 'Portal', render: s => { const a = accountOf(s.id); return a ? (a.status === 'Active' ? '<span class="badge ok">Active</span>' : '<span class="badge bad">Paused</span>') : '<span class="muted">Not set up</span>'; } }
  ],
  exportColumns: [{ label: 'Code' }, { label: 'Name' }, { label: 'GSTIN' }, { label: 'Phone' }, { label: 'Email' }, { label: 'City' }, { label: 'State' }, { label: 'Address' }],
  exportRow: s => [s.code, s.name, s.gstin, s.phone, s.email, s.city, s.state, s.address],
  searchText: s => [s.code, s.name, s.gstin, s.city, s.state, s.phone, s.email].join(' '),
  form: (s) => `
    ${F.row(F.input('code', 'Supplier code', s ? s.code : uniqueCode('suppliers', 'SUP'), { req: true }) +
      F.input('name', 'Supplier name', s ? s.name : '', { req: true }))}
    ${F.row(F.input('gstin', 'GSTIN', s ? s.gstin : '') + F.input('phone', 'Phone', s ? s.phone : ''))}
    ${F.row(F.input('email', 'Email', s ? s.email : '', { type: 'email' }) + F.input('city', 'City', s ? s.city : ''))}
    ${F.input('state', 'State', s ? s.state : (db.company.state || 'Tamil Nadu'), { req: true })}
    ${F.textarea('address', 'Address', s ? s.address : '', { rows: 2 })}
    ${F.input('contactPerson', 'Contact person', s ? s.contactPerson : '')}`,
  read: f => ({
    code: v(f, 'code'), name: v(f, 'name'), gstin: v(f, 'gstin').toUpperCase(), phone: v(f, 'phone'),
    email: v(f, 'email'), city: v(f, 'city'), state: v(f, 'state') || 'Tamil Nadu',
    address: v(f, 'address'), contactPerson: v(f, 'contactPerson')
  }),
  validate: o => {
    if (!o.code || !o.name) throw new Error('Supplier code and name are required.');
    if (db.suppliers.some(x => norm(x.code) === norm(o.code) && x.id !== o.id)) throw new Error('That supplier code already exists.');
  },
  guardDelete: s => {
    const used = db.purchaseOrders.some(x => x.supplierId === s.id) || db.purchaseInvoices.some(x => x.supplierId === s.id) ||
      db.payments.some(x => x.partyId === s.id) || db.partyOpening.some(x => x.partyId === s.id);
    return used ? 'This supplier is used in documents or accounts and cannot be deleted.' : null;
  }
});

/* ---------------- items ---------------- */
crudPage({
  id: 'items', coll: 'items', title: 'Items & Services', singular: 'Item', idPrefix: 'ITM',
  subtitle: 'Products and services with their selling price, GST rates and reorder level.',
  searchPlaceholder: 'Search code, description, brand, HSN…', empty: 'Add your first item so you can invoice and track stock.',
  wideForm: true,
  idFor: o => (o.code || uid('ITM')),
  columns: [
    { label: 'Item', render: i => `<div class="cell-main">${esc(i.code)}</div><div class="cell-sub">${esc(i.desc)}</div>` },
    { label: 'Brand', render: i => esc(i.brand || '—') },
    { label: 'UOM', render: i => esc(i.uom || 'Nos') },
    { label: 'HSN/SAC', render: i => esc(i.hsn || '—') },
    { label: 'Rate', align: 'num', render: i => money(i.rate) },
    { label: 'GST', align: 'num', render: i => `${pct(i.igst)}<div class="cell-sub">C ${pct(i.cgst)} · S ${pct(i.sgst)}</div>` },
    { label: 'Stock', align: 'num', render: i => { const q = stockQty(i.id); const st = stockStatus(q, i.reorder); return `<b>${qtyFmt(q)}</b><div class="cell-sub"><span class="badge ${st[1]}">${st[0]}</span></div>`; } }
  ],
  exportColumns: [{ label: 'Code' }, { label: 'Description' }, { label: 'Brand' }, { label: 'UOM' }, { label: 'HSN' }, { label: 'Rate' }, { label: 'CGST %' }, { label: 'SGST %' }, { label: 'IGST %' }, { label: 'Reorder' }],
  exportRow: i => [i.code, i.desc, i.brand, i.uom, i.hsn, i.rate, i.cgst, i.sgst, i.igst, i.reorder],
  searchText: i => [i.code, i.desc, i.brand, i.hsn].join(' '),
  form: (i) => `
    ${F.row(F.input('code', 'Item code', i ? i.code : '', { req: true }) + F.input('desc', 'Description', i ? i.desc : '', { req: true }))}
    ${F.row(F.input('brand', 'Brand / make', i ? i.brand : '') + F.input('uom', 'Unit of measure', i ? i.uom : 'Nos', { placeholder: 'Nos, Kg, Box, Hour' }))}
    ${F.row(F.input('hsn', 'HSN / SAC code', i ? i.hsn : '') + F.input('rate', 'Selling rate (₹, excl. GST)', i ? i.rate : 0, { type: 'number', step: '0.01', min: 0 }))}
    ${F.row(F.input('cgst', 'CGST %', i ? i.cgst : 9, { type: 'number', step: '0.01', min: 0 }) +
      F.input('sgst', 'SGST %', i ? i.sgst : 9, { type: 'number', step: '0.01', min: 0 }) +
      F.input('igst', 'IGST %', i ? i.igst : 18, { type: 'number', step: '0.01', min: 0 }))}
    ${F.row(F.input('reorder', 'Reorder level', i ? i.reorder : 0, { type: 'number', step: 'any', min: 0 }) + F.input('opening', 'Opening stock (only when creating)', '', { type: 'number', step: 'any', min: 0 }))}
    <div class="pill-note">CGST and SGST apply to intra-state sales; IGST applies when the customer is in another state. Opening stock is recorded as a stock adjustment on creation.</div>`,
  read: (f, i) => ({
    code: v(f, 'code'), desc: v(f, 'desc'), brand: v(f, 'brand'), uom: v(f, 'uom') || 'Nos', hsn: v(f, 'hsn'),
    rate: nv(f, 'rate'), cgst: nv(f, 'cgst'), sgst: nv(f, 'sgst'), igst: nv(f, 'igst'), reorder: nv(f, 'reorder'),
    _opening: nv(f, 'opening')
  }),
  validate: o => {
    if (!o.code || !o.desc) throw new Error('Item code and description are required.');
    if (db.items.some(x => norm(x.code) === norm(o.code) && x.id !== o.id)) throw new Error('That item code already exists.');
  },
  afterCreate: (item, form) => {
    const opening = num(form.elements.opening ? form.elements.opening.value : 0);
    if (opening > 0) {
      db.stockAdjustments.push({
        id: uid('ADJ'), date: todayISO(), itemId: item.id,
        warehouseId: (db.warehouses.find(w => w.status !== 'Inactive') || {}).id || '',
        type: 'Opening', qty: opening, rate: num(item.rate), reason: 'Opening stock'
      });
    }
  },
  guardDelete: i => {
    const used = db.quotations.some(x => x.lines.some(l => l.itemId === i.id)) ||
      db.salesOrders.some(x => x.lines.some(l => l.itemId === i.id)) ||
      db.purchaseOrders.some(x => x.lines.some(l => l.itemId === i.id)) ||
      db.salesInvoices.some(x => x.lines.some(l => l.itemId === i.id)) ||
      db.purchaseInvoices.some(x => x.lines.some(l => l.itemId === i.id)) ||
      db.stockAdjustments.some(x => x.itemId === i.id);
    return used ? 'This item appears in documents and cannot be deleted.' : null;
  }
});

/* ---------------- warehouses ---------------- */
crudPage({
  id: 'warehouses', coll: 'warehouses', title: 'Warehouses', singular: 'Warehouse', idPrefix: 'WH',
  subtitle: 'Stock locations used on orders, invoices and production entries.',
  searchPlaceholder: 'Search code, name, location…', empty: 'Add a warehouse to organise where stock is held.',
  idFor: o => (o.code || uid('WH')),
  columns: [
    { label: 'Code', render: w => `<b>${esc(w.code)}</b>` },
    { label: 'Warehouse', render: w => esc(w.name) },
    { label: 'Location', render: w => esc(w.location || '—') },
    { label: 'Manager', render: w => esc(w.manager || '—') },
    { label: 'Status', render: w => badge(w.status || 'Active') }
  ],
  exportColumns: [{ label: 'Code' }, { label: 'Name' }, { label: 'Location' }, { label: 'Manager' }, { label: 'Status' }],
  exportRow: w => [w.code, w.name, w.location, w.manager, w.status],
  searchText: w => [w.code, w.name, w.location, w.manager].join(' '),
  form: w => `${F.row(F.input('code', 'Warehouse code', w ? w.code : uniqueCode('warehouses', 'WH'), { req: true }) + F.input('name', 'Warehouse name', w ? w.name : '', { req: true }))}
    ${F.row(F.input('location', 'Location', w ? w.location : '') + F.input('manager', 'Manager', w ? w.manager : ''))}
    ${F.select('status', 'Status', w ? w.status : 'Active', ['Active', 'Inactive'])}`,
  read: f => ({ code: v(f, 'code'), name: v(f, 'name'), location: v(f, 'location'), manager: v(f, 'manager'), status: v(f, 'status') || 'Active' }),
  validate: o => {
    if (!o.code || !o.name) throw new Error('Warehouse code and name are required.');
    if (db.warehouses.some(x => norm(x.code) === norm(o.code) && x.id !== o.id)) throw new Error('That warehouse code already exists.');
  },
  guardDelete: w => {
    if (db.warehouses.length <= 1) return 'Keep at least one warehouse.';
    const used = db.salesOrders.some(x => x.warehouseId === w.id) || db.purchaseOrders.some(x => x.warehouseId === w.id) ||
      db.salesInvoices.some(x => x.warehouseId === w.id) || db.purchaseInvoices.some(x => x.warehouseId === w.id) ||
      db.stockAdjustments.some(x => x.warehouseId === w.id);
    return used ? 'This warehouse is used in documents. Mark it inactive instead.' : null;
  }
});

/* ---------------- territories ---------------- */
crudPage({
  id: 'territories', coll: 'territories', title: 'Territories', singular: 'Territory', idPrefix: 'TER',
  subtitle: 'Sales regions used to group customers for reporting.',
  searchPlaceholder: 'Search code or name…', empty: 'Create territories such as North, South or Chennai.',
  idFor: o => (o.code || uid('TER')),
  columns: [
    { label: 'Code', render: t => `<b>${esc(t.code)}</b>` },
    { label: 'Territory', render: t => esc(t.name) },
    { label: 'Status', render: t => badge(t.status || 'Active') },
    { label: 'Customers', align: 'num', render: t => db.customers.filter(c => norm(c.territory) === norm(t.name)).length }
  ],
  exportColumns: [{ label: 'Code' }, { label: 'Name' }, { label: 'Status' }],
  exportRow: t => [t.code, t.name, t.status],
  searchText: t => [t.code, t.name].join(' '),
  form: t => `${F.row(F.input('code', 'Territory code', t ? t.code : uniqueCode('territories', 'TER'), { req: true }) + F.input('name', 'Territory name', t ? t.name : '', { req: true }))}
    ${F.select('status', 'Status', t ? t.status : 'Active', ['Active', 'Inactive'])}`,
  read: f => ({ code: v(f, 'code'), name: v(f, 'name'), status: v(f, 'status') || 'Active' }),
  validate: (o, t) => {
    if (!o.code || !o.name) throw new Error('Territory code and name are required.');
    if (db.territories.some(x => norm(x.name) === norm(o.name) && (!t || x.id !== t.id))) throw new Error('That territory name already exists.');
    if (t && norm(t.name) !== norm(o.name)) db.customers.forEach(c => { if (norm(c.territory) === norm(t.name)) c.territory = o.name; });
  }
});

/* ---------------- sales persons ---------------- */
function employeeOfSalesPerson(sp) {
  return byId('employees', sp.employeeId) || { name: sp.name || '(unknown)', code: '' };
}
crudPage({
  id: 'salespersons', coll: 'salesPersons', title: 'Sales Persons', singular: 'Sales person', idPrefix: 'SP',
  subtitle: 'Link an employee to a sales code, then assign customers to them.',
  searchPlaceholder: 'Search code or employee…', empty: 'Create an employee first, then add them as a sales person.',
  idFor: o => (o.code || uid('SP')),
  columns: [
    { label: 'Code', render: s => `<b>${esc(s.code)}</b>` },
    { label: 'Employee', render: s => `<div class="cell-main">${esc(employeeOfSalesPerson(s).name)}</div><div class="cell-sub">${esc(employeeOfSalesPerson(s).code || '')}</div>` },
    { label: 'Department', render: s => esc(employeeOfSalesPerson(s).department || '—') },
    { label: 'Status', render: s => badge(s.status || 'Active') },
    { label: 'Customers', align: 'num', render: s => db.customers.filter(c => c.salesPersonId === s.id).length }
  ],
  exportColumns: [{ label: 'Code' }, { label: 'Employee' }, { label: 'Status' }],
  exportRow: s => [s.code, employeeOfSalesPerson(s).name, s.status],
  searchText: s => [s.code, employeeOfSalesPerson(s).name, employeeOfSalesPerson(s).department].join(' '),
  form: s => {
    const opts = db.employees.filter(e => e.status !== 'Inactive').map(e => ({ value: e.id, label: `${e.code} — ${e.name}` }));
    if (!opts.length) return `<div class="pill-note">No employees exist yet. Create an employee under <b>People → Employees</b> first.</div>`;
    return `${F.row(F.input('code', 'Sales person code', s ? s.code : uniqueCode('salesPersons', 'SP'), { req: true }) +
      F.select('employeeId', 'Employee', s ? s.employeeId : '', opts, { blank: '— Select employee —', req: true }))}
      ${F.select('status', 'Status', s ? s.status : 'Active', ['Active', 'Inactive'])}`;
  },
  read: f => ({ code: v(f, 'code'), employeeId: v(f, 'employeeId'), status: v(f, 'status') || 'Active' }),
  validate: (o, s) => {
    if (!o.code || !o.employeeId) throw new Error('Sales person code and employee are required.');
    if (db.salesPersons.some(x => norm(x.code) === norm(o.code) && (!s || x.id !== s.id))) throw new Error('That sales person code already exists.');
    if (db.salesPersons.some(x => x.employeeId === o.employeeId && (!s || x.id !== s.id))) throw new Error('That employee is already a sales person.');
  },
  guardDelete: s => db.customers.some(c => c.salesPersonId === s.id) ? 'This sales person is assigned to customers. Mark them inactive instead.' : null
});
