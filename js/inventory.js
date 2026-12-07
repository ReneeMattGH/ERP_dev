/* ============================================================
   Trade Flow ERP — inventory & manufacturing
   ============================================================ */
'use strict';

/* ---------------- stock report ---------------- */
App.register('stockreport', {
  title: 'Stock Report',
  render(root) {
    let from = fyStartISO(), to = todayISO(), wh = '', q = '', filter = 'all';

    const draw = () => {
      const map = stockCompute(from, to, { warehouseId: wh });
      const om = orderBalanceMaps();
      let rows = Object.values(map).map(s => Object.assign({}, s, {
        reserved: om.res[s.item.id] || 0, onOrder: om.ord[s.item.id] || 0,
        available: r4(s.qty - (om.res[s.item.id] || 0))
      }));
      const totalValue = r2(rows.reduce((a, r) => a + r.value, 0));
      const low = rows.filter(r => num(r.item.reorder) > 0 && r.qty <= num(r.item.reorder));
      const out = rows.filter(r => r.qty <= 0);

      if (filter === 'low') rows = rows.filter(r => num(r.item.reorder) > 0 && r.qty <= num(r.item.reorder));
      if (filter === 'out') rows = rows.filter(r => r.qty <= 0);
      if (filter === 'moved') rows = rows.filter(r => r.moved);
      if (q) { const t = norm(q); rows = rows.filter(r => [r.item.code, r.item.desc, r.item.brand, r.item.hsn].join(' ').toLowerCase().includes(t)); }
      rows.sort((a, b) => String(a.item.code).localeCompare(String(b.item.code)));

      root.innerHTML = `${head('Stock Report', 'Opening + purchases − sales ± adjustments = closing, valued at weighted average cost.', '<button class="btn btn-ghost" data-export>Export CSV</button>')}
        <div class="cols-4" style="margin-bottom:16px">
          ${stat('Stock value', money0(totalValue), 'at average cost')}
          ${stat('Items tracked', rows.length, 'in this view')}
          ${stat('Low stock', low.length, 'at or below reorder level', low.length ? 'v-warn' : '')}
          ${stat('Out of stock', out.length, 'zero or negative', out.length ? 'v-bad' : '')}
        </div>
        <div class="card">
          <div class="filter-bar" style="margin-bottom:12px">
            <label class="field" style="margin:0"><span>From</span><input id="stFrom" type="date" value="${from}"/></label>
            <label class="field" style="margin:0"><span>As on</span><input id="stTo" type="date" value="${to}"/></label>
            <label class="field" style="margin:0"><span>Warehouse</span><select id="stWh"><option value="">All warehouses</option>${db.warehouses.map(w => `<option value="${w.id}" ${w.id === wh ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label>
            <label class="field" style="margin:0"><span>Show</span><select id="stFilter">${[['all', 'All items'], ['low', 'Low stock only'], ['out', 'Out of stock'], ['moved', 'Moved in period']].map(o => `<option value="${o[0]}" ${filter === o[0] ? 'selected' : ''}>${o[1]}</option>`).join('')}</select></label>
            <label class="field" style="margin:0"><span>Search</span><input id="stSearch" value="${esc(q)}" placeholder="Code, description…"/></label>
          </div>
          <div class="table-wrap"><table>
            <thead><tr><th>Item</th><th class="num">Opening</th><th class="num">Purchased</th><th class="num">Sold</th><th class="num">Adjusted</th>
              <th class="num">Closing</th><th class="num">Avg cost</th><th class="num">Value</th><th class="num">Reserved</th><th class="num">Available</th><th>Status</th></tr></thead>
            <tbody>${rows.map(r => {
              const st = stockStatus(r.qty, r.item.reorder);
              return `<tr>
                <td><div class="cell-main">${esc(r.item.code)}</div><div class="cell-sub">${esc(r.item.desc)}</div></td>
                <td class="num">${qtyFmt(r.open)}</td>
                <td class="num">${qtyFmt(r.in) || '—'}</td>
                <td class="num">${qtyFmt(r.out) || '—'}</td>
                <td class="num">${r.adj ? qtyFmt(r.adj) : '—'}</td>
                <td class="num"><b>${qtyFmt(r.qty)}</b></td>
                <td class="num">${r.avg ? money(r.avg) : '—'}</td>
                <td class="num">${money(r.value)}</td>
                <td class="num">${r.reserved ? qtyFmt(r.reserved) : '—'}</td>
                <td class="num">${qtyFmt(r.available)}</td>
                <td><span class="badge ${st[1]}">${st[0]}</span></td></tr>`;
            }).join('') || `<tr><td colspan="11">${UI.empty('No stock movements', 'Create items and invoices, or record opening stock.')}</td></tr>`}</tbody>
          </table></div>
        </div>`;

      root.querySelector('#stFrom').addEventListener('change', e => { from = e.target.value; draw(); });
      root.querySelector('#stTo').addEventListener('change', e => { to = e.target.value; draw(); });
      root.querySelector('#stWh').addEventListener('change', e => { wh = e.target.value; draw(); });
      root.querySelector('#stFilter').addEventListener('change', e => { filter = e.target.value; draw(); });
      root.querySelector('#stSearch').addEventListener('input', debounce(e => { q = e.target.value; draw(); }, 150));
      root.querySelector('[data-export]').addEventListener('click', () => {
        if (!rows.length) { UI.toast('Nothing to export.', 'bad'); return; }
        downloadCSV(`stock-report-${to}.csv`, ['Code', 'Item', 'UOM', 'Opening', 'Purchased', 'Sold', 'Adjusted', 'Closing', 'Avg cost', 'Value', 'Reserved', 'Available'],
          rows.map(r => [r.item.code, r.item.desc, r.item.uom, r.open, r.in, r.out, r.adj, r.qty, r2(r.avg), r.value, r.reserved, r.available]));
      });
    };
    draw();
  }
});

/* ---------------- stock ledger ---------------- */
App.register('stockledger', {
  title: 'Stock Ledger',
  render(root) {
    let itemId = (db.items[0] || {}).id || '';
    let wh = '', from = fyStartISO(), to = todayISO();

    const draw = () => {
      const item = byId('items', itemId);
      const mv = stockMovements().filter(m => (!itemId || m.itemId === itemId) && (!wh || m.warehouseId === wh) && m.date <= to);
      let bal = 0;
      mv.filter(m => m.date < from).forEach(m => { bal = r4(bal + m.qIn - m.qOut); });
      const opening = bal;
      let tin = 0, tout = 0;
      const rows = [];
      mv.filter(m => m.date >= from).forEach(m => {
        bal = r4(bal + m.qIn - m.qOut); tin += m.qIn; tout += m.qOut;
        rows.push({ ...m, bal });
      });
      const st = stockCompute('', '9999-12-31', { itemId, warehouseId: wh })[itemId];

      root.innerHTML = `${head('Stock Ledger', 'Every movement for one item with a running balance.', '<button class="btn btn-ghost" data-export>Export CSV</button>')}
        <div class="card">
          <div class="filter-bar" style="margin-bottom:12px">
            <label class="field" style="margin:0"><span>Item</span><select id="slItem">${db.items.map(i => `<option value="${i.id}" ${i.id === itemId ? 'selected' : ''}>${esc(i.code)} — ${esc(i.desc)}</option>`).join('')}</select></label>
            <label class="field" style="margin:0"><span>Warehouse</span><select id="slWh"><option value="">All warehouses</option>${db.warehouses.map(w => `<option value="${w.id}" ${w.id === wh ? 'selected' : ''}>${esc(w.name)}</option>`).join('')}</select></label>
            <label class="field" style="margin:0"><span>From</span><input id="slFrom" type="date" value="${from}"/></label>
            <label class="field" style="margin:0"><span>To</span><input id="slTo" type="date" value="${to}"/></label>
          </div>
          ${item ? `<div class="cols-4" style="margin-bottom:14px">
            ${stat('Opening', qtyFmt(opening), fmtDate(from))}
            ${stat('Total in', qtyFmt(tin), 'purchases & additions')}
            ${stat('Total out', qtyFmt(tout), 'sales & reductions')}
            ${stat('Closing', qtyFmt(bal), st ? money(st.value) + ' at cost' : '')}
          </div>` : ''}
          <div class="table-wrap"><table>
            <thead><tr><th>Date</th><th>Type</th><th>Reference</th><th>Party / note</th><th class="num">In</th><th class="num">Out</th><th class="num">Balance</th><th class="num">Rate</th></tr></thead>
            <tbody>
              <tr style="background:#fafbfd"><td colspan="6"><b>Balance brought forward</b></td><td class="num"><b>${qtyFmt(opening)}</b></td><td></td></tr>
              ${rows.map(m => `<tr>
                <td>${fmtDate(m.date)}</td><td>${esc(m.type)}</td><td class="cell-sub">${esc(m.ref || '')}</td>
                <td class="cell-sub">${esc(m.party || '')}</td>
                <td class="num">${m.qIn ? qtyFmt(m.qIn) : '—'}</td>
                <td class="num">${m.qOut ? qtyFmt(m.qOut) : '—'}</td>
                <td class="num"><b>${qtyFmt(m.bal)}</b></td>
                <td class="num">${m.rate ? money(m.rate) : '—'}</td></tr>`).join('') || `<tr><td colspan="8">${UI.empty('No movements in this period')}</td></tr>`}
              <tr style="background:#fafbfd"><td colspan="4"><b>Closing balance</b></td><td class="num"><b>${qtyFmt(tin)}</b></td><td class="num"><b>${qtyFmt(tout)}</b></td><td class="num"><b>${qtyFmt(bal)}</b></td><td></td></tr>
            </tbody></table></div>
        </div>`;

      root.querySelector('#slItem').addEventListener('change', e => { itemId = e.target.value; draw(); });
      root.querySelector('#slWh').addEventListener('change', e => { wh = e.target.value; draw(); });
      root.querySelector('#slFrom').addEventListener('change', e => { from = e.target.value; draw(); });
      root.querySelector('#slTo').addEventListener('change', e => { to = e.target.value; draw(); });
      root.querySelector('[data-export]').addEventListener('click', () => {
        if (!item) { UI.toast('Select an item first.', 'bad'); return; }
        downloadCSV(`stock-ledger-${item.code}-${to}.csv`, ['Date', 'Type', 'Reference', 'Party', 'In', 'Out', 'Balance', 'Rate'],
          [['', 'Opening', '', '', '', '', opening, ''], ...rows.map(m => [m.date, m.type, m.ref, m.party, m.qIn, m.qOut, m.bal, m.rate]), ['', 'Closing', '', '', tin, tout, bal, '']]);
      });
    };
    draw();
  }
});

/* ---------------- opening stock / adjustments ---------------- */
App.register('stockadjustments', {
  title: 'Opening Stock & Adjustments',
  render(root) {
    const draw = () => {
      const rows = (db.stockAdjustments || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
      root.innerHTML = `${head('Opening Stock & Adjustments', 'Set opening balances and correct stock for damage, returns or count differences. Purchases and sales post automatically.', '<button class="btn btn-primary" data-new>New stock entry</button>')}
        <div class="card" style="padding:0;overflow:hidden">
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Date</th><th>Item</th><th>Warehouse</th><th>Type</th><th class="num">Qty</th><th class="num">Unit cost</th><th>Note</th><th class="num">Actions</th></tr></thead>
            <tbody>${rows.map(a => {
              const it = byId('items', a.itemId);
              const out = a.type === 'Decrease';
              return `<tr>
                <td>${fmtDate(a.date)}</td>
                <td><div class="cell-main">${esc(it ? it.code : '—')}</div><div class="cell-sub">${esc(it ? it.desc : '')}</div></td>
                <td>${esc(nameOf('warehouses', a.warehouseId) || '—')}</td>
                <td>${badge(a.type === 'Opening' ? 'Opening' : out ? 'Decrease' : 'Increase')}</td>
                <td class="num" style="color:${out ? 'var(--bad)' : 'var(--ok)'}"><b>${out ? '−' : '+'}${qtyFmt(a.qty)}</b></td>
                <td class="num">${!out && a.rate ? money(a.rate) : '—'}</td>
                <td class="cell-sub">${esc(a.reason || '')}</td>
                <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-edit="${a.id}">Edit</button><button class="btn btn-danger btn-sm" data-del="${a.id}">Delete</button></div></td></tr>`;
            }).join('') || `<tr><td colspan="8">${UI.empty('No stock entries yet', 'Use “New stock entry” to record opening stock.')}</td></tr>`}</tbody></table></div>
        </div>`;

      const form = (a) => {
        UI.openModal({
          title: a ? 'Edit stock entry' : 'New stock entry',
          submitLabel: a ? 'Save entry' : 'Post entry',
          body: `${F.row(F.select('type', 'Entry type', a ? a.type : 'Opening', [{ value: 'Opening', label: 'Opening stock' }, { value: 'Increase', label: 'Increase (found / returned)' }, { value: 'Decrease', label: 'Decrease (damage / loss)' }]) +
            F.input('date', 'Date', a ? a.date : todayISO(), { type: 'date', req: true }))}
            ${F.select('itemId', 'Item', a ? a.itemId : ((db.items[0] || {}).id || ''), db.items.map(i => ({ value: i.id, label: `${i.code} — ${i.desc}` })), { req: true, blank: '— Select item —' })}
            ${F.row(F.select('warehouseId', 'Warehouse', a ? a.warehouseId : ((db.warehouses[0] || {}).id || ''), db.warehouses.map(w => ({ value: w.id, label: w.name })), { req: true, blank: '— Select —' }) +
              F.input('qty', 'Quantity', a ? a.qty : '', { type: 'number', step: 'any', min: 0, req: true }))}
            ${F.row(F.input('rate', 'Unit cost (₹, excl. GST)', a ? a.rate : '', { type: 'number', step: '0.01', min: 0 }) + F.input('reason', 'Reason / note', a ? a.reason : '', { placeholder: 'Opening balance, damaged in handling…' }))}
            <div class="pill-note">Unit cost is used for weighted-average valuation. Decreases are valued at the prevailing average cost.</div>`,
          onSubmit(f) {
            const itemId = v(f, 'itemId'), type = v(f, 'type'), qty = nv(f, 'qty');
            if (!itemId) throw new Error('Select an item.');
            if (qty <= 0) throw new Error('Quantity must be greater than zero.');
            const obj = {
              date: v(f, 'date') || todayISO(), itemId, type,
              warehouseId: v(f, 'warehouseId'), qty,
              rate: type === 'Decrease' ? 0 : nv(f, 'rate'),
              reason: v(f, 'reason') || (type === 'Opening' ? 'Opening stock' : type === 'Decrease' ? 'Stock decrease' : 'Stock increase')
            };
            if (a) Object.assign(a, obj);
            else db.stockAdjustments.push({ id: uid('ADJ'), ...obj });
            Audit.log(a ? 'UPDATE' : 'CREATE', 'Stock entry', (byId('items', itemId) || {}).code, type + ' ' + qty);
            save(); draw(); UI.toast('Stock entry saved.', 'ok');
          }
        });
      };

      root.querySelector('[data-new]').addEventListener('click', () => {
        if (!db.items.length) { UI.toast('Add an item first.', 'bad'); return; }
        form(null);
      });
      root.querySelector('tbody').addEventListener('click', async e => {
        const ed = e.target.closest('[data-edit]'), dl = e.target.closest('[data-del]');
        if (ed) form(db.stockAdjustments.find(x => x.id === ed.dataset.edit));
        if (dl) {
          const a = db.stockAdjustments.find(x => x.id === dl.dataset.del);
          if (!a) return;
          if (!(await UI.confirm('Delete this stock entry?', { confirmLabel: 'Delete' }))) return;
          db.stockAdjustments = db.stockAdjustments.filter(x => x.id !== a.id);
          save(); draw(); UI.toast('Entry deleted.');
        }
      });
    };
    draw();
  }
});

/* ---------------- BOM master ---------------- */
App.register('boms', {
  title: 'BOM Master',
  render(root) {
    const draw = () => {
      root.innerHTML = `${head('BOM Master', 'Bill of materials: the components and quantities needed to make one batch of a finished item.', '<button class="btn btn-primary" data-new>New BOM</button>')}
        <div class="card" style="padding:0;overflow:hidden">
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>BOM</th><th>Finished item</th><th class="num">Batch qty</th><th>Components</th><th class="num">Actions</th></tr></thead>
            <tbody>${db.boms.map(b => {
              const fi = byId('items', b.finishedItemId) || {};
              return `<tr><td><b>${esc(b.number)}</b><div class="cell-sub">${esc(b.status || 'Active')}</div></td>
                <td><div class="cell-main">${esc(fi.code || '')}</div><div class="cell-sub">${esc(fi.desc || '')}</div></td>
                <td class="num">${qtyFmt(b.qty)}</td>
                <td class="cell-sub">${(b.lines || []).map(l => { const it = byId('items', l.itemId) || {}; return `${esc(it.code || '')} × ${qtyFmt(l.qty)}`; }).join('<br/>') || '—'}</td>
                <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-edit="${b.id}">Edit</button><button class="btn btn-danger btn-sm" data-del="${b.id}">Delete</button></div></td></tr>`;
            }).join('') || `<tr><td colspan="5">${UI.empty('No bills of materials', 'Create a BOM to run work orders and production.')}</td></tr>`}</tbody></table></div>
        </div>`;

      const openForm = (b) => {
        const lineRow = (l, i) => `<tr data-bomrow>
          <td><select data-item>${db.items.map(it => `<option value="${it.id}" ${l && l.itemId === it.id ? 'selected' : ''}>${esc(it.code)} — ${esc(it.desc)}</option>`).join('')}</select></td>
          <td><input data-qty type="number" step="any" min="0" value="${l ? l.qty : 1}"/></td>
          <td><button type="button" class="btn btn-danger btn-sm" data-rowremove>×</button></td></tr>`;
        const body = `${F.row(F.input('number', 'BOM number', b ? b.number : nextNumber('bom'), { req: true }) +
          F.select('finishedItemId', 'Finished item', b ? b.finishedItemId : ((db.items[0] || {}).id || ''), db.items.map(i => ({ value: i.id, label: `${i.code} — ${i.desc}` })), { req: true }))}
          ${F.row(F.input('qty', 'Batch quantity', b ? b.qty : 1, { type: 'number', step: 'any', min: 0, req: true }) +
            F.select('status', 'Status', b ? b.status : 'Active', ['Active', 'Inactive']))}
          <div class="card-head" style="margin:14px 0 8px"><h3>Components</h3><button type="button" class="btn btn-ghost btn-sm" id="addComp">+ Add component</button></div>
          <div class="table-wrap"><table><thead><tr><th>Component</th><th style="width:120px">Qty per batch</th><th></th></tr></thead>
            <tbody id="bomRows">${(b && b.lines.length ? b.lines : [null]).map(lineRow).join('')}</tbody></table></div>`;
        UI.openModal({
          title: b ? 'Edit BOM' : 'New BOM', wide: true, submitLabel: 'Save BOM', body,
          onMount(m) {
            m.querySelector('#addComp').addEventListener('click', () => {
              m.querySelector('#bomRows').insertAdjacentHTML('beforeend', lineRow(null));
            });
            m.querySelector('#bomRows').addEventListener('click', e => {
              const rm = e.target.closest('[data-rowremove]');
              if (rm) { const rows = m.querySelectorAll('[data-bomrow]'); if (rows.length > 1) rm.closest('tr').remove(); }
            });
          },
          onSubmit(f, m) {
            const lines = [...m.querySelectorAll('[data-bomrow]')].map(tr => ({
              itemId: tr.querySelector('[data-item]').value, qty: num(tr.querySelector('[data-qty]').value)
            })).filter(l => l.itemId && l.qty > 0);
            if (!v(f, 'finishedItemId')) throw new Error('Select the finished item.');
            if (!lines.length) throw new Error('Add at least one component with a quantity.');
            if (lines.some(l => l.itemId === v(f, 'finishedItemId'))) throw new Error('The finished item cannot also be a component.');
            const obj = { number: v(f, 'number'), finishedItemId: v(f, 'finishedItemId'), qty: nv(f, 'qty') || 1, status: v(f, 'status'), lines };
            if (b) Object.assign(b, obj);
            else db.boms.push({ id: uid('BOM'), ...obj });
            Audit.log(b ? 'UPDATE' : 'CREATE', 'BOM', obj.number, lines.length + ' components');
            save(); draw(); UI.toast('BOM saved.', 'ok');
          }
        });
      };

      root.querySelector('[data-new]').addEventListener('click', () => {
        if (!db.items.length) { UI.toast('Add items first.', 'bad'); return; }
        openForm(null);
      });
      root.querySelector('tbody').addEventListener('click', async e => {
        const ed = e.target.closest('[data-edit]'), dl = e.target.closest('[data-del]');
        if (ed) openForm(byId('boms', ed.dataset.edit));
        if (dl) {
          const b = byId('boms', dl.dataset.del);
          if (db.workOrders.some(w => w.bomId === b.id)) { UI.toast('This BOM is used by a work order.', 'bad'); return; }
          if (!(await UI.confirm('Delete this BOM?', { confirmLabel: 'Delete' }))) return;
          db.boms = db.boms.filter(x => x.id !== b.id); save(); draw();
        }
      });
    };
    draw();
  }
});

/* ---------------- work orders ---------------- */
App.register('workorders', {
  title: 'Work Orders',
  render(root) {
    const draw = () => {
      root.innerHTML = `${head('Work Orders', 'Authorise production of a finished item using a BOM.', '<button class="btn btn-primary" data-new>New work order</button>')}
        <div class="card" style="padding:0;overflow:hidden">
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Work order</th><th>Finished item</th><th class="num">Qty</th><th>Warehouse</th><th>BOM</th><th>Status</th><th class="num">Actions</th></tr></thead>
            <tbody>${db.workOrders.slice().reverse().map(w => {
              const it = byId('items', w.finishedItemId) || {};
              return `<tr><td><div class="cell-main">${esc(w.number)}</div><div class="cell-sub">${fmtDate(w.date)}</div></td>
                <td>${esc(it.code || '')} — ${esc(it.desc || '')}</td>
                <td class="num">${qtyFmt(w.qty)}</td>
                <td>${esc(nameOf('warehouses', w.warehouseId) || '—')}</td>
                <td class="cell-sub">${esc(nameOf('boms', w.bomId, 'number') || '—')}</td>
                <td>${badge(w.status)}</td>
                <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-edit="${w.id}">Edit</button><button class="btn btn-danger btn-sm" data-del="${w.id}">Delete</button></div></td></tr>`;
            }).join('') || `<tr><td colspan="7">${UI.empty('No work orders', 'Create a BOM first, then raise a work order.')}</td></tr>`}</tbody></table></div>
        </div>`;

      const openForm = (w) => {
        UI.openModal({
          title: w ? 'Edit work order' : 'New work order',
          submitLabel: 'Save work order',
          body: `${F.row(F.input('number', 'Work order no.', w ? w.number : nextNumber('workOrder'), { req: true }) +
            F.input('date', 'Date', w ? w.date : todayISO(), { type: 'date', req: true }))}
            ${F.select('bomId', 'BOM', w ? w.bomId : ((db.boms[0] || {}).id || ''), db.boms.filter(b => b.status !== 'Inactive').map(b => {
              const fi = byId('items', b.finishedItemId) || {};
              return { value: b.id, label: `${b.number} — ${fi.code || ''}` };
            }), { req: true, blank: '— Select BOM —' })}
            ${F.row(F.input('qty', 'Quantity to produce', w ? w.qty : 1, { type: 'number', step: 'any', min: 0, req: true }) +
              F.select('warehouseId', 'Warehouse', w ? w.warehouseId : ((db.warehouses[0] || {}).id || ''), db.warehouses.map(x => ({ value: x.id, label: x.name })), { req: true, blank: '— Select —' }))}
            ${F.row(F.select('priority', 'Priority', w ? w.priority : 'Normal', ['Normal', 'High', 'Urgent']) +
              F.select('status', 'Status', w ? w.status : 'Released', ['Draft', 'Released', 'In Process', 'Completed', 'Cancelled']))}
            <div class="pill-note">Recording a production entry consumes the components and adds the finished goods to stock.</div>`,
          onSubmit(f) {
            const bom = byId('boms', v(f, 'bomId'));
            if (!bom) throw new Error('Select a BOM.');
            if (nv(f, 'qty') <= 0) throw new Error('Quantity must be greater than zero.');
            const obj = {
              number: v(f, 'number'), date: v(f, 'date'), bomId: bom.id, finishedItemId: bom.finishedItemId,
              qty: nv(f, 'qty'), warehouseId: v(f, 'warehouseId'), priority: v(f, 'priority'), status: v(f, 'status')
            };
            if (w) Object.assign(w, obj); else db.workOrders.push({ id: uid('WO'), ...obj });
            Audit.log(w ? 'UPDATE' : 'CREATE', 'Work order', obj.number, bom.number);
            save(); draw(); UI.toast('Work order saved.', 'ok');
          }
        });
      };
      root.querySelector('[data-new]').addEventListener('click', () => {
        if (!db.boms.length) { UI.toast('Create a BOM first.', 'bad'); return; }
        openForm(null);
      });
      root.querySelector('tbody').addEventListener('click', async e => {
        const ed = e.target.closest('[data-edit]'), dl = e.target.closest('[data-del]');
        if (ed) openForm(byId('workOrders', ed.dataset.edit));
        if (dl) {
          const w = byId('workOrders', dl.dataset.del);
          if (db.productionEntries.some(x => x.workOrderId === w.id)) { UI.toast('Production has been recorded against this work order.', 'bad'); return; }
          if (!(await UI.confirm('Delete this work order?', { confirmLabel: 'Delete' }))) return;
          db.workOrders = db.workOrders.filter(x => x.id !== w.id); save(); draw();
        }
      });
    };
    draw();
  }
});

/* ---------------- production ---------------- */
App.register('production', {
  title: 'Production',
  render(root) {
    const draw = () => {
      const rows = db.productionEntries.slice().reverse();
      root.innerHTML = `${head('Production', 'Post completed production. Components are consumed and finished goods are added to stock.', '<button class="btn btn-primary" data-new>New production entry</button>')}
        <div class="card" style="padding:0;overflow:hidden">
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Entry</th><th>Work order</th><th>Finished item</th><th class="num">Produced</th><th class="num">Rejected</th><th>Warehouse</th><th>Status</th></tr></thead>
            <tbody>${rows.map(p => {
              const it = byId('items', p.finishedItemId) || {};
              return `<tr><td><div class="cell-main">${esc(p.number)}</div><div class="cell-sub">${fmtDate(p.date)}</div></td>
                <td>${esc(nameOf('workOrders', p.workOrderId, 'number') || '—')}</td>
                <td>${esc(it.code || '')} — ${esc(it.desc || '')}</td>
                <td class="num"><b>${qtyFmt(p.qty)}</b></td>
                <td class="num">${qtyFmt(p.rejected || 0)}</td>
                <td>${esc(nameOf('warehouses', p.warehouseId) || '—')}</td>
                <td>${badge(p.status || 'Posted')}</td></tr>`;
            }).join('') || `<tr><td colspan="7">${UI.empty('No production posted yet')}</td></tr>`}</tbody></table></div>
        </div>`;

      root.querySelector('[data-new]').addEventListener('click', () => {
        const wos = db.workOrders.filter(w => w.status !== 'Cancelled' && w.status !== 'Completed');
        if (!wos.length) { UI.toast('No open work orders. Create one first.', 'bad'); return; }
        UI.openModal({
          title: 'New production entry', wide: true, submitLabel: 'Post production',
          body: `${F.row(F.input('number', 'Entry no.', nextNumber('production'), { req: true }) + F.input('date', 'Date', todayISO(), { type: 'date', req: true }))}
            ${F.select('workOrderId', 'Work order', wos[0].id, wos.map(w => {
              const it = byId('items', w.finishedItemId) || {};
              return { value: w.id, label: `${w.number} — ${it.code || ''} (qty ${qtyFmt(w.qty)})` };
            }), { req: true })}
            ${F.row(F.input('qty', 'Quantity produced', 1, { type: 'number', step: 'any', min: 0, req: true }) +
              F.input('rejected', 'Rejected qty', 0, { type: 'number', step: 'any', min: 0 }))}
            ${F.select('warehouseId', 'Warehouse', (db.warehouses[0] || {}).id || '', db.warehouses.map(x => ({ value: x.id, label: x.name })), { req: true })}
            <div class="pill-note" id="prodPreview">Select a work order to see the components that will be consumed.</div>`,
          onMount(m) {
            const woSel = m.querySelector('[name=workOrderId]');
            const preview = m.querySelector('#prodPreview');
            const update = () => {
              const wo = byId('workOrders', woSel.value);
              const bom = wo ? byId('boms', wo.bomId) : null;
              if (!bom) { preview.textContent = 'No BOM linked.'; return; }
              const q = num(m.querySelector('[name=qty]').value) || 1;
              preview.innerHTML = '<b>Components used:</b><br/>' + bom.lines.map(l => {
                const it = byId('items', l.itemId) || {};
                return `${esc(it.code || '')} — ${qtyFmt(l.qty / bom.qty * q)} ${esc(it.uom || '')} · in stock ${qtyFmt(stockQty(l.itemId))}`;
              }).join('<br/>');
            };
            woSel.addEventListener('change', update);
            m.querySelector('[name=qty]').addEventListener('input', update);
            update();
          },
          onSubmit(f) {
            const wo = byId('workOrders', v(f, 'workOrderId'));
            if (!wo) throw new Error('Select a work order.');
            const qty = nv(f, 'qty');
            if (qty <= 0) throw new Error('Quantity must be greater than zero.');
            const produced = sum(db.productionEntries.filter(p => p.workOrderId === wo.id), p => p.qty);
            if (produced + qty > num(wo.qty) + 1e-6) throw new Error(`Only ${qtyFmt(num(wo.qty) - produced)} remains on this work order.`);
            const bom = byId('boms', wo.bomId);
            if (!bom) throw new Error('The work order has no BOM.');
            const wh = v(f, 'warehouseId') || wo.warehouseId;
            const date = v(f, 'date') || todayISO();
            const prodId = uid('PROD');
            bom.lines.forEach(l => {
              db.stockAdjustments.push({
                id: uid('ADJ'), date, itemId: l.itemId, warehouseId: wh, type: 'Decrease',
                qty: r4(l.qty / bom.qty * qty * (1 + num(l.scrap) / 100)), rate: 0,
                reason: 'Production consumption — ' + wo.number, productionId: prodId
              });
            });
            db.stockAdjustments.push({
              id: uid('ADJ'), date, itemId: wo.finishedItemId, warehouseId: wh, type: 'Increase',
              qty, rate: 0, reason: 'Production receipt — ' + wo.number, productionId: prodId
            });
            db.productionEntries.push({
              id: prodId, number: v(f, 'number'), date, workOrderId: wo.id, finishedItemId: wo.finishedItemId,
              qty, rejected: nv(f, 'rejected'), warehouseId: wh, status: 'Posted'
            });
            const totalProduced = sum(db.productionEntries.filter(p => p.workOrderId === wo.id), p => p.qty);
            wo.status = totalProduced >= num(wo.qty) ? 'Completed' : 'In Process';
            Audit.log('POST', 'Production', v(f, 'number'), wo.number + ' · ' + qty);
            save(); draw(); UI.toast('Production posted and stock updated.', 'ok');
          }
        });
      });
    };
    draw();
  }
});
