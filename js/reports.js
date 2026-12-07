/* ============================================================
   Trade Flow ERP — finance, GST, analytics
   ============================================================ */
'use strict';

/* ---------------- double-entry ledger ---------------- */
function financeLedger() {
  const rows = [];
  const add = (date, ref, accountId, debit, credit, party) => {
    if (!accountId) return;
    rows.push({ date, ref, accountId, debit: r2(debit), credit: r2(credit), party: party || '' });
  };
  const bankAccountId = acc => (byId('bankAccounts', acc) || {}).type === 'Cash' ? 'FA-CASH' : 'FA-BANK';

  /* opening balances */
  db.bankAccounts.forEach(a => {
    const op = num(a.opening);
    if (op) {
      add('1900-01-01', 'Opening balance', a.type === 'Cash' ? 'FA-CASH' : 'FA-BANK', op, 0, a.name);
      add('1900-01-01', 'Opening balance', 'FA-CAP', 0, op, a.name);
    }
  });
  (db.partyOpening || []).forEach(o => {
    const amt = num(o.amount);
    if (o.partyType === 'Customer') {
      if (amt >= 0) { add('1900-01-01', 'Opening balance', 'FA-AR', amt, 0, nameOf('customers', o.partyId)); add('1900-01-01', 'Opening balance', 'FA-CAP', 0, amt, ''); }
      else { add('1900-01-01', 'Opening balance', 'FA-CAP', -amt, 0, ''); add('1900-01-01', 'Opening balance', 'FA-AR', 0, -amt, nameOf('customers', o.partyId)); }
    } else {
      if (amt >= 0) { add('1900-01-01', 'Opening balance', 'FA-AP', 0, amt, nameOf('suppliers', o.partyId)); add('1900-01-01', 'Opening balance', 'FA-CAP', amt, 0, ''); }
      else { add('1900-01-01', 'Opening balance', 'FA-AP', -amt, 0, nameOf('suppliers', o.partyId)); add('1900-01-01', 'Opening balance', 'FA-CAP', 0, -amt, ''); }
    }
  });

  db.salesInvoices.filter(i => i.status !== 'Cancelled').forEach(i => {
    const t = docTotals(i);
    const party = nameOf('customers', i.customerId);
    add(i.date, i.number, 'FA-AR', t.total, 0, party);
    add(i.date, i.number, 'FA-SALES', 0, t.taxable, party);
    if (t.tax > 0) add(i.date, i.number, 'FA-GSTOUT', 0, t.tax, party);
  });
  db.purchaseInvoices.filter(i => i.status !== 'Cancelled').forEach(i => {
    const t = docTotals(i);
    const party = nameOf('suppliers', i.supplierId);
    add(i.date, i.number, 'FA-INV', t.taxable, 0, party);
    if (t.tax > 0) add(i.date, i.number, 'FA-GSTIN', t.tax, 0, party);
    add(i.date, i.number, 'FA-AP', 0, t.total, party);
  });
  db.receipts.forEach(x => {
    add(x.date, x.number, bankAccountId(x.accountId), num(x.amount), 0, nameOf('customers', x.partyId));
    if (x.partyId) add(x.date, x.number, 'FA-AR', 0, num(x.amount), nameOf('customers', x.partyId));
  });
  db.payments.forEach(x => {
    const acc = bankAccountId(x.accountId);
    if (x.kind === 'Expense') {
      add(x.date, x.number, acc, 0, num(x.amount), x.expenseHead);
      add(x.date, x.number, 'FA-OPEX', num(x.amount), 0, x.expenseHead);
    } else {
      add(x.date, x.number, 'FA-AP', num(x.amount), 0, nameOf('suppliers', x.partyId));
      add(x.date, x.number, acc, 0, num(x.amount), nameOf('suppliers', x.partyId));
    }
  });
  (db.journalEntries || []).forEach(j => (j.lines || []).forEach(l => add(j.date, j.number, l.accountId, num(l.debit), num(l.credit), l.narration || j.narration)));
  return rows;
}
function accountBalances(asOn) {
  const map = {};
  financeLedger().filter(r => r.date <= (asOn || '9999-12-31')).forEach(r => {
    map[r.accountId] = r2((map[r.accountId] || 0) + r.debit - r.credit);
  });
  return map;
}
function accountName(id) {
  const a = byId('financeAccounts', id);
  return a ? a.name : id;
}

/* ---------------- profit & loss ---------------- */
App.register('profitloss', {
  title: 'Profit & Loss',
  render(root) {
    let from = fyStartISO(), to = todayISO();
    const draw = () => {
      const inv = db.salesInvoices.filter(i => i.status !== 'Cancelled' && i.date >= from && i.date <= to);
      const sales = r2(sum(inv, i => docTotals(i).taxable));
      const cogs = cogsBetween(from, to);
      const gross = r2(sales - cogs);
      const expenseRows = db.payments.filter(x => x.kind === 'Expense' && x.date >= from && x.date <= to);
      const expenses = r2(sum(expenseRows, x => x.amount));
      const net = r2(gross - expenses);
      const byHead = {};
      expenseRows.forEach(x => { const k = x.expenseHead || 'Other'; byHead[k] = r2((byHead[k] || 0) + num(x.amount)); });
      const months = {};
      const m = k => months[k] || (months[k] = { sales: 0, cogs: 0, exp: 0 });
      inv.forEach(i => { m(monthKey(i.date)).sales += docTotals(i).taxable; });
      Object.keys(months).forEach(k => { months[k].cogs = cogsBetween(k + '-01', k + '-31'); });
      expenseRows.forEach(x => { m(monthKey(x.date)).exp += num(x.amount); });

      root.innerHTML = `${head('Profit & Loss', 'Sales less weighted-average cost of goods sold, less recorded operating expenses.', '<button class="btn btn-ghost" data-export>Export CSV</button>')}
        <div class="card">
          <div class="filter-bar">
            <label class="field" style="margin:0"><span>From</span><input id="plFrom" type="date" value="${from}"/></label>
            <label class="field" style="margin:0"><span>To</span><input id="plTo" type="date" value="${to}"/></label>
          </div>
        </div>
        <div class="cols-4" style="margin:16px 0">
          ${stat('Net sales', money0(sales), 'excluding GST')}
          ${stat('Cost of goods sold', money0(cogs), 'weighted average')}
          ${stat('Gross profit', money0(gross), sales ? pct(gross / sales * 100) + ' margin' : '—', gross >= 0 ? 'v-ok' : 'v-bad')}
          ${stat('Net profit', money0(net), sales ? pct(net / sales * 100) + ' margin' : '—', net >= 0 ? 'v-ok' : 'v-bad')}
        </div>
        <div class="cols-2">
          <div class="card">
            <div class="card-head"><h3>Statement</h3></div>
            <table><tbody>
              <tr><td>Net sales</td><td class="num"><b>${money(sales)}</b></td></tr>
              <tr><td style="color:var(--muted)">Less: cost of goods sold</td><td class="num">${money(cogs)}</td></tr>
              <tr style="background:#fafbfd"><td><b>Gross profit</b></td><td class="num"><b>${money(gross)}</b></td></tr>
              <tr><td style="color:var(--muted)">Less: operating expenses</td><td class="num">${money(expenses)}</td></tr>
              <tr style="background:#fafbfd"><td><b>Net profit / (loss)</b></td><td class="num"><b>${money(net)}</b></td></tr>
            </tbody></table>
          </div>
          <div class="card">
            <div class="card-head"><h3>Operating expenses</h3></div>
            <table><tbody>${Object.entries(byHead).sort((a, b) => b[1] - a[1]).map(([k, val]) => `<tr><td>${esc(k)}</td><td class="num">${money(val)}</td></tr>`).join('') || `<tr><td colspan="2">${UI.empty('No expenses recorded', 'Record expense payments under Accounts → Payments.')}</td></tr>`}</tbody></table>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><h3>Month-wise</h3></div>
          <div class="table-wrap"><table>
            <thead><tr><th>Month</th><th class="num">Sales</th><th class="num">COGS</th><th class="num">Gross</th><th class="num">Gross %</th><th class="num">Expenses</th><th class="num">Net</th><th class="num">Net %</th></tr></thead>
            <tbody>${Object.keys(months).sort().map(k => {
              const x = months[k], g = r2(x.sales - x.cogs), n = r2(g - x.exp);
              return `<tr><td>${k}</td><td class="num">${money(x.sales)}</td><td class="num">${money(x.cogs)}</td><td class="num"><b>${money(g)}</b></td><td class="num">${x.sales ? pct(g / x.sales * 100) : '—'}</td><td class="num">${money(x.exp)}</td><td class="num"><b>${money(n)}</b></td><td class="num">${x.sales ? pct(n / x.sales * 100) : '—'}</td></tr>`;
            }).join('') || `<tr><td colspan="8">${UI.empty('No transactions in this period')}</td></tr>`}</tbody></table></div>
        </div>`;
      root.querySelector('#plFrom').addEventListener('change', e => { from = e.target.value; draw(); });
      root.querySelector('#plTo').addEventListener('change', e => { to = e.target.value; draw(); });
      root.querySelector('[data-export]').addEventListener('click', () => downloadCSV(`profit-loss-${from}-to-${to}.csv`, ['Particulars', 'Amount'],
        [['Net sales', sales], ['COGS', cogs], ['Gross profit', gross], ['Operating expenses', expenses], ['Net profit', net]]));
    };
    draw();
  }
});

/* ---------------- GST summary ---------------- */
App.register('gst', {
  title: 'GST Summary',
  render(root) {
    let from = fyStartISO(), to = todayISO();
    const draw = () => {
      const sales = db.salesInvoices.filter(i => i.status !== 'Cancelled' && i.date >= from && i.date <= to);
      const purch = db.purchaseInvoices.filter(i => i.status !== 'Cancelled' && i.date >= from && i.date <= to);
      const agg = list => list.reduce((a, i) => {
        const t = docTotals(i);
        a.taxable += t.taxable; a.cgst += t.cgst; a.sgst += t.sgst; a.igst += t.igst; a.tax += t.tax;
        return a;
      }, { taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 });
      const out = agg(sales), inp = agg(purch);
      const net = r2(out.tax - inp.tax);
      const months = {};
      const mg = k => months[k] || (months[k] = { st: 0, ot: 0, pt: 0, it: 0 });
      sales.forEach(i => { const t = docTotals(i), x = mg(monthKey(i.date)); x.st += t.taxable; x.ot += t.tax; });
      purch.forEach(i => { const t = docTotals(i), x = mg(monthKey(i.date)); x.pt += t.taxable; x.it += t.tax; });

      root.innerHTML = `${head('GST Summary', 'Output tax on sales against input credit on purchases, by invoice date.', '<button class="btn btn-ghost" data-export>Export CSV</button>')}
        <div class="card"><div class="filter-bar">
          <label class="field" style="margin:0"><span>From</span><input id="gsFrom" type="date" value="${from}"/></label>
          <label class="field" style="margin:0"><span>To</span><input id="gsTo" type="date" value="${to}"/></label>
        </div></div>
        <div class="cols-4" style="margin:16px 0">
          ${stat('Output GST', money0(out.tax), 'on sales')}
          ${stat('Input credit', money0(inp.tax), 'on purchases', 'v-ok')}
          ${stat(net >= 0 ? 'Net GST payable' : 'Net credit carried', money0(Math.abs(net)), net >= 0 ? 'payable to the department' : 'available to set off', net >= 0 ? 'v-bad' : 'v-ok')}
          ${stat('Taxable sales', money0(out.taxable), fmtDate(from) + ' → ' + fmtDate(to))}
        </div>
        <div class="card table-wrap">
          <table><thead><tr><th></th><th class="num">Taxable value</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total tax</th></tr></thead>
          <tbody>
            <tr><td>Output tax — sales invoices</td><td class="num">${money(out.taxable)}</td><td class="num">${money(out.cgst)}</td><td class="num">${money(out.sgst)}</td><td class="num">${money(out.igst)}</td><td class="num"><b>${money(out.tax)}</b></td></tr>
            <tr><td>Input credit — purchase invoices</td><td class="num">${money(inp.taxable)}</td><td class="num">${money(inp.cgst)}</td><td class="num">${money(inp.sgst)}</td><td class="num">${money(inp.igst)}</td><td class="num"><b>${money(inp.tax)}</b></td></tr>
            <tr style="background:#fafbfd"><td><b>Net payable / (credit)</b></td><td></td><td class="num"><b>${money(out.cgst - inp.cgst)}</b></td><td class="num"><b>${money(out.sgst - inp.sgst)}</b></td><td class="num"><b>${money(out.igst - inp.igst)}</b></td><td class="num"><b>${money(net)}</b></td></tr>
          </tbody></table>
        </div>
        <div class="card">
          <div class="card-head"><h3>Month-wise</h3></div>
          <div class="table-wrap"><table>
            <thead><tr><th>Month</th><th class="num">Taxable sales</th><th class="num">Output GST</th><th class="num">Taxable purchases</th><th class="num">Input GST</th><th class="num">Net</th></tr></thead>
            <tbody>${Object.keys(months).sort().map(k => { const x = months[k], n = r2(x.ot - x.it); return `<tr><td>${k}</td><td class="num">${money(x.st)}</td><td class="num">${money(x.ot)}</td><td class="num">${money(x.pt)}</td><td class="num">${money(x.it)}</td><td class="num"><b>${money(n)}</b></td></tr>`; }).join('') || `<tr><td colspan="6">${UI.empty('No invoices in this period')}</td></tr>`}</tbody></table></div>
        </div>
        <p class="muted" style="margin-top:10px">A working summary from your invoices. It does not apply reverse charge, ITC eligibility or blocked credits — confirm with your accountant before filing.</p>`;

      root.querySelector('#gsFrom').addEventListener('change', e => { from = e.target.value; draw(); });
      root.querySelector('#gsTo').addEventListener('change', e => { to = e.target.value; draw(); });
      root.querySelector('[data-export]').addEventListener('click', () => downloadCSV(`gst-${from}-to-${to}.csv`, ['Month', 'Taxable sales', 'Output GST', 'Taxable purchases', 'Input GST', 'Net GST'],
        [...Object.keys(months).sort().map(k => [k, months[k].st, months[k].ot, months[k].pt, months[k].it, r2(months[k].ot - months[k].it)]), ['Total', out.taxable, out.tax, inp.taxable, inp.tax, net]]));
    };
    draw();
  }
});

/* ---------------- journal entries ---------------- */
App.register('journal', {
  title: 'Journal Entries',
  render(root) {
    const draw = () => {
      root.innerHTML = `${head('Journal Entries', 'Manual double-entry journals for adjustments the modules do not post automatically.', '<button class="btn btn-primary" data-new>New journal</button>')}
        <div class="card" style="padding:0;overflow:hidden">
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Voucher</th><th>Date</th><th>Narration</th><th class="num">Debit</th><th class="num">Credit</th><th></th></tr></thead>
            <tbody>${db.journalEntries.slice().reverse().map(j => `<tr>
              <td class="cell-main">${esc(j.number)}</td><td>${fmtDate(j.date)}</td>
              <td>${esc(j.narration || '—')}<div class="cell-sub">${(j.lines || []).map(l => esc(accountName(l.accountId))).join(' · ')}</div></td>
              <td class="num">${money(sum(j.lines || [], l => l.debit))}</td>
              <td class="num">${money(sum(j.lines || [], l => l.credit))}</td>
              <td><button class="btn btn-danger btn-sm" data-del="${j.id}">Delete</button></td></tr>`).join('') || `<tr><td colspan="6">${UI.empty('No journal entries', 'Post an adjustment to see it here.')}</td></tr>`}</tbody></table></div>
        </div>`;

      root.querySelector('[data-new]').addEventListener('click', () => {
        const accOpts = db.financeAccounts.map(a => ({ value: a.id, label: a.code + ' — ' + a.name }));
        const lineRow = () => `<tr data-jrow>
          <td><select data-jacc>${db.financeAccounts.map(a => `<option value="${a.id}">${esc(a.code)} — ${esc(a.name)}</option>`).join('')}</select></td>
          <td><input data-jdr type="number" step="0.01" min="0" value="0" class="num"/></td>
          <td><input data-jcr type="number" step="0.01" min="0" value="0" class="num"/></td>
          <td><input data-jnar placeholder="Line narration"/></td>
          <td><button type="button" class="btn btn-danger btn-sm" data-jrm>×</button></td></tr>`;
        UI.openModal({
          title: 'New journal entry', wide: true, submitLabel: 'Post journal',
          body: `${F.row(F.input('date', 'Date', todayISO(), { type: 'date', req: true }) + F.input('reference', 'Reference', ''))}
            ${F.input('narration', 'Narration', '', { placeholder: 'What is this adjustment for?' })}
            <div class="card-head" style="margin:14px 0 8px"><h3>Postings</h3><button type="button" class="btn btn-ghost btn-sm" id="addJL">+ Add line</button></div>
            <div class="table-wrap"><table><thead><tr><th>Account</th><th style="width:120px">Debit</th><th style="width:120px">Credit</th><th>Narration</th><th></th></tr></thead>
              <tbody id="jlRows">${lineRow()}${lineRow()}</tbody></table></div>
            <div class="muted" id="jlTotals" style="margin-top:8px"></div>`,
          onMount(m) {
            const calc = () => {
              let d = 0, c = 0;
              m.querySelectorAll('[data-jrow]').forEach(tr => { d += num(tr.querySelector('[data-jdr]').value); c += num(tr.querySelector('[data-jcr]').value); });
              m.querySelector('#jlTotals').innerHTML = `Debit <b>${money(d)}</b> · Credit <b>${money(c)}</b> · Difference <b style="color:${Math.abs(d - c) < 0.005 ? 'var(--ok)' : 'var(--bad)'}">${money(d - c)}</b>`;
            };
            m.querySelector('#addJL').addEventListener('click', () => { m.querySelector('#jlRows').insertAdjacentHTML('beforeend', lineRow()); calc(); });
            m.querySelector('#jlRows').addEventListener('input', calc);
            m.querySelector('#jlRows').addEventListener('click', e => { const b = e.target.closest('[data-jrm]'); if (b) { b.closest('tr').remove(); calc(); } });
            calc();
          },
          onSubmit(f, m) {
            const raw = [...m.querySelectorAll('[data-jrow]')].map(tr => ({
              accountId: tr.querySelector('[data-jacc]').value,
              debit: num(tr.querySelector('[data-jdr]').value),
              credit: num(tr.querySelector('[data-jcr]').value),
              narration: tr.querySelector('[data-jnar]').value.trim()
            })).filter(l => l.debit > 0 || l.credit > 0);
            if (raw.length < 2) throw new Error('A journal needs at least two posting lines.');
            if (raw.some(l => l.debit > 0 && l.credit > 0)) throw new Error('A line can be a debit or a credit, not both.');
            const dr = r2(sum(raw, l => l.debit)), cr = r2(sum(raw, l => l.credit));
            if (Math.abs(dr - cr) > 0.005) throw new Error('Debits and credits must be equal.');
            const number = nextNumber('journal');
            db.journalEntries.push({
              id: uid('JE'), number, date: v(f, 'date'), reference: v(f, 'reference'),
              narration: v(f, 'narration'), lines: raw
            });
            Audit.log('POST', 'Journal', number, money(dr));
            save(); draw(); UI.toast('Journal posted.', 'ok');
          }
        });
      });
      root.querySelector('tbody').addEventListener('click', async e => {
        const dl = e.target.closest('[data-del]');
        if (!dl) return;
        const j = db.journalEntries.find(x => x.id === dl.dataset.del);
        if (!(await UI.confirm(`Delete journal ${esc(j.number)}? Prefer posting a reversing entry in real books.`, { confirmLabel: 'Delete' }))) return;
        db.journalEntries = db.journalEntries.filter(x => x.id !== j.id);
        Audit.log('DELETE', 'Journal', j.number, '');
        save(); draw(); UI.toast('Journal deleted.');
      });
    };
    draw();
  }
});

/* ---------------- trial balance ---------------- */
App.register('trialbalance', {
  title: 'Trial Balance',
  render(root) {
    let asOn = todayISO();
    const draw = () => {
      const bal = accountBalances(asOn);
      let dr = 0, cr = 0;
      const rows = db.financeAccounts.map(a => {
        const b = r2(bal[a.id] || 0);
        const d = b > 0 ? b : 0, c = b < 0 ? -b : 0;
        dr += d; cr += c;
        return { a, d, c };
      }).sort((x, y) => String(x.a.code).localeCompare(String(y.a.code)));
      const diff = r2(dr - cr);

      root.innerHTML = `${head('Trial Balance', 'Every account balance as on a date, from invoices, vouchers and journals.', '<button class="btn btn-ghost" data-export>Export CSV</button>')}
        <div class="card"><div class="filter-bar">
          <label class="field" style="margin:0"><span>As on</span><input id="tbDate" type="date" value="${asOn}"/></label>
        </div></div>
        <div class="cols-4" style="margin:16px 0">
          ${stat('Total debit', money0(dr), '')}
          ${stat('Total credit', money0(cr), '')}
          ${stat('Difference', money(diff), '')}
          ${stat('Status', Math.abs(diff) < 0.01 ? '<span class="v-ok">Balanced</span>' : '<span class="v-bad">Check</span>', 'double entry')}
        </div>
        <div class="card" style="padding:0;overflow:hidden">
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Code</th><th>Account</th><th>Type</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
            <tbody>${rows.map(r => `<tr><td>${esc(r.a.code)}</td><td class="cell-main">${esc(r.a.name)}</td><td>${esc(r.a.type)}</td><td class="num">${r.d ? money(r.d) : '—'}</td><td class="num">${r.c ? money(r.c) : '—'}</td></tr>`).join('')}</tbody>
            <tfoot><tr><td colspan="3">Total</td><td class="num">${money(dr)}</td><td class="num">${money(cr)}</td></tr></tfoot>
          </table></div>
        </div>`;
      root.querySelector('#tbDate').addEventListener('change', e => { asOn = e.target.value || todayISO(); draw(); });
      root.querySelector('[data-export]').addEventListener('click', () => downloadCSV(`trial-balance-${asOn}.csv`, ['Code', 'Account', 'Type', 'Debit', 'Credit'], rows.map(r => [r.a.code, r.a.name, r.a.type, r.d, r.c])));
    };
    draw();
  }
});

/* ---------------- balance sheet ---------------- */
App.register('balancesheet', {
  title: 'Balance Sheet',
  render(root) {
    let asOn = todayISO();
    const draw = () => {
      const bal = accountBalances(asOn);
      const assets = [], liabs = [], equity = [];
      db.financeAccounts.forEach(a => {
        const b = r2(bal[a.id] || 0);
        if (Math.abs(b) < 0.005) return;
        if (a.type === 'Asset') assets.push([a.name, b]);
        else if (a.type === 'Liability') liabs.push([a.name, -b]);
        else if (a.type === 'Equity') equity.push([a.name, -b]);
      });
      const income = -r2(sum(db.financeAccounts.filter(a => a.type === 'Income'), a => bal[a.id] || 0));
      const expense = r2(sum(db.financeAccounts.filter(a => a.type === 'Expense'), a => bal[a.id] || 0));
      const profit = r2(income - expense);
      const ta = r2(sum(assets, x => x[1]));
      const tl = r2(sum(liabs, x => x[1]));
      const te = r2(sum(equity, x => x[1]) + profit);
      const list = (arr, cls) => arr.map(x => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #f1f5f9"><span>${esc(x[0])}</span><b class="${cls}">${money(x[1])}</b></div>`).join('') || '<div class="muted">No balance.</div>';

      root.innerHTML = `${head('Balance Sheet', 'Assets, liabilities and equity as posted in the ledger.', '<button class="btn btn-ghost" data-export>Export CSV</button>')}
        <div class="card"><div class="filter-bar">
          <label class="field" style="margin:0"><span>As on</span><input id="bsDate" type="date" value="${asOn}"/></label>
        </div></div>
        <div class="cols-2" style="margin-top:16px">
          <div class="card"><div class="card-head"><h3>Assets</h3><b>${money(ta)}</b></div>${list(assets)}</div>
          <div class="card"><div class="card-head"><h3>Liabilities &amp; equity</h3><b>${money(tl + te)}</b></div>
            ${list(liabs)}
            <div style="margin-top:10px;font-size:11.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:700">Equity</div>
            ${list(equity)}
            <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #f1f5f9"><span>Current year profit</span><b class="${profit >= 0 ? 'v-ok' : 'v-bad'}">${money(profit)}</b></div>
          </div>
        </div>
        <div class="card" style="margin-top:16px">
          <div class="kv">
            <div class="k">Total assets</div><div class="v">${money(ta)}</div>
            <div class="k">Total liabilities &amp; equity</div><div class="v">${money(tl + te)}</div>
            <div class="k">Difference</div><div class="v ${Math.abs(ta - tl - te) < 0.01 ? 'v-ok' : 'v-bad'}">${money(ta - tl - te)}</div>
          </div>
        </div>`;
      root.querySelector('#bsDate').addEventListener('change', e => { asOn = e.target.value || todayISO(); draw(); });
      root.querySelector('[data-export]').addEventListener('click', () => downloadCSV(`balance-sheet-${asOn}.csv`, ['Section', 'Account', 'Amount'],
        [...assets.map(x => ['Asset', x[0], x[1]]), ...liabs.map(x => ['Liability', x[0], x[1]]), ...equity.map(x => ['Equity', x[0], x[1]]), ['Equity', 'Current year profit', profit]]));
    };
    draw();
  }
});

/* ---------------- business reports ---------------- */
App.register('reports', {
  title: 'Business Reports',
  render(root) {
    let from = fyStartISO(), to = todayISO(), group = 'month';
    const draw = () => {
      const inv = db.salesInvoices.filter(i => i.status !== 'Cancelled' && i.date >= from && i.date <= to);
      const pinv = db.purchaseInvoices.filter(i => i.status !== 'Cancelled' && i.date >= from && i.date <= to);
      const lines = [];
      inv.forEach(i => (i.lines || []).forEach(l => lines.push({ inv: i, line: l, x: lineCalc(l, i.taxType), cust: byId('customers', i.customerId) })));
      const totalSales = r2(sum(lines, l => l.x.taxable));
      const totalTax = r2(sum(lines, l => l.x.tax));
      const totalQty = r4(sum(lines, l => l.x.q));
      const avg = inv.length ? r2(sum(inv, i => docTotals(i).total) / inv.length) : 0;

      const bucket = l => {
        if (group === 'customer') return (l.cust || {}).name || '—';
        if (group === 'item') { const it = byId('items', l.line.itemId) || {}; return (it.code || '') + ' — ' + (it.desc || ''); }
        if (group === 'salesperson') { const c = l.cust || {}; const sp = byId('salesPersons', c.salesPersonId); return sp ? employeeOfSalesPerson(sp).name : 'Unassigned'; }
        if (group === 'territory') return (l.cust || {}).territory || 'Unassigned';
        if (group === 'warehouse') return nameOf('warehouses', l.inv.warehouseId) || 'Unassigned';
        return monthKey(l.inv.date);
      };
      const map = {};
      lines.forEach(l => {
        const k = bucket(l);
        const b = map[k] || (map[k] = { qty: 0, taxable: 0, tax: 0, invoices: new Set() });
        b.qty += l.x.q; b.taxable += l.x.taxable; b.tax += l.x.tax; b.invoices.add(l.inv.id);
      });
      const rows = Object.entries(map).sort((a, b) => b[1].taxable - a[1].taxable);

      const byItem = {};
      lines.forEach(l => { const it = byId('items', l.line.itemId) || {}; const k = it.code || '—'; byItem[k] = byItem[k] || { name: it.desc || '', qty: 0, value: 0 }; byItem[k].qty += l.x.q; byItem[k].value += l.x.taxable; });
      const topItems = Object.entries(byItem).sort((a, b) => b[1].value - a[1].value).slice(0, 8);
      const maxTop = Math.max(1, ...topItems.map(x => x[1].value));

      const supplierMap = {};
      pinv.forEach(i => (i.lines || []).forEach(l => {
        const k = nameOf('suppliers', i.supplierId) || '—';
        supplierMap[k] = supplierMap[k] || { qty: 0, taxable: 0 };
        const x = lineCalc(l, i.taxType);
        supplierMap[k].qty += x.q; supplierMap[k].taxable += x.taxable;
      }));
      const topSuppliers = Object.entries(supplierMap).sort((a, b) => b[1].taxable - a[1].taxable).slice(0, 6);

      root.innerHTML = `${head('Business Reports', 'Sales and purchase analysis with flexible grouping.', '<button class="btn btn-ghost" data-export>Export CSV</button>')}
        <div class="card"><div class="filter-bar">
          <label class="field" style="margin:0"><span>From</span><input id="rpFrom" type="date" value="${from}"/></label>
          <label class="field" style="margin:0"><span>To</span><input id="rpTo" type="date" value="${to}"/></label>
          <label class="field" style="margin:0"><span>Group sales by</span><select id="rpGroup">${[['month', 'Month'], ['customer', 'Customer'], ['item', 'Item'], ['salesperson', 'Sales person'], ['territory', 'Territory'], ['warehouse', 'Warehouse']].map(g => `<option value="${g[0]}" ${group === g[0] ? 'selected' : ''}>${g[1]}</option>`).join('')}</select></label>
        </div></div>
        <div class="cols-4" style="margin:16px 0">
          ${stat('Net sales', money0(totalSales), 'excluding GST')}
          ${stat('GST collected', money0(totalTax), 'output tax')}
          ${stat('Quantity sold', qtyFmt(totalQty), 'all items')}
          ${stat('Average invoice', money0(avg), inv.length + ' invoices')}
        </div>
        <div class="cols-2">
          <div class="card" style="padding:0;overflow:hidden">
            <div class="card-head" style="padding:16px 16px 0"><h3>Sales by ${group}</h3></div>
            <div class="table-wrap" style="border:0;margin-top:10px"><table>
              <thead><tr><th>Group</th><th class="num">Qty</th><th class="num">Taxable</th><th class="num">Tax</th><th class="num">Invoices</th></tr></thead>
              <tbody>${rows.map(([k, b]) => `<tr><td class="cell-main">${esc(k)}</td><td class="num">${qtyFmt(b.qty)}</td><td class="num">${money(b.taxable)}</td><td class="num">${money(b.tax)}</td><td class="num">${b.invoices.size}</td></tr>`).join('') || `<tr><td colspan="5">${UI.empty('No sales in this period')}</td></tr>`}</tbody></table></div>
          </div>
          <div class="card">
            <div class="card-head"><h3>Top items</h3></div>
            ${topItems.map(([code, x]) => `<div style="margin-bottom:9px">
              <div style="display:flex;justify-content:space-between;font-size:12.5px"><span><b>${esc(code)}</b> <span class="muted">${esc(x.name)}</span></span><b>${money0(x.value)}</b></div>
              <div class="bar" style="margin-top:4px"><i style="width:${(x.value / maxTop) * 100}%"></i></div></div>`).join('') || `<p class="muted">No sales yet.</p>`}
            <div class="card-head" style="margin-top:18px"><h3>Top suppliers</h3></div>
            ${topSuppliers.map(([k, x]) => `<div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid #f1f5f9;font-size:12.5px"><span>${esc(k)}</span><b>${money0(x.taxable)}</b></div>`).join('') || `<p class="muted">No purchases yet.</p>`}
          </div>
        </div>`;

      root.querySelector('#rpFrom').addEventListener('change', e => { from = e.target.value; draw(); });
      root.querySelector('#rpTo').addEventListener('change', e => { to = e.target.value; draw(); });
      root.querySelector('#rpGroup').addEventListener('change', e => { group = e.target.value; draw(); });
      root.querySelector('[data-export]').addEventListener('click', () => {
        downloadCSV(`sales-analysis-${group}-${to}.csv`, ['Group', 'Quantity', 'Taxable', 'Tax', 'Invoices'],
          rows.map(([k, b]) => [k, b.qty, b.taxable, b.tax, b.invoices.size]));
      });
    };
    draw();
  }
});

/* ---------------- CRM pipeline ---------------- */
App.register('crm', {
  title: 'CRM Pipeline',
  render(root) {
    const stages = ['New', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Lost'];
    const draw = () => {
      const leads = db.crmLeads || [];
      const openValue = r2(sum(leads.filter(l => !['Won', 'Lost'].includes(l.stage)), l => l.value));
      root.innerHTML = `${head('CRM Pipeline', 'Track opportunities before they become quotations and orders.', '<button class="btn btn-primary" data-new>New lead</button>')}
        <div class="cols-4" style="margin-bottom:16px">
          ${stat('Leads', leads.length, 'all time')}
          ${stat('Open pipeline', money0(openValue), 'estimated value')}
          ${stat('Won', money0(sum(leads.filter(l => l.stage === 'Won'), l => l.value)), leads.filter(l => l.stage === 'Won').length + ' deals', 'v-ok')}
          ${stat('Win rate', leads.length ? pct(leads.filter(l => l.stage === 'Won').length / leads.length * 100) : '—', 'won vs total')}
        </div>
        <div class="card" style="padding:0;overflow:hidden">
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Company</th><th>Contact</th><th>Stage</th><th class="num">Value</th><th>Follow-up</th><th></th></tr></thead>
            <tbody>${leads.slice().reverse().map(l => `<tr>
              <td class="cell-main">${esc(l.company)}</td>
              <td>${esc(l.contact || '—')}<div class="cell-sub">${esc(l.email || l.phone || '')}</div></td>
              <td>${badge(l.stage)}</td>
              <td class="num">${money(l.value || 0)}</td>
              <td>${l.followup ? fmtDate(l.followup) : '—'}</td>
              <td><div class="row-actions">
                <select data-stage="${l.id}" style="width:auto;padding:4px 6px;font-size:11.5px">${stages.map(s => `<option ${s === l.stage ? 'selected' : ''}>${s}</option>`).join('')}</select>
                <button class="btn btn-danger btn-sm" data-del="${l.id}">Delete</button></div></td></tr>`).join('') || `<tr><td colspan="6">${UI.empty('No leads yet', 'Add an opportunity to start your pipeline.')}</td></tr>`}</tbody></table></div>
        </div>`;

      root.querySelector('[data-new]').addEventListener('click', () => {
        UI.openModal({
          title: 'New lead', submitLabel: 'Add lead',
          body: `${F.row(F.input('company', 'Company / lead', '', { req: true }) + F.input('contact', 'Contact person', ''))}
            ${F.row(F.input('email', 'Email', '', { type: 'email' }) + F.input('phone', 'Phone', ''))}
            ${F.row(F.input('value', 'Estimated value (₹)', 0, { type: 'number', step: '0.01', min: 0 }) +
              F.select('stage', 'Stage', 'New', stages))}
            ${F.row(F.input('followup', 'Next follow-up', '', { type: 'date' }) + F.input('notes', 'Notes', ''))}`,
          onSubmit(f) {
            const company = v(f, 'company');
            if (!company) throw new Error('Company is required.');
            db.crmLeads.push({ id: uid('LEAD'), company, contact: v(f, 'contact'), email: v(f, 'email'), phone: v(f, 'phone'), value: nv(f, 'value'), stage: v(f, 'stage'), followup: v(f, 'followup'), notes: v(f, 'notes'), createdAt: new Date().toISOString() });
            Audit.log('CREATE', 'Lead', company, v(f, 'stage'));
            save(); draw(); UI.toast('Lead added.', 'ok');
          }
        });
      });
      root.querySelector('tbody').addEventListener('change', e => {
        const sel = e.target.closest('[data-stage]');
        if (!sel) return;
        const l = db.crmLeads.find(x => x.id === sel.dataset.stage);
        if (l) { l.stage = sel.value; Audit.log('UPDATE', 'Lead', l.company, l.stage); save(); draw(); }
      });
      root.querySelector('tbody').addEventListener('click', async e => {
        const dl = e.target.closest('[data-del]');
        if (!dl) return;
        const l = db.crmLeads.find(x => x.id === dl.dataset.del);
        if (!(await UI.confirm('Delete this lead?', { confirmLabel: 'Delete' }))) return;
        db.crmLeads = db.crmLeads.filter(x => x.id !== l.id); save(); draw();
      });
    };
    draw();
  }
});
