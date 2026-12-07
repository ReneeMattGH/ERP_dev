/* ============================================================
   Trade Flow ERP — receipts, payments, outstanding, ledgers
   ============================================================ */
'use strict';

const SIDE = {
  receipt: { title: 'Receipt', plural: 'Receipts', coll: 'receipts', party: 'customers', partyLabel: 'Customer', docColl: 'salesInvoices', docKey: 'customerId', prefix: 'RCT', settle: 'receipt' },
  payment: { title: 'Payment', plural: 'Payments', coll: 'payments', party: 'suppliers', partyLabel: 'Supplier', docColl: 'purchaseInvoices', docKey: 'supplierId', prefix: 'PAY', settle: 'payment' }
};

const Voucher = {
  open(side, existing, prefill) {
    const S = SIDE[side];
    const vch = existing ? JSON.parse(JSON.stringify(existing)) : {
      number: nextNumber(side === 'receipt' ? 'receipt' : 'payment'), date: todayISO(),
      partyId: (prefill && prefill.partyId) || '', accountId: (db.bankAccounts.find(a => a.type === 'Bank') || db.bankAccounts[0] || {}).id || '',
      mode: 'Bank Transfer', reference: '', amount: 0, notes: '', kind: side === 'payment' ? 'Supplier' : 'Customer', expenseHead: '', allocations: []
    };
    if (!existing && prefill && prefill.docId) {
      const docs = openDocs(side, prefill.partyId);
      const d = docs.find(x => x.id === prefill.docId);
      if (d) { vch.amount = d.balance; vch.allocations = [{ docId: d.id, amount: d.balance }]; }
    }
    const root = document.getElementById('modalRoot');
    root.hidden = false;
    const partyList = db[S.party] || [];
    const expense = vch.kind === 'Expense';

    root.innerHTML = `<div class="modal wide">
      <div class="modal-head"><h3>${existing ? 'Edit' : 'New'} ${S.title.toLowerCase()}</h3><button class="modal-close" data-close>&times;</button></div>
      <div class="modal-body">
        <div class="field-row" style="grid-template-columns:repeat(4,minmax(0,1fr))">
          ${F.input('number', 'Voucher no.', vch.number, { readonly: true })}
          ${F.input('date', 'Date', vch.date, { type: 'date' })}
          ${F.select('mode', 'Mode', vch.mode, ['Bank Transfer', 'Cash', 'UPI', 'Cheque', 'Card', 'Other'])}
          ${F.input('reference', 'Reference', vch.reference, { placeholder: 'UTR / cheque no.' })}
        </div>
        <div class="field-row">
          <label class="field" id="partyField"><span>${S.partyLabel} *</span>
            <select id="vParty"><option value="">— Select ${S.partyLabel.toLowerCase()} —</option>
            ${partyList.map(p => `<option value="${p.id}" ${p.id === vch.partyId ? 'selected' : ''}>${esc(p.code)} — ${esc(p.name)}</option>`).join('')}</select></label>
          <label class="field" id="headField" ${expense ? '' : 'hidden'}><span>Expense head *</span>
            <input id="vHead" value="${esc(vch.expenseHead || '')}" placeholder="Rent, salaries, freight…" list="expenseHeads"/>
            <datalist id="expenseHeads"><option>Rent</option><option>Salaries &amp; Wages</option><option>Electricity</option><option>Freight &amp; Transport</option><option>Telephone &amp; Internet</option><option>Office Expenses</option><option>Repairs &amp; Maintenance</option><option>Travel</option><option>Bank Charges</option><option>Professional Fees</option><option>Other Expenses</option></datalist></label>
          ${side === 'payment' ? F.select('kind', 'Payment for', vch.kind || 'Supplier', [{ value: 'Supplier', label: 'Supplier bill' }, { value: 'Expense', label: 'Operating expense' }]) : ''}
          ${F.select('accountId', 'Cash / bank account *', vch.accountId, db.bankAccounts.map(a => ({ value: a.id, label: a.name + ' (' + a.type + ')' })), { req: true })}
        </div>
        <div class="field-row">
          ${F.input('amount', 'Amount (₹) *', vch.amount, { type: 'number', step: '0.01', min: 0 })}
          ${F.input('notes', 'Notes', vch.notes)}
        </div>
        <div id="allocWrap">
          <div class="card-head" style="margin:14px 0 8px">
            <div><h3>Apply to ${side === 'receipt' ? 'sales invoices' : 'supplier bills'}</h3>
              <div class="muted">Anything not applied is held as an advance on the party account.</div></div>
            <button type="button" class="btn btn-ghost btn-sm" id="btnAuto">Auto-allocate oldest first</button>
          </div>
          <div class="table-wrap" style="max-height:240px"><table>
            <thead><tr><th>Document</th><th>Date</th><th>Due</th><th class="num">Total</th><th class="num">Balance</th><th class="num">Apply</th></tr></thead>
            <tbody id="allocBody"></tbody></table></div>
          <div class="muted" id="allocSummary" style="margin-top:8px"></div>
        </div>
      </div>
      <div class="modal-foot"><span class="muted" id="vHint" style="margin-right:auto"></span>
        <button class="btn btn-ghost" data-close>Cancel</button>
        <button class="btn btn-primary" data-save>Save ${S.title.toLowerCase()}</button></div>
    </div>`;

    const $ = s => root.querySelector(s);
    const close = () => { root.hidden = true; root.innerHTML = ''; };
    root.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
    let alloc = {};
    (vch.allocations || []).forEach(a => { alloc[a.docId] = a.amount; });

    const docs = () => {
      const pid = $('#vParty').value;
      if (!pid) return [];
      return openDocs(side, pid, null, vch.id).filter(d => d.balance > 0.005);
    };
    const paintAlloc = () => {
      const pid = $('#vParty').value;
      if (!pid) { $('#allocBody').innerHTML = `<tr><td colspan="6" class="muted" style="padding:14px">Select a ${S.partyLabel.toLowerCase()} to see open documents.</td></tr>`; paintSummary(); return; }
      const list = docs();
      Object.keys(alloc).forEach(k => { if (!list.some(d => d.id === k)) delete alloc[k]; });
      $('#allocBody').innerHTML = list.map(d => `<tr>
        <td>${d.kind === 'opening' ? '<i>Opening balance</i>' : '<b>' + esc(d.ref) + '</b>'}</td>
        <td>${fmtDate(d.date)}</td><td>${fmtDate(d.due)}</td>
        <td class="num">${money(d.total)}</td><td class="num"><b>${money(d.balance)}</b></td>
        <td><input data-alloc="${d.id}" type="number" step="0.01" min="0" max="${d.balance}" value="${alloc[d.id] ?? ''}" class="num" style="max-width:120px"/></td></tr>`).join('')
        || `<tr><td colspan="6" class="muted" style="padding:14px">No open documents — the whole amount will be an advance.</td></tr>`;
      paintSummary();
    };
    const paintSummary = () => {
      const amt = num($('[name=amount]').value);
      const applied = r2(sum(Object.values(alloc)));
      const left = r2(amt - applied);
      $('#allocSummary').innerHTML = `Amount <b>${money(amt)}</b> · applied <b>${money(applied)}</b> · ${left < 0 ? `<span style="color:var(--bad)">over-applied by ${money(-left)}</span>` : `advance <b>${money(left)}</b>`}`;
    };

    $('#vParty').addEventListener('change', () => { alloc = {}; paintAlloc(); });
    $('#allocBody').addEventListener('input', e => {
      const el = e.target.closest('[data-alloc]');
      if (!el) return;
      const d = docs().find(x => x.id === el.dataset.alloc);
      let val = num(el.value);
      if (d && val > d.balance) { val = d.balance; el.value = val; UI.toast(`Maximum for this document is ${money(d.balance)}.`, 'warn'); }
      if (val <= 0) delete alloc[el.dataset.alloc]; else alloc[el.dataset.alloc] = r2(val);
      paintSummary();
    });
    $('[name=amount]').addEventListener('input', paintSummary);
    $('#btnAuto').addEventListener('click', () => {
      let rest = num($('[name=amount]').value);
      if (rest <= 0) { UI.toast('Enter the amount first.', 'bad'); return; }
      alloc = {};
      docs().forEach(d => { if (rest <= 0) return; const a = Math.min(rest, d.balance); alloc[d.id] = r2(a); rest = r2(rest - a); });
      paintAlloc();
    });
    const kindSel = root.querySelector('[name=kind]');
    if (kindSel) kindSel.addEventListener('change', () => {
      const isExp = kindSel.value === 'Expense';
      $('#partyField').hidden = isExp;
      $('#headField').hidden = !isExp;
      $('#allocWrap').style.display = isExp ? 'none' : '';
    });
    if (expense) { $('#allocWrap').style.display = 'none'; }
    paintAlloc();

    root.querySelector('[data-save]').addEventListener('click', () => {
      try {
        const date = $('[name=date]').value;
        const amount = r2(num($('[name=amount]').value));
        const accountId = $('[name=accountId]').value;
        const kind = kindSel ? kindSel.value : 'Customer';
        const isExpense = side === 'payment' && kind === 'Expense';
        const partyId = isExpense ? '' : $('#vParty').value;
        const head = $('#vHead').value.trim();
        if (!date) throw new Error('Enter a date.');
        if (amount <= 0) throw new Error('Enter an amount greater than zero.');
        if (!accountId) throw new Error('Choose a cash or bank account.');
        if (!isExpense && !partyId) throw new Error(`Select a ${S.partyLabel.toLowerCase()}.`);
        if (isExpense && !head) throw new Error('Enter the expense head.');
        const allocations = isExpense ? [] : Object.keys(alloc).filter(k => alloc[k] > 0).map(k => ({ docId: k, amount: r2(alloc[k]) }));
        if (sum(allocations, a => a.amount) > amount + 0.005) throw new Error('Allocated amount is more than the voucher amount.');

        const obj = {
          number: $('[name=number]').value, date, amount, accountId, partyId,
          kind: isExpense ? 'Expense' : (side === 'receipt' ? 'Customer' : 'Supplier'),
          expenseHead: isExpense ? head : '',
          mode: $('[name=mode]').value, reference: $('[name=reference]') ? $('[name=reference]').value : '',
          notes: $('[name=notes]').value, allocations
        };
        if (existing) Object.assign(existing, obj);
        else db[S.coll].push({ id: uid(S.prefix), ...obj });
        const saved = db[S.coll].find(x => x.number === obj.number);
        const touched = new Set([...(existing ? existing.allocations || [] : []).map(a => a.docId), ...allocations.map(a => a.docId)]);
        touched.forEach(id => {
          const inv = (db[S.docColl] || []).find(x => x.id === id);
          if (inv) settledStatus(S.settle, inv);
        });
        Audit.log(existing ? 'UPDATE' : 'CREATE', S.title, obj.number, obj.kind + ' ' + money(amount));
        save(); close(); App.rerender(); UI.toast(`${S.title} saved.`, 'ok');
      } catch (err) { UI.toast(err.message, 'bad'); }
    });
  }
};
function newVoucher(side, prefill) { Voucher.open(side, null, prefill); }

/* ---------------- voucher list page ---------------- */
function voucherPage(side) {
  const S = SIDE[side];
  App.register(side === 'receipt' ? 'receipts' : 'payments', {
    title: S.plural,
    render(root) {
      let q = '';
      const draw = () => {
        const list = db[S.coll].slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number)));
        const rows = list.filter(x => {
          const party = byId(S.party, x.partyId);
          return !q || [x.number, party ? party.name : '', x.expenseHead, x.reference, x.mode].join(' ').toLowerCase().includes(norm(q));
        });
        const total = r2(sum(rows, x => x.amount));
        const unapplied = r2(sum(rows, x => num(x.amount) - sum(x.allocations || [], a => a.amount)));

        root.innerHTML = `${head(S.plural, side === 'receipt' ? 'Money received from customers, applied against invoices.' : 'Money paid to suppliers and for operating expenses.', `<button class="btn btn-ghost" data-export>Export CSV</button><button class="btn btn-primary" data-new>New ${S.title.toLowerCase()}</button>`)}
          <div class="cols-3" style="margin-bottom:16px">
            ${stat('Records', rows.length, 'in view')}
            ${stat('Total value', money0(total), 'including advances')}
            ${stat('Unapplied', money0(unapplied), 'held as advances', unapplied > 0 ? 'v-warn' : '')}
          </div>
          <div class="card">
            <div style="margin-bottom:12px;max-width:360px"><input id="vSearch" placeholder="Search voucher, party, reference…"/></div>
            <div class="table-wrap"><table>
              <thead><tr><th>Voucher</th><th>Party</th><th>Account</th><th>Mode / ref</th><th class="num">Amount</th><th class="num">Applied</th><th class="num">Advance</th><th class="num">Actions</th></tr></thead>
              <tbody>${rows.map(x => {
                const party = byId(S.party, x.partyId);
                const applied = r2(sum(x.allocations || [], a => a.amount));
                const adv = r2(num(x.amount) - applied);
                return `<tr>
                  <td><div class="cell-main">${esc(x.number)}</div><div class="cell-sub">${fmtDate(x.date)}</div></td>
                  <td>${x.kind === 'Expense' ? '<span class="badge warn">Expense</span> ' + esc(x.expenseHead || '') : esc(party ? party.name : '—')}</td>
                  <td>${esc(nameOf('bankAccounts', x.accountId) || '—')}</td>
                  <td>${esc(x.mode || '')}${x.reference ? `<div class="cell-sub">${esc(x.reference)}</div>` : ''}</td>
                  <td class="num"><b>${money(x.amount)}</b></td>
                  <td class="num">${x.kind === 'Expense' ? '—' : money(applied)}</td>
                  <td class="num">${x.kind === 'Expense' ? '—' : adv > 0.005 ? `<span style="color:var(--warn)">${money(adv)}</span>` : '—'}</td>
                  <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-open="${x.id}">Open</button><button class="btn btn-danger btn-sm" data-del="${x.id}">Delete</button></div></td></tr>`;
              }).join('') || `<tr><td colspan="8">${UI.empty(`No ${S.plural.toLowerCase()} yet`, 'Record one to keep your books up to date.')}</td></tr>`}</tbody></table></div>
          </div>`;

        root.querySelector('#vSearch').addEventListener('input', debounce(e => { q = e.target.value; draw(); }, 130));
        root.querySelector('[data-new]').addEventListener('click', () => {
          if (side === 'receipt' && !db.customers.length) { UI.toast('Add a customer first.', 'bad'); return; }
          if (side === 'payment' && !db.suppliers.length && !db.bankAccounts.length) { UI.toast('Set up accounts first.', 'bad'); return; }
          Voucher.open(side);
        });
        root.querySelector('[data-export]').addEventListener('click', () => {
          if (!rows.length) { UI.toast('Nothing to export.', 'bad'); return; }
          downloadCSV(`${side === 'receipt' ? 'receipts' : 'payments'}-${todayISO()}.csv`,
            ['Number', 'Date', 'Party', 'Account', 'Mode', 'Reference', 'Amount', 'Applied'],
            rows.map(x => [x.number, x.date, x.kind === 'Expense' ? 'Expense: ' + (x.expenseHead || '') : nameOf(S.party, x.partyId), nameOf('bankAccounts', x.accountId), x.mode, x.reference, x.amount, sum(x.allocations || [], a => a.amount)]));
        });
        root.querySelector('tbody').addEventListener('click', async e => {
          const op = e.target.closest('[data-open]'), dl = e.target.closest('[data-del]');
          if (op) Voucher.open(side, db[S.coll].find(x => x.id === op.dataset.open));
          if (dl) {
            const x = db[S.coll].find(y => y.id === dl.dataset.del);
            if (!x) return;
            if (!(await UI.confirm(`Delete ${x.number}? Allocated invoices will become outstanding again.`, { confirmLabel: 'Delete' }))) return;
            db[S.coll] = db[S.coll].filter(y => y.id !== x.id);
            (x.allocations || []).forEach(a => {
              const inv = db[S.docColl].find(i => i.id === a.docId);
              if (inv) settledStatus(S.settle, inv);
            });
            Audit.log('DELETE', S.title, x.number, '');
            save(); draw(); UI.toast('Deleted.');
          }
        });
      };
      draw();
    }
  });
}
voucherPage('receipt');
voucherPage('payment');

/* ---------------- outstanding & ageing ---------------- */
App.register('outstanding', {
  title: 'Outstanding & Ageing',
  render(root) {
    let side = 'receipt', view = 'party', asOn = todayISO(), q = '';
    const buckets = ['Not due', '1–30', '31–60', '61–90', '90+'];
    const bucketOf = d => d <= 0 ? 0 : d <= 30 ? 1 : d <= 60 ? 2 : d <= 90 ? 3 : 4;

    const draw = () => {
      const isRec = side === 'receipt';
      const parties = db[isRec ? 'customers' : 'suppliers'];
      const data = [];
      parties.forEach(p => {
        const docs = openDocs(side, p.id, asOn).filter(d => d.balance > 0.005);
        const adv = Math.max(0, partyAdvance(side, p.id, asOn));
        if (!docs.length && adv <= 0.005) return;
        if (q && !(p.code + ' ' + p.name).toLowerCase().includes(norm(q))) return;
        const b = [0, 0, 0, 0, 0];
        docs.forEach(d => { b[bucketOf(daysBetween(d.due || d.date, asOn))] += d.balance; });
        data.push({ party: p, docs, b, gross: r2(sum(b)), adv, net: r2(sum(b) - adv) });
      });
      data.sort((a, b) => String(a.party.name).localeCompare(String(b.party.name)));
      const bt = [0, 0, 0, 0, 0];
      data.forEach(x => x.b.forEach((v, i) => bt[i] += v));
      const gross = r2(sum(bt)), adv = r2(sum(data, x => x.adv)), overdue = r2(sum(bt.slice(1)));
      const flat = [];
      data.forEach(x => x.docs.forEach(d => flat.push({ party: x.party, d, days: daysBetween(d.due || d.date, asOn) })));

      root.innerHTML = `${head('Outstanding & Ageing', 'Open balances by party, aged from the invoice due date.', '<button class="btn btn-ghost" data-export>Export CSV</button>')}
        <div class="cols-4" style="margin-bottom:16px">
          ${stat(isRec ? 'Total receivable' : 'Total payable', money0(gross), 'as on ' + fmtDate(asOn))}
          ${stat('Overdue', money0(overdue), 'past due date', overdue > 0 ? 'v-bad' : '')}
          ${stat('Advances held', money0(adv), 'unapplied', adv > 0 ? 'v-warn' : '')}
          ${stat('Net balance', money0(r2(gross - adv)), isRec ? 'customer owes you' : 'you owe supplier')}
        </div>
        <div class="card">
          <div class="filter-bar" style="margin-bottom:12px">
            <label class="field" style="margin:0"><span>Show</span><select id="osSide"><option value="receipt" ${side === 'receipt' ? 'selected' : ''}>Receivables</option><option value="payment" ${side === 'payment' ? 'selected' : ''}>Payables</option></select></label>
            <label class="field" style="margin:0"><span>View</span><select id="osView"><option value="party" ${view === 'party' ? 'selected' : ''}>Party-wise ageing</option><option value="invoice" ${view === 'invoice' ? 'selected' : ''}>Invoice-wise</option></select></label>
            <label class="field" style="margin:0"><span>As on</span><input id="osDate" type="date" value="${asOn}"/></label>
            <label class="field" style="margin:0"><span>Search party</span><input id="osSearch" value="${esc(q)}"/></label>
          </div>
          <div class="table-wrap"><table>
            ${view === 'party' ? `<thead><tr><th>${isRec ? 'Customer' : 'Supplier'}</th>${buckets.map(b => `<th class="num">${b}</th>`).join('')}<th class="num">Outstanding</th><th class="num">Advance</th><th class="num">Net</th></tr></thead>
              <tbody>${data.map(x => `<tr>
                <td class="cell-main">${esc(x.party.name)}<div class="cell-sub">${esc(x.party.code)}</div></td>
                ${x.b.map((v, i) => `<td class="num" style="${i >= 3 && v > 0 ? 'color:var(--bad)' : ''}">${v ? money(v) : '—'}</td>`).join('')}
                <td class="num"><b>${money(x.gross)}</b></td><td class="num">${x.adv ? money(x.adv) : '—'}</td><td class="num"><b>${money(x.net)}</b></td></tr>`).join('')
                || `<tr><td colspan="9">${UI.empty('Nothing outstanding', 'All invoices are settled.')}</td></tr>`}</tbody>
              <tfoot><tr><td>Total</td>${bt.map(v => `<td class="num">${money(v)}</td>`).join('')}<td class="num">${money(gross)}</td><td class="num">${money(adv)}</td><td class="num">${money(r2(gross - adv))}</td></tr></tfoot>`
            : `<thead><tr><th>${isRec ? 'Customer' : 'Supplier'}</th><th>Document</th><th>Date</th><th>Due</th><th class="num">Total</th><th class="num">Settled</th><th class="num">Balance</th><th class="num">Days overdue</th><th class="num"></th></tr></thead>
              <tbody>${flat.map(({ party, d, days }) => `<tr>
                <td>${esc(party.name)}</td>
                <td>${d.kind === 'opening' ? '<i>Opening balance</i>' : '<b>' + esc(d.ref) + '</b>'}</td>
                <td>${fmtDate(d.date)}</td><td>${fmtDate(d.due)}</td>
                <td class="num">${money(d.total)}</td><td class="num">${d.paid ? money(d.paid) : '—'}</td>
                <td class="num"><b>${money(d.balance)}</b></td>
                <td class="num" style="${days > 0 ? 'color:var(--bad)' : ''}">${days > 0 ? days : '—'}</td>
                <td><button class="btn btn-ghost btn-sm" data-settle="${party.id}:${d.id}">${isRec ? 'Receive' : 'Pay'}</button></td></tr>`).join('')
                || `<tr><td colspan="9">${UI.empty('Nothing outstanding')}</td></tr>`}</tbody>`}
          </table></div>
        </div>`;

      root.querySelector('#osSide').addEventListener('change', e => { side = e.target.value; draw(); });
      root.querySelector('#osView').addEventListener('change', e => { view = e.target.value; draw(); });
      root.querySelector('#osDate').addEventListener('change', e => { asOn = e.target.value || todayISO(); draw(); });
      root.querySelector('#osSearch').addEventListener('input', debounce(e => { q = e.target.value; draw(); }, 130));
      root.querySelector('tbody').addEventListener('click', e => {
        const b = e.target.closest('[data-settle]');
        if (!b) return;
        const [partyId, docId] = b.dataset.settle.split(':');
        Voucher.open(side, null, { partyId, docId });
      });
      root.querySelector('[data-export]').addEventListener('click', () => {
        downloadCSV(`outstanding-${side}-${asOn}.csv`, ['Party', 'Document', 'Date', 'Due', 'Total', 'Settled', 'Balance', 'Days overdue'],
          flat.map(({ party, d, days }) => [party.name, d.ref, d.date, d.due, d.total, d.paid, d.balance, Math.max(0, days)]));
      });
    };
    draw();
  }
});

/* ---------------- party ledger ---------------- */
App.register('partyLedger', {
  title: 'Party Ledger',
  render(root) {
    let type = 'Customer', partyId = '', from = fyStartISO(), to = todayISO();
    const entriesFor = (id) => {
      const isC = type === 'Customer';
      const rows = [];
      db.partyOpening.filter(o => o.partyType === type && o.partyId === id).forEach(o => {
        const amt = r2(num(o.amount));
        const dr = isC ? amt > 0 : amt < 0;
        rows.push({ date: o.date || '', ord: 0, particulars: 'Opening balance', ref: 'Opening', dr: dr ? Math.abs(amt) : 0, cr: dr ? 0 : Math.abs(amt) });
      });
      (isC ? db.salesInvoices : db.purchaseInvoices).filter(i => (isC ? i.customerId : i.supplierId) === id && i.status !== 'Cancelled').forEach(i => {
        const t = invoiceTotal(i);
        rows.push({ date: i.date || '', ord: 1, particulars: isC ? 'Sales invoice' : 'Purchase invoice', ref: i.number, dr: isC ? t : 0, cr: isC ? 0 : t });
      });
      (isC ? db.receipts : db.payments).filter(x => x.partyId === id && !(type === 'Supplier' && x.kind === 'Expense')).forEach(x => {
        const amt = r2(num(x.amount));
        rows.push({ date: x.date || '', ord: 2, particulars: (isC ? 'Receipt' : 'Payment') + (x.mode ? ' · ' + x.mode : ''), ref: x.number, dr: isC ? 0 : amt, cr: isC ? amt : 0 });
      });
      return rows.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.ord - b.ord);
    };

    const draw = () => {
      const parties = db[type === 'Customer' ? 'customers' : 'suppliers'];
      if (!partyId || !parties.some(p => p.id === partyId)) partyId = parties.length ? parties[0].id : '';
      const p = byId(type === 'Customer' ? 'customers' : 'suppliers', partyId);
      const all = p ? entriesFor(partyId) : [];
      let bal = 0;
      all.filter(x => x.date < from).forEach(x => { bal = r2(bal + x.dr - x.cr); });
      const opening = bal;
      let tdr = 0, tcr = 0;
      const rows = all.filter(x => x.date >= from && x.date <= to).map(x => {
        bal = r2(bal + x.dr - x.cr); tdr += x.dr; tcr += x.cr;
        return { ...x, bal };
      });
      const balTxt = b => money(Math.abs(b)) + (Math.abs(b) < 0.005 ? '' : b > 0 ? ' Dr' : ' Cr');

      root.innerHTML = `${head('Party Ledger', 'Complete statement of account for a customer or supplier.', '<button class="btn btn-ghost" data-export>Export CSV</button>')}
        <div class="card">
          <div class="filter-bar" style="margin-bottom:12px">
            <label class="field" style="margin:0"><span>Party type</span><select id="plType"><option ${type === 'Customer' ? 'selected' : ''}>Customer</option><option ${type === 'Supplier' ? 'selected' : ''}>Supplier</option></select></label>
            <label class="field" style="margin:0"><span>Party</span><select id="plParty">${parties.map(x => `<option value="${x.id}" ${x.id === partyId ? 'selected' : ''}>${esc(x.code)} — ${esc(x.name)}</option>`).join('')}</select></label>
            <label class="field" style="margin:0"><span>From</span><input id="plFrom" type="date" value="${from}"/></label>
            <label class="field" style="margin:0"><span>To</span><input id="plTo" type="date" value="${to}"/></label>
          </div>
          ${p ? `<div class="cols-4" style="margin-bottom:14px">
            ${stat('Opening', balTxt(opening), fmtDate(from))}
            ${stat(type === 'Customer' ? 'Invoiced' : 'Billed', money(tdr), 'debit')}
            ${stat(type === 'Customer' ? 'Received' : 'Paid', money(tcr), 'credit')}
            ${stat('Closing', balTxt(bal), type === 'Customer' ? 'Dr means the customer owes you' : 'Cr means you owe the supplier')}
          </div>` : ''}
          <div class="table-wrap"><table>
            <thead><tr><th>Date</th><th>Particulars</th><th>Reference</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>
            <tbody>
              <tr style="background:#fafbfd"><td colspan="5"><b>Balance brought forward</b></td><td class="num"><b>${balTxt(opening)}</b></td></tr>
              ${rows.map(r => `<tr><td>${fmtDate(r.date)}</td><td>${esc(r.particulars)}</td><td class="cell-sub">${esc(r.ref)}</td>
                <td class="num">${r.dr ? money(r.dr) : '—'}</td><td class="num">${r.cr ? money(r.cr) : '—'}</td>
                <td class="num"><b>${balTxt(r.bal)}</b></td></tr>`).join('') || `<tr><td colspan="6">${UI.empty('No transactions in this period')}</td></tr>`}
              <tr style="background:#fafbfd"><td colspan="3"><b>Closing balance</b></td><td class="num"><b>${money(tdr)}</b></td><td class="num"><b>${money(tcr)}</b></td><td class="num"><b>${balTxt(bal)}</b></td></tr>
            </tbody></table></div>
        </div>`;

      root.querySelector('#plType').addEventListener('change', e => { type = e.target.value; partyId = ''; draw(); });
      root.querySelector('#plParty').addEventListener('change', e => { partyId = e.target.value; draw(); });
      root.querySelector('#plFrom').addEventListener('change', e => { from = e.target.value; draw(); });
      root.querySelector('#plTo').addEventListener('change', e => { to = e.target.value; draw(); });
      root.querySelector('[data-export]').addEventListener('click', () => {
        if (!p) { UI.toast('Select a party first.', 'bad'); return; }
        downloadCSV(`ledger-${p.name.replace(/[^a-z0-9]+/gi, '-')}-${to}.csv`, ['Date', 'Particulars', 'Reference', 'Debit', 'Credit', 'Balance'],
          [['', 'Opening balance', '', '', '', opening], ...rows.map(r => [r.date, r.particulars, r.ref, r.dr, r.cr, r.bal]), ['', 'Closing', '', tdr, tcr, bal]]);
      });
    };
    draw();
  }
});

/* ---------------- cash & bank book ---------------- */
App.register('cashbook', {
  title: 'Cash & Bank Book',
  render(root) {
    let accId = 'ALL', from = fyStartISO(), to = todayISO();
    const movements = (id) => {
      const out = [];
      db.receipts.forEach(x => { if (id === 'ALL' || x.accountId === id) out.push({ date: x.date, no: x.number, acc: x.accountId, party: x.kind === 'Expense' ? 'Expense' : nameOf('customers', x.partyId), mode: x.mode, ref: x.reference, in: r2(num(x.amount)), out: 0, side: 'receipt' }); });
      db.payments.forEach(x => { if (id === 'ALL' || x.accountId === id) out.push({ date: x.date, no: x.number, acc: x.accountId, party: x.kind === 'Expense' ? 'Expense: ' + (x.expenseHead || '') : nameOf('suppliers', x.partyId), mode: x.mode, ref: x.reference, in: 0, out: r2(num(x.amount)), side: 'payment' }); });
      return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    };

    const draw = () => {
      const opening = accId === 'ALL'
        ? r2(sum(db.bankAccounts, a => num(a.opening)))
        : num((byId('bankAccounts', accId) || {}).opening);
      const mv = movements(accId).filter(m => m.date <= to);
      let bal = opening;
      mv.filter(m => m.date < from).forEach(m => { bal = r2(bal + m.in - m.out); });
      const open = bal;
      let tin = 0, tout = 0;
      const rows = mv.filter(m => m.date >= from).map(m => { bal = r2(bal + m.in - m.out); tin += m.in; tout += m.out; return { ...m, bal }; });

      root.innerHTML = `${head('Cash & Bank Book', 'Every receipt and payment with a running balance by account.', '<button class="btn btn-ghost" data-export>Export CSV</button>')}
        <div class="card">
          <div class="filter-bar" style="margin-bottom:12px">
            <label class="field" style="margin:0"><span>Account</span><select id="cbAcc"><option value="ALL">All accounts</option>${db.bankAccounts.map(a => `<option value="${a.id}" ${a.id === accId ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
            <label class="field" style="margin:0"><span>From</span><input id="cbFrom" type="date" value="${from}"/></label>
            <label class="field" style="margin:0"><span>To</span><input id="cbTo" type="date" value="${to}"/></label>
          </div>
          <div class="cols-4" style="margin-bottom:14px">
            ${stat('Opening', money(open), fmtDate(from))}
            ${stat('Receipts', money(tin), 'money in', 'v-ok')}
            ${stat('Payments', money(tout), 'money out')}
            ${stat('Closing', money(bal), 'as on ' + fmtDate(to))}
          </div>
          <div class="table-wrap"><table>
            <thead><tr><th>Date</th><th>Voucher</th><th>Account</th><th>Particulars</th><th>Mode / ref</th><th class="num">In</th><th class="num">Out</th><th class="num">Balance</th></tr></thead>
            <tbody>
              <tr style="background:#fafbfd"><td colspan="7"><b>Opening balance</b></td><td class="num"><b>${money(open)}</b></td></tr>
              ${rows.map(m => `<tr><td>${fmtDate(m.date)}</td><td class="cell-main">${esc(m.no)}</td><td>${esc(nameOf('bankAccounts', m.acc))}</td><td>${esc(m.party)}</td>
                <td class="cell-sub">${esc(m.mode || '')}${m.ref ? ' · ' + esc(m.ref) : ''}</td>
                <td class="num">${m.in ? money(m.in) : '—'}</td><td class="num">${m.out ? money(m.out) : '—'}</td>
                <td class="num"><b>${money(m.bal)}</b></td></tr>`).join('') || `<tr><td colspan="8">${UI.empty('No movements in this period')}</td></tr>`}
              <tr style="background:#fafbfd"><td colspan="5"><b>Closing balance</b></td><td class="num"><b>${money(tin)}</b></td><td class="num"><b>${money(tout)}</b></td><td class="num"><b>${money(bal)}</b></td></tr>
            </tbody></table></div>
        </div>`;

      root.querySelector('#cbAcc').addEventListener('change', e => { accId = e.target.value; draw(); });
      root.querySelector('#cbFrom').addEventListener('change', e => { from = e.target.value; draw(); });
      root.querySelector('#cbTo').addEventListener('change', e => { to = e.target.value; draw(); });
      root.querySelector('[data-export]').addEventListener('click', () => {
        downloadCSV(`cash-book-${to}.csv`, ['Date', 'Voucher', 'Account', 'Particulars', 'Mode', 'In', 'Out', 'Balance'],
          [['', 'Opening', '', '', '', '', '', open], ...rows.map(m => [m.date, m.no, nameOf('bankAccounts', m.acc), m.party, m.mode, m.in, m.out, m.bal]), ['', 'Closing', '', '', '', tin, tout, bal]]);
      });
    };
    draw();
  }
});

/* bank / cash account manager lives with the company settings page */
App.register('bankaccounts', {
  title: 'Cash & Bank Accounts',
  render(root) {
    const draw = () => {
      root.innerHTML = `${head('Cash & Bank Accounts', 'Accounts used by receipts and payments.', '<button class="btn btn-primary" data-new>New account</button>')}
        <div class="card" style="padding:0;overflow:hidden">
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Account</th><th>Type</th><th class="num">Opening balance</th><th class="num">Current balance</th><th class="num">Actions</th></tr></thead>
            <tbody>${db.bankAccounts.map(a => {
              const bal = r2(num(a.opening) + sum(db.receipts.filter(x => x.accountId === a.id), x => x.amount) - sum(db.payments.filter(x => x.accountId === a.id), x => x.amount));
              return `<tr><td class="cell-main">${esc(a.name)}</td><td>${esc(a.type)}</td>
                <td class="num">${money(a.opening)}</td><td class="num"><b>${money(bal)}</b></td>
                <td><div class="row-actions"><button class="btn btn-ghost btn-sm" data-edit="${a.id}">Edit</button><button class="btn btn-danger btn-sm" data-del="${a.id}">Delete</button></div></td></tr>`;
            }).join('')}</tbody></table></div>
        </div>`;
      root.querySelector('[data-new]').addEventListener('click', () => {
        UI.openModal({
          title: 'New account', submitLabel: 'Create account',
          body: `${F.input('name', 'Account name', '', { req: true, placeholder: 'HDFC Current A/c' })}
            ${F.row(F.select('type', 'Type', 'Bank', ['Bank', 'Cash']) + F.input('opening', 'Opening balance (₹)', 0, { type: 'number', step: '0.01' }))}`,
          onSubmit(f) {
            const name = v(f, 'name');
            if (!name) throw new Error('Account name is required.');
            if (db.bankAccounts.some(a => norm(a.name) === norm(name))) throw new Error('That account already exists.');
            db.bankAccounts.push({ id: uid('ACC'), name, type: v(f, 'type'), opening: nv(f, 'opening') });
            Audit.log('CREATE', 'Bank account', name, '');
            save(); draw(); UI.toast('Account created.', 'ok');
          }
        });
      });
      root.querySelector('tbody').addEventListener('click', async e => {
        const ed = e.target.closest('[data-edit]'), dl = e.target.closest('[data-del]');
        if (ed) {
          const a = byId('bankAccounts', ed.dataset.edit);
          UI.openModal({
            title: 'Edit account', submitLabel: 'Save',
            body: `${F.input('name', 'Account name', a.name, { req: true })}
              ${F.row(F.select('type', 'Type', a.type, ['Bank', 'Cash']) + F.input('opening', 'Opening balance (₹)', a.opening, { type: 'number', step: '0.01' }))}`,
            onSubmit(f) {
              a.name = v(f, 'name'); a.type = v(f, 'type'); a.opening = nv(f, 'opening');
              save(); draw(); UI.toast('Account updated.', 'ok');
            }
          });
        }
        if (dl) {
          const a = byId('bankAccounts', dl.dataset.del);
          if (db.receipts.some(x => x.accountId === a.id) || db.payments.some(x => x.accountId === a.id)) { UI.toast('This account is used by vouchers.', 'bad'); return; }
          if (db.bankAccounts.length <= 1) { UI.toast('Keep at least one account.', 'bad'); return; }
          if (!(await UI.confirm('Delete this account?', { confirmLabel: 'Delete' }))) return;
          db.bankAccounts = db.bankAccounts.filter(x => x.id !== a.id); save(); draw();
        }
      });
    };
    draw();
  }
});
