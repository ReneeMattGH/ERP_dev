/* ============================================================
   Trade Flow ERP — document editor + sales documents
   ============================================================ */
'use strict';

const DOC_KINDS = {
  quotation: { title: 'Quotation', short: 'Quotation', coll: 'quotations', party: 'customers', partyKey: 'customerId', partyLabel: 'Customer', numKind: 'quotation',
    statuses: ['Draft', 'Sent', 'Accepted', 'Rejected', 'Expired'], dateLabel: 'Quotation date', dueLabel: 'Valid until', stock: false, settle: null },
  salesOrder: { title: 'Sales Order', short: 'Sales order', coll: 'salesOrders', party: 'customers', partyKey: 'customerId', partyLabel: 'Customer', numKind: 'salesOrder',
    statuses: ['Draft', 'Confirmed', 'Partially Invoiced', 'Completed', 'Cancelled'], dateLabel: 'Order date', dueLabel: 'Expected delivery', stock: false, settle: null },
  salesInvoice: { title: 'Sales Invoice', short: 'Sales invoice', coll: 'salesInvoices', party: 'customers', partyKey: 'customerId', partyLabel: 'Customer', numKind: 'salesInvoice',
    statuses: ['Draft', 'Submitted', 'Partially Paid', 'Paid', 'Cancelled'], dateLabel: 'Invoice date', dueLabel: 'Due date', stock: true, settle: 'receipt' },
  purchaseOrder: { title: 'Purchase Order', short: 'Purchase order', coll: 'purchaseOrders', party: 'suppliers', partyKey: 'supplierId', partyLabel: 'Supplier', numKind: 'purchaseOrder',
    statuses: ['Draft', 'Confirmed', 'Partially Invoiced', 'Completed', 'Cancelled'], dateLabel: 'Order date', dueLabel: 'Required by', stock: false, settle: null },
  purchaseInvoice: { title: 'Purchase Invoice', short: 'Purchase invoice', coll: 'purchaseInvoices', party: 'suppliers', partyKey: 'supplierId', partyLabel: 'Supplier', numKind: 'purchaseInvoice',
    statuses: ['Draft', 'Submitted', 'Partially Paid', 'Paid', 'Cancelled'], dateLabel: 'Invoice date', dueLabel: 'Due date', stock: true, settle: 'payment' }
};

function editorItemOptions(selectedId) {
  return (db.items || []).map(i => `<option value="${esc(i.id)}" ${i.id === selectedId ? 'selected' : ''}>${esc(i.code)} — ${esc(i.desc)}</option>`).join('');
}

const DocEditor = {
  open(cfg) {
    const kind = cfg.kind;
    const K = DOC_KINDS[kind];
    const doc = JSON.parse(JSON.stringify(cfg.doc));
    if (!Array.isArray(doc.lines)) doc.lines = [];
    doc.lines.forEach((l, i) => { if (!l.lid && kind !== 'quotation') l.lid = 'L' + (i + 1); });
    const isNew = !doc.id;
    const root = document.getElementById('modalRoot');
    root.hidden = false;

    const parties = db[K.party] || [];
    const partyOpts = parties.map(p => `<option value="${esc(p.id)}" ${p.id === doc[K.partyKey] ? 'selected' : ''}>${esc(p.code ? p.code + ' — ' : '')}${esc(p.name)}</option>`).join('');
    const whOpts = (db.warehouses || []).filter(w => w.status !== 'Inactive' || w.id === doc.warehouseId)
      .map(w => `<option value="${esc(w.id)}" ${w.id === doc.warehouseId ? 'selected' : ''}>${esc(w.code)} — ${esc(w.name)}</option>`).join('');

    root.innerHTML = `<div class="modal wide">
      <div class="modal-head"><div><h3>${isNew ? 'New' : 'Edit'} ${K.title.toLowerCase()}</h3>
        <div class="muted" style="font-size:11.5px">${esc(doc.number || '')}${doc.salesOrderNo ? ' · against ' + esc(doc.salesOrderNo) : ''}${doc.purchaseOrderNo ? ' · against ' + esc(doc.purchaseOrderNo) : ''}</div></div>
        <button class="modal-close" data-close>&times;</button></div>
      <div class="modal-body">
        <div class="field-row" style="grid-template-columns:repeat(4,minmax(0,1fr))">
          ${F.input('number', 'Document no.', doc.number || nextNumber(K.numKind), { readonly: true })}
          ${F.input('date', K.dateLabel, doc.date || todayISO(), { type: 'date' })}
          ${F.input('dueDate', K.dueLabel, doc.dueDate || addDays(doc.date || todayISO(), 30), { type: 'date' })}
          ${F.select('status', 'Status', doc.status || K.statuses[0], K.statuses)}
        </div>
        <div class="field-row">
          <label class="field"><span>${K.partyLabel} *</span>
            <select id="edParty">${partyOpts || '<option value="">— none available —</option>'}</select></label>
          ${F.select('warehouseId', 'Warehouse', doc.warehouseId || ((db.warehouses.find(w => w.status !== 'Inactive') || {}).id || ''), (db.warehouses || []).map(w => ({ value: w.id, label: w.code + ' — ' + w.name })), { blank: '— none —' })}
        </div>
        <div class="field-row">
          ${F.select('taxType', 'Tax mode', doc.taxType || 'INTRA', [{ value: 'INTRA', label: 'Intra-state — CGST + SGST' }, { value: 'INTER', label: 'Inter-state — IGST' }])}
          ${F.input('paymentTerms', 'Payment terms', doc.paymentTerms || doc.payment || '30 Days')}
        </div>
        ${doc.salesOrderNo || doc.purchaseOrderNo ? `<div class="pill-note" style="margin-bottom:12px">Quantities are limited to the unbilled balance of the linked ${doc.salesOrderNo ? 'sales order' : 'purchase order'}. You can bill partially and raise the rest later.</div>` : ''}
        <div class="card-head" style="margin:16px 0 8px">
          <div><h3>Line items</h3></div>
          <button class="btn btn-ghost btn-sm" data-add>+ Add item</button>
        </div>
        <div class="table-wrap" style="max-height:330px">
          <table class="doc-lines"><thead><tr>
            <th style="min-width:220px">Item</th><th class="num" style="width:80px">Qty</th><th style="width:60px">UOM</th>
            <th class="num" style="width:100px">Rate</th><th class="num" style="width:70px">Disc %</th>
            <th class="num">Taxable</th><th class="num">Tax</th><th class="num">Total</th><th></th>
          </tr></thead><tbody id="edLines"></tbody></table>
        </div>
        <div style="display:flex;gap:20px;margin-top:16px;flex-wrap:wrap">
          <div style="flex:1;min-width:220px">${F.textarea('notes', 'Notes / terms', doc.notes || '')}</div>
          <div class="totals" style="margin:0">
            <div class="tr"><span>Subtotal</span><span id="edSub">—</span></div>
            <div class="tr"><span>Discount</span><span id="edDisc">—</span></div>
            <div class="tr"><span>Taxable value</span><span id="edTaxable">—</span></div>
            <div class="tr"><span>CGST</span><span id="edCgst">—</span></div>
            <div class="tr"><span>SGST</span><span id="edSgst">—</span></div>
            <div class="tr"><span>IGST</span><span id="edIgst">—</span></div>
            <div class="tr grand"><span>Grand total</span><span id="edGrand">—</span></div>
          </div>
        </div>
      </div>
      <div class="modal-foot">
        <span class="muted" style="margin-right:auto" id="edHint"></span>
        <button class="btn btn-ghost" data-close>Cancel</button>
        <button class="btn btn-primary" data-save>${isNew ? 'Save' : 'Save changes'}</button>
      </div>
    </div>`;

    const $ = sel => root.querySelector(sel);
    const close = () => { root.hidden = true; root.innerHTML = ''; };
    root.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));

    const paintLines = () => {
      if (!doc.lines.length) {
        $('#edLines').innerHTML = `<tr><td colspan="9"><div class="empty" style="padding:22px"><b>No line items yet</b>Add an item to start building this document.</div></td></tr>`;
      } else {
        $('#edLines').innerHTML = doc.lines.map((l, i) => {
          const x = lineCalc(l, doc.taxType);
          const over = l._maxQty !== undefined && num(l.qty) > num(l._maxQty) + 1e-9;
          return `<tr>
            <td><select data-line="${i}" data-f="itemId">${editorItemOptions(l.itemId)}</select>
              <div class="cell-sub" style="margin-top:3px">${esc(l.desc || '')}${l._maxQty !== undefined ? ` · balance ${qtyFmt(l._maxQty)}` : ''}</div></td>
            <td><input data-line="${i}" data-f="qty" type="number" step="any" min="0" value="${l.qty}" style="${over ? 'border-color:#ef4444' : ''}"/></td>
            <td><span class="tag">${esc(l.uom || 'Nos')}</span></td>
            <td><input data-line="${i}" data-f="rate" type="number" step="0.01" min="0" value="${l.rate}" class="num"/></td>
            <td><input data-line="${i}" data-f="discount" type="number" step="0.01" min="0" value="${l.discount || 0}" class="num"/></td>
            <td class="num">${money(x.taxable)}</td>
            <td class="num">${money(x.tax)}</td>
            <td class="num"><b>${money(x.total)}</b></td>
            <td><button class="btn btn-danger btn-sm" data-remove="${i}" title="Remove line">×</button></td>
          </tr>`;
        }).join('');
      }
      paintTotals();
    };

    const paintTotals = () => {
      const t = docTotals(doc);
      $('#edSub').textContent = money(t.sub);
      $('#edDisc').textContent = money(t.disc);
      $('#edTaxable').textContent = money(t.taxable);
      $('#edCgst').textContent = money(t.cgst);
      $('#edSgst').textContent = money(t.sgst);
      $('#edIgst').textContent = money(t.igst);
      $('#edGrand').textContent = money(t.total);
      const over = doc.lines.some(l => l._maxQty !== undefined && num(l.qty) > num(l._maxQty) + 1e-9);
      $('#edHint').innerHTML = over ? '<span style="color:var(--bad)">A quantity exceeds the unbilled balance.</span>' : '';
    };

    const applyItem = (i, itemId) => {
      const it = byId('items', itemId);
      if (!it) return;
      const l = doc.lines[i];
      l.itemId = it.id; l.code = it.code; l.desc = it.desc; l.uom = it.uom || 'Nos'; l.hsn = it.hsn || '';
      l.rate = num(it.rate); l.cgst = num(it.cgst); l.sgst = num(it.sgst); l.igst = num(it.igst);
      paintLines();
    };

    paintLines();

    $('#edLines').addEventListener('change', e => {
      const el = e.target;
      if (!el.dataset || el.dataset.line === undefined) return;
      const i = Number(el.dataset.line);
      const f = el.dataset.f;
      if (!doc.lines[i]) return;
      if (f === 'itemId') { applyItem(i, el.value); return; }
      doc.lines[i][f] = num(el.value);
      paintLines();
    });
    $('#edLines').addEventListener('click', e => {
      const rm = e.target.closest('[data-remove]');
      if (rm) { doc.lines.splice(Number(rm.dataset.remove), 1); paintLines(); }
    });
    root.querySelector('[data-add]').addEventListener('click', () => {
      const first = (db.items || [])[0];
      if (!first) { UI.toast('Add an item in Item Master first.', 'bad'); return; }
      const l = { lid: 'L' + (doc.lines.length + 1), itemId: first.id, code: first.code, desc: first.desc, uom: first.uom || 'Nos', hsn: first.hsn || '', qty: 1, rate: num(first.rate), discount: 0, cgst: num(first.cgst), sgst: num(first.sgst), igst: num(first.igst) };
      doc.lines.push(l);
      paintLines();
    });

    /* auto tax mode when party changes */
    $('#edParty').addEventListener('change', () => {
      const p = byId(K.party, $('#edParty').value);
      if (!p) return;
      doc.taxType = taxModeFor(p.state);
      root.querySelector('[name=taxType]').value = doc.taxType;
      paintTotals();
    });

    root.querySelector('[data-save]').addEventListener('click', () => {
      try {
        const number = root.querySelector('[name=number]').value.trim();
        const date = root.querySelector('[name=date]').value;
        const dueDate = root.querySelector('[name=dueDate]').value;
        const status = root.querySelector('[name=status]').value;
        const partyId = $('#edParty').value;
        const taxType = root.querySelector('[name=taxType]').value;
        const warehouseId = root.querySelector('[name=warehouseId]').value;
        const paymentTerms = root.querySelector('[name=paymentTerms]').value;
        const notes = root.querySelector('[name=notes]').value;

        if (!partyId) throw new Error(`Select a ${K.partyLabel.toLowerCase()} first.`);
        if (!doc.lines.length) throw new Error('Add at least one line item.');
        if (doc.lines.some(l => !l.itemId)) throw new Error('Every line needs an item.');
        if (doc.lines.some(l => num(l.qty) <= 0)) throw new Error('Every quantity must be greater than zero.');
        if (doc.lines.some(l => l._maxQty !== undefined && num(l.qty) > num(l._maxQty) + 1e-9)) throw new Error('A quantity is more than the unbilled balance on the linked order.');
        if (!number) throw new Error('Document number is required.');
        const dup = (db[K.coll] || []).some(x => norm(x.number) === norm(number) && x.id !== doc.id);
        if (dup) throw new Error('That document number is already used.');

        doc.taxType = taxType;
        doc.date = date; doc.dueDate = dueDate; doc.status = status;
        doc.warehouseId = warehouseId; doc.paymentTerms = paymentTerms; doc.notes = notes;
        doc[K.partyKey] = partyId;
        doc.number = number;
        doc.lines = doc.lines.map(l => {
          const clean = { ...l };
          Object.keys(clean).forEach(k => { if (k.startsWith('_')) delete clean[k]; });
          return clean;
        });
        doc.totals = docTotals(doc);

        if (isNew) {
          doc.id = uid(kind === 'salesInvoice' ? 'SINV' : kind === 'purchaseInvoice' ? 'PINV' : 'DOC');
          doc.createdBy = Session.user ? Session.user.email : '';
          doc.createdAt = new Date().toISOString();
          db[K.coll].push(doc);
        } else {
          const idx = db[K.coll].findIndex(x => x.id === doc.id);
          const merged = { ...db[K.coll][idx], ...doc };
          if (db[K.coll][idx].salesOrderId) merged.salesOrderNo = db[K.coll][idx].salesOrderNo;
          db[K.coll][idx] = merged;
        }
        const saved = db[K.coll].find(x => x.id === doc.id);

        /* keep order status in step with how much has been billed */
        if (kind === 'salesInvoice' && saved.salesOrderId) {
          const so = byId('salesOrders', saved.salesOrderId);
          if (so && so.status !== 'Cancelled') {
            const bal = billingTotals(soBilling(so)).balance;
            const billed = billingTotals(soBilling(so)).billed;
            so.status = billed <= 0 ? (so.status === 'Draft' ? 'Draft' : 'Confirmed') : bal <= 0 ? 'Completed' : 'Partially Invoiced';
          }
        }
        if (kind === 'purchaseInvoice' && saved.purchaseOrderId) {
          const po = byId('purchaseOrders', saved.purchaseOrderId);
          if (po && po.status !== 'Cancelled') {
            const bt = billingTotals(poBilling(po));
            po.status = bt.billed <= 0 ? (po.status === 'Draft' ? 'Draft' : 'Confirmed') : bt.balance <= 0 ? 'Completed' : 'Partially Invoiced';
          }
        }
        if (K.settle) settledStatus(K.settle, saved);

        Audit.log(isNew ? 'CREATE' : 'UPDATE', K.title, saved.number, status);
        save();
        close();
        if (cfg.onSaved) cfg.onSaved(saved);
        App.rerender();
        UI.toast(`${K.title} ${isNew ? 'created' : 'updated'}.`, 'ok');
      } catch (err) {
        UI.toast(err.message, 'bad');
      }
    });
  }
};

/* ---------------- shared document list ---------------- */
function docListPage(cfg) {
  App.register(cfg.id, {
    title: cfg.title,
    render(root) {
      const K = DOC_KINDS[cfg.kind];
      let q = '', statusFilter = '';
      const list = () => (db[K.coll] || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number)));

      const rowsFor = arr => arr.filter(d => {
        const party = byId(K.party, d[K.partyKey]);
        const text = [d.number, party ? party.name : '', party ? party.code : ''].join(' ').toLowerCase();
        return (!q || text.includes(norm(q))) && (!statusFilter || d.status === statusFilter);
      });

      const draw = () => {
        const all = list();
        const open = all.filter(d => !['Cancelled', 'Paid', 'Completed', 'Accepted', 'Rejected', 'Expired'].includes(d.status));
        const value = r2(sum(all.filter(d => d.status !== 'Cancelled'), d => d.totals ? d.totals.total : invoiceTotal(d)));
        const draftCount = all.filter(d => d.status === 'Draft').length;

        root.innerHTML = `${head(cfg.title, cfg.subtitle, `<button class="btn btn-ghost" data-export>Export CSV</button><button class="btn btn-primary" data-new>New ${K.short.toLowerCase()}</button>`)}
          <div class="cols-4" style="margin-bottom:16px">
            ${stat('Documents', all.length, 'all time')}
            ${stat('Open', open.length, 'not yet closed')}
            ${stat('Total value', money0(value), 'excluding cancelled')}
            ${stat('Drafts', draftCount, 'not yet confirmed')}
          </div>
          <div class="card">
            <div class="toolbar" style="margin-bottom:12px">
              <div class="grow" style="max-width:360px"><input id="dSearch" placeholder="Search number or ${K.partyLabel.toLowerCase()}…" /></div>
              <select id="dStatus" style="max-width:190px"><option value="">All statuses</option>${K.statuses.map(s => `<option>${s}</option>`).join('')}</select>
            </div>
            <div class="table-wrap"><table>
              <thead><tr><th>${K.short}</th><th>${K.partyLabel}</th><th>Date</th><th class="num">Value</th><th>Status</th><th class="num">Actions</th></tr></thead>
              <tbody id="dBody"></tbody></table></div>
          </div>`;

        const paint = () => {
          const rows = rowsFor(all);
          root.querySelector('#dBody').innerHTML = rows.map(d => {
            const party = byId(K.party, d[K.partyKey]);
            const total = d.totals ? docTotals(d).total : invoiceTotal(d);
            const bt = cfg.kind === 'salesOrder' ? billingTotals(soBilling(d)) : cfg.kind === 'purchaseOrder' ? billingTotals(poBilling(d)) : null;
            return `<tr>
              <td><div class="cell-main">${esc(d.number)}</div>
                ${d.salesOrderNo ? `<div class="cell-sub">Against ${esc(d.salesOrderNo)}</div>` : ''}
                ${d.purchaseOrderNo ? `<div class="cell-sub">Against ${esc(d.purchaseOrderNo)}</div>` : ''}
                ${bt ? `<div class="cell-sub">Billed ${qtyFmt(bt.billed)} of ${qtyFmt(bt.ordered)}</div>` : ''}</td>
              <td>${esc(party ? party.name : '—')}<div class="cell-sub">${esc(party ? party.city || '' : '')}</div></td>
              <td>${fmtDate(d.date)}</td>
              <td class="num">${money(total)}</td>
              <td>${badge(d.status)}
                ${cfg.kind === 'salesInvoice' && d.status !== 'Cancelled' ? `<div class="cell-sub">${money(allocatedTo('receipt', d.id))} received</div>` : ''}
                ${cfg.kind === 'purchaseInvoice' && d.status !== 'Cancelled' ? `<div class="cell-sub">${money(allocatedTo('payment', d.id))} paid</div>` : ''}</td>
              <td><div class="row-actions">
                <button class="btn btn-ghost btn-sm" data-open="${d.id}">Open</button>
                <button class="btn btn-ghost btn-sm" data-print="${d.id}">Print</button>
                ${bt && bt.balance > 0 && d.status !== 'Cancelled' ? `<button class="btn btn-ghost btn-sm" data-bill="${d.id}">Invoice</button>` : ''}
                <button class="btn btn-danger btn-sm" data-del="${d.id}">Delete</button>
              </div></td>
            </tr>`;
          }).join('') || `<tr><td colspan="6">${UI.empty(`No ${cfg.title.toLowerCase()} found`, cfg.empty)}</td></tr>`;
        };
        paint();

        root.querySelector('#dSearch').addEventListener('input', debounce(e => { q = e.target.value; paint(); }, 120));
        root.querySelector('#dStatus').addEventListener('change', e => { statusFilter = e.target.value; paint(); });
        root.querySelector('[data-new]').addEventListener('click', () => {
          const firstParty = (db[K.party] || [])[0];
          if (!firstParty) { UI.toast(`Add a ${K.partyLabel.toLowerCase()} first.`, 'bad'); App.go(K.party); return; }
          const firstItem = (db.items || [])[0];
          DocEditor.open({
            kind: cfg.kind,
            doc: {
              number: nextNumber(K.numKind), date: todayISO(), dueDate: addDays(todayISO(), 30),
              [K.partyKey]: firstParty.id, taxType: taxModeFor(firstParty.state),
              warehouseId: (db.warehouses.find(w => w.status !== 'Inactive') || {}).id || '',
              status: cfg.kind === 'salesInvoice' || cfg.kind === 'purchaseInvoice' ? 'Submitted' : 'Draft',
              paymentTerms: '30 Days', notes: 'Prices are subject to availability and taxes as applicable.',
              lines: firstItem ? [{ lid: 'L1', itemId: firstItem.id, code: firstItem.code, desc: firstItem.desc, uom: firstItem.uom, hsn: firstItem.hsn, qty: 1, rate: num(firstItem.rate), discount: 0, cgst: num(firstItem.cgst), sgst: num(firstItem.sgst), igst: num(firstItem.igst) }] : []
            }
          });
        });
        const exp = root.querySelector('[data-export]');
        exp.addEventListener('click', () => {
          const rows = rowsFor(all);
          if (!rows.length) { UI.toast('Nothing to export.', 'bad'); return; }
          downloadCSV(`${cfg.kind}-${todayISO()}.csv`, ['Number', 'Date', 'Party', 'Tax mode', 'Status', 'Total'],
            rows.map(d => [d.number, d.date, nameOf(K.party, d[K.partyKey]), d.taxType, d.status, docTotals(d).total]));
        });
        root.querySelector('#dBody').addEventListener('click', async e => {
          const btn = e.target.closest('button');
          if (!btn) return;
          const id = btn.dataset.open || btn.dataset.print || btn.dataset.del || btn.dataset.bill;
          const d = (db[K.coll] || []).find(x => x.id === id);
          if (!d) return;
          if (btn.dataset.open) {
            const copy = JSON.parse(JSON.stringify(d));
            if (cfg.kind === 'salesInvoice' && d.salesOrderId) {
              const so = byId('salesOrders', d.salesOrderId);
              if (so) {
                const bill = soBilling(so, d.id);
                copy.lines.forEach(l => {
                  const b = bill.find(x => x.lid === l.soLineId);
                  if (b) l._maxQty = r4(b.balance + num(l.qty));
                });
              }
            }
            if (cfg.kind === 'purchaseInvoice' && d.purchaseOrderId) {
              const po = byId('purchaseOrders', d.purchaseOrderId);
              if (po) {
                const bill = poBilling(po, d.id);
                copy.lines.forEach(l => {
                  const b = bill.find(x => x.lid === l.poLineId);
                  if (b) l._maxQty = r4(b.balance + num(l.qty));
                });
              }
            }
            DocEditor.open({ kind: cfg.kind, doc: copy });
          }
          if (btn.dataset.print) printDocument(cfg.kind === 'quotation' ? 'quotation' : cfg.kind, d);
          if (btn.dataset.bill) docListPage.billOrder(cfg.kind, d);
          if (btn.dataset.del) {
            const deps = db.salesInvoices.filter(i => i.salesOrderId === id).length + db.purchaseInvoices.filter(i => i.purchaseOrderId === id).length;
            if (deps) { UI.toast('Invoices exist against this order. Delete those first.', 'bad'); return; }
            if (K.settle && allocatedTo(K.settle, id) > 0) { UI.toast('Payments are applied to this invoice. Remove them first.', 'bad'); return; }
            if (!(await UI.confirm(`Delete ${d.number}? This cannot be undone.`, { confirmLabel: 'Delete' }))) return;
            db[K.coll] = db[K.coll].filter(x => x.id !== id);
            if (cfg.kind === 'salesInvoice' && d.salesOrderId) {
              const so = byId('salesOrders', d.salesOrderId);
              if (so) { const bt = billingTotals(soBilling(so)); so.status = bt.billed <= 0 ? 'Confirmed' : bt.balance <= 0 ? 'Completed' : 'Partially Invoiced'; }
            }
            if (cfg.kind === 'purchaseInvoice' && d.purchaseOrderId) {
              const po = byId('purchaseOrders', d.purchaseOrderId);
              if (po) { const bt = billingTotals(poBilling(po)); po.status = bt.billed <= 0 ? 'Confirmed' : bt.balance <= 0 ? 'Completed' : 'Partially Invoiced'; }
            }
            Audit.log('DELETE', K.title, d.number, '');
            save(); draw(); UI.toast('Deleted.');
          }
        });
      };
      draw();
    }
  });
}

/* convert an order into an invoice, pre-filled with the unbilled balance */
docListPage.billOrder = function (kind, order) {
  const isSales = kind === 'salesOrder';
  const K = DOC_KINDS[isSales ? 'salesInvoice' : 'purchaseInvoice'];
  const billing = isSales ? soBilling(order) : poBilling(order);
  const open = billing.filter(b => b.balance > 0);
  if (!open.length) { UI.toast('This order is fully invoiced.', 'bad'); return; }
  const party = byId(isSales ? 'customers' : 'suppliers', isSales ? order.customerId : order.supplierId);
  const lines = order.lines.filter(l => open.some(b => b.lid === l.lid)).map(l => {
    const b = billing.find(x => x.lid === l.lid);
    return {
      lid: 'L' + (order.lines.indexOf(l) + 1),
      [isSales ? 'soLineId' : 'poLineId']: l.lid,
      itemId: l.itemId, code: l.code, desc: l.desc, uom: l.uom, hsn: l.hsn,
      qty: b.balance, rate: num(l.rate), discount: num(l.discount),
      cgst: num(l.cgst), sgst: num(l.sgst), igst: num(l.igst), _maxQty: b.balance
    };
  });
  DocEditor.open({
    kind: isSales ? 'salesInvoice' : 'purchaseInvoice',
    doc: {
      number: nextNumber(K.numKind), date: todayISO(), dueDate: addDays(todayISO(), 30),
      [isSales ? 'customerId' : 'supplierId']: isSales ? order.customerId : order.supplierId,
      salesOrderId: isSales ? order.id : undefined, salesOrderNo: isSales ? order.number : undefined,
      purchaseOrderId: isSales ? undefined : order.id, purchaseOrderNo: isSales ? undefined : order.number,
      taxType: order.taxType, warehouseId: order.warehouseId, status: 'Submitted',
      paymentTerms: order.paymentTerms || '30 Days',
      notes: isSales ? 'Invoice raised against ' + order.number + '.' : 'Bill received against ' + order.number + '.',
      lines
    }
  });
};

/* ---------------- pages ---------------- */
docListPage({ id: 'quotations', kind: 'quotation', title: 'Quotations', subtitle: 'Send prices to customers and convert accepted quotes into orders.', empty: 'Create your first quotation.' });
docListPage({ id: 'salesorders', kind: 'salesOrder', title: 'Sales Orders', subtitle: 'Confirmed customer orders with live tracking of how much has been invoiced.', empty: 'Create your first sales order.' });
docListPage({ id: 'salesinvoices', kind: 'salesInvoice', title: 'Sales Invoices', subtitle: 'Tax invoices that post to receivables, stock and GST automatically.', empty: 'Raise your first sales invoice.' });


