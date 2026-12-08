/* ============================================================
   Trade Flow ERP — customer & supplier portal
   Party accounts see only their own documents, supplied by the
   server; staff issue and revoke those logins from here.
   ============================================================ */
'use strict';

/* ---------- helpers ---------- */
function accountOf(partyId) {
  return (db.users || []).find(u => u.partyId === partyId) || null;
}
function partyContext() {
  const u = Session.user || {};
  const supplier = u.role === 'Supplier';
  return {
    supplier,
    party: byId(supplier ? 'suppliers' : 'customers', u.partyId) || { id: '', name: '' },
    side: supplier ? 'payment' : 'receipt',
    invColl: supplier ? 'purchaseInvoices' : 'salesInvoices',
    vchColl: supplier ? 'payments' : 'receipts',
    fk: supplier ? 'supplierId' : 'customerId',
    docKind: supplier ? 'purchaseInvoice' : 'salesInvoice',
    voucherWord: supplier ? 'Payment' : 'Receipt'
  };
}
function partyDocs(ctx) {
  if (!ctx.party.id) return [];
  return openDocs(ctx.side, ctx.party.id);
}
function docState(d, today) {
  if (d.balance <= 0.005) return 'Paid';
  if (d.due && d.due < today) return 'Overdue';
  if (d.paid > 0.005) return 'Partially Paid';
  return 'Unpaid';
}
function statementRows(ctx, from, to) {
  const list = [];
  partyDocs(ctx).forEach(d => {
    list.push({
      date: d.date || '', ref: d.ref, label: d.kind === 'opening' ? 'Opening balance' : 'Invoice',
      debit: d.total, credit: 0, due: d.due
    });
  });
  (db[ctx.vchColl] || []).forEach(v => {
    if (v.partyId !== ctx.party.id) return;
    list.push({
      date: v.date || '', ref: v.number,
      label: ctx.voucherWord + (v.mode ? ' · ' + v.mode : ''),
      debit: 0, credit: num(v.amount)
    });
  });
  list.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.ref).localeCompare(String(b.ref)));
  let running = 0;
  list.forEach(r => { running = r2(running + r.debit - r.credit); r.balance = running; });
  if (!from && !to) return list;
  const before = from ? list.filter(r => r.date < from) : [];
  const broughtForward = r2(sum(before, r => r.debit) - sum(before, r => r.credit));
  const rows = list.filter(r => (!from || r.date >= from) && (!to || r.date <= to));
  return [{ date: from || '', ref: '', label: 'Balance brought forward', debit: 0, credit: 0, balance: broughtForward, bf: true }, ...rows];
}

/* ---------- issuing a portal login (staff) ---------- */
const PartyAccount = {
  open(type, party) {
    const existing = (db.users || []).find(u => u.partyId === party.id && u.role === type);
    const where = type === 'Supplier' ? 'their bills, payments and statement' : 'their invoices, receipts and statement';
    UI.openModal({
      title: `${type} portal login — ${party.name}`,
      submitLabel: existing ? 'Update login' : 'Create login',
      body: `
        <div class="pill-note">${existing
          ? 'This party already has a login. Change the email, reset the password or pause access.'
          : 'The account sees only ' + where + ' with this company. No other records are shared.'}</div>
        ${F.row(
          F.input('email', 'Sign-in email', existing ? existing.email : (party.email || ''), { type: 'email', req: true }) +
          F.input('password', existing ? 'New password (optional)' : 'Password', '', { type: 'password', placeholder: existing ? 'Leave blank to keep current' : 'At least 6 characters', req: !existing })
        )}
        ${F.select('status', 'Access', existing ? existing.status : 'Active', ['Active', 'Inactive'])}
        <div class="muted" style="margin-top:4px">The portal is read-only: customers and suppliers cannot post entries or change documents.</div>`,
      async onSubmit(form) {
        const email = v(form, 'email');
        const password = v(form, 'password');
        if (!email) throw new Error('An email address is required.');
        if (!existing && password.length < 6) throw new Error('Set a password of at least 6 characters.');
        await API.call('POST', '/api/party-account', {
          partyType: type, partyId: party.id, email,
          password: password || undefined, status: v(form, 'status') || 'Active'
        });
        await Auth.reload();
        App.rerender();
        UI.toast(existing ? 'Portal login updated.' : `Portal login created for ${email}.`, 'ok');
      },
      footerLeft: existing ? `<button type="button" class="btn btn-danger btn-sm" id="revokePortal">Revoke access</button>` : '',
      onMount(wrap) {
        const revoke = wrap.querySelector('#revokePortal');
        if (!revoke) return;
        revoke.addEventListener('click', async () => {
          if (!(await UI.confirm(`Revoke the portal login for ${esc(party.name)}? The customer record stays.`, { confirmLabel: 'Revoke' }))) return;
          try {
            await API.del('/api/party-account', { partyId: party.id });
            await Auth.reload();
            wrap.closest('.modal-root').hidden = true;
            App.rerender();
            UI.toast('Portal login revoked.');
          } catch (err) { UI.toast(err.message, 'bad'); }
        });
      }
    });
  }
};

/* ---------- document viewer ---------- */
function openPortalDoc(kind, doc) {
  const t = docTotals(doc);
  const rows = (doc.lines || []).map((l, i) => {
    const x = lineCalc(l, doc.taxType);
    return `<tr>
      <td>${i + 1}</td>
      <td><div class="cell-main">${esc(l.code || '')}</div><div class="cell-sub">${esc(l.desc || '')}</div></td>
      <td class="num">${qtyFmt(x.q)} ${esc(l.uom || '')}</td>
      <td class="num">${money(x.rate)}</td>
      <td class="num">${money(x.taxable)}</td>
      <td class="num">${money(x.tax)}</td>
      <td class="num"><b>${money(x.total)}</b></td></tr>`;
  }).join('');
  UI.openModal({
    title: doc.number || 'Document',
    wide: true,
    submitLabel: 'Print / PDF',
    body: `<div class="table-wrap"><table>
        <thead><tr><th>#</th><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Taxable</th><th class="num">Tax</th><th class="num">Amount</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="7" class="muted" style="padding:16px">No lines</td></tr>'}</tbody>
      </table></div>
      <div class="totals" style="margin-top:14px">
        <div class="tr"><span>Taxable value</span><span>${money(t.taxable)}</span></div>
        <div class="tr"><span>CGST / SGST</span><span>${money(t.cgst + t.sgst)}</span></div>
        <div class="tr"><span>IGST</span><span>${money(t.igst)}</span></div>
        <div class="tr grand"><span>Total</span><span>${money(t.total)}</span></div>
      </div>
      <div class="kv" style="margin-top:14px">
        <div class="k">Document date</div><div class="v">${fmtDate(doc.date)}</div>
        <div class="k">Due date</div><div class="v">${fmtDate(doc.dueDate || doc.date)}</div>
        <div class="k">Status</div><div class="v">${esc(doc.status || '—')}</div>
      </div>`,
    async onSubmit() {
      printDocument(kind, doc);
      return false;
    }
  });
}

/* ============================================================
   Overview
   ============================================================ */
App.register('portal', {
  title: 'Overview',
  render(root) {
    const ctx = partyContext();
    const today = todayISO();
    const docs = partyDocs(ctx);
    const open = docs.filter(d => d.balance > 0.005);
    const overdue = open.filter(d => d.due && d.due < today);
    const vouchers = (db[ctx.vchColl] || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const billed = r2(sum(docs, d => d.total));
    const settled = r2(sum(vouchers, v => v.amount));
    const outstanding = r2(sum(open, d => d.balance));
    const company = db.company || {};
    const accountLine = [ctx.party.name || 'Your company', 'account ' + (ctx.party.code || '—')]
      .concat(company.name ? ['with ' + company.name] : []).join(' · ');

    root.innerHTML = `
      ${head(
        `Hello, ${(Session.user.name || 'there').split(' ')[0]}`,
        accountLine,
        `<button class="btn btn-ghost" data-go="portal-statement">Statement of account</button>
         <button class="btn btn-primary" data-go="portal-invoices">View all ${ctx.supplier ? 'bills' : 'invoices'}</button>`
      )}

      <div class="cols-4" style="margin-bottom:16px">
        ${stat('Outstanding', money(outstanding), `${open.length} open document${open.length === 1 ? '' : 's'}`, outstanding > 0 ? 'v-warn' : 'v-ok')}
        ${stat('Overdue', money(r2(sum(overdue, d => d.balance))), `${overdue.length} past due`, overdue.length ? 'v-bad' : '')}
        ${stat(`Total ${ctx.supplier ? 'billed to you' : 'invoiced'}`, money(billed), `${docs.length} document${docs.length === 1 ? '' : 's'}`)}
        ${stat(`${ctx.voucherWord}s recorded`, money(settled), vouchers.length ? `Last on ${fmtDate(vouchers[0].date)}` : 'None yet')}
      </div>

      <div class="cols-2">
        <div class="card" style="padding:0;overflow:hidden">
          <div class="card-head" style="padding:16px 16px 10px"><div><h3>Open ${ctx.supplier ? 'bills' : 'invoices'}</h3><div class="muted">Oldest first</div></div></div>
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Document</th><th>Due</th><th class="num">Balance</th><th></th></tr></thead>
            <tbody>${open.sort((a, b) => String(a.date).localeCompare(String(b.date))).map(d => `<tr>
              <td><div class="cell-main">${esc(d.ref)}</div><div class="cell-sub">${fmtDate(d.date)}</div></td>
              <td>${fmtDate(d.due)}<div class="cell-sub">${badge(docState(d, today))}</div></td>
              <td class="num"><b>${money(d.balance)}</b></td>
              <td class="num"><button class="btn btn-ghost btn-sm" data-doc="${d.id}">View</button></td>
            </tr>`).join('') || `<tr><td colspan="4">${UI.empty('Nothing outstanding', 'There are no unpaid documents on your account.')}</td></tr>`}</tbody>
          </table></div>
        </div>

        <div class="card" style="padding:0;overflow:hidden">
          <div class="card-head" style="padding:16px 16px 10px"><div><h3>Recent ${ctx.voucherWord.toLowerCase()}s</h3><div class="muted">Money ${ctx.supplier ? 'paid to us' : 'received from you'}</div></div></div>
          <div class="table-wrap" style="border:0"><table>
            <thead><tr><th>Reference</th><th>Date</th><th class="num">Amount</th></tr></thead>
            <tbody>${vouchers.slice(0, 6).map(v => `<tr>
              <td><div class="cell-main">${esc(v.number)}</div><div class="cell-sub">${esc(v.mode || v.reference || '')}</div></td>
              <td>${fmtDate(v.date)}</td>
              <td class="num"><b>${money(v.amount)}</b></td>
            </tr>`).join('') || `<tr><td colspan="3">${UI.empty('No payments yet')}</td></tr>`}</tbody>
          </table></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><div><h3>Account details</h3><div class="muted">Held by ${esc(company.name || 'the company')}</div></div>
          <button class="btn btn-ghost btn-sm" data-go="portal-profile">Update contact details</button></div>
        <div class="cols-3">
          <div class="kv">
            <div class="k">Account name</div><div class="v">${esc(ctx.party.name || '—')}</div>
            <div class="k">Account code</div><div class="v">${esc(ctx.party.code || '—')}</div>
            <div class="k">GSTIN</div><div class="v">${esc(ctx.party.gstin || '—')}</div>
          </div>
          <div class="kv">
            <div class="k">Contact</div><div class="v">${esc(ctx.party.phone || '—')}</div>
            <div class="k">Email</div><div class="v">${esc(ctx.party.email || '—')}</div>
            <div class="k">Sign-in</div><div class="v">${esc(Session.user.email)}</div>
          </div>
          <div class="kv">
            <div class="k">Address</div><div class="v">${esc(ctx.party.address || '—')}</div>
            <div class="k">City / state</div><div class="v">${esc([ctx.party.city, ctx.party.state].filter(Boolean).join(', ') || '—')}</div>
          </div>
        </div>
      </div>`;

    root.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => App.go(b.dataset.go)));
    root.querySelectorAll('[data-doc]').forEach(b => b.addEventListener('click', () => {
      const doc = (db[ctx.invColl] || []).find(d => d.id === b.dataset.doc);
      if (doc) openPortalDoc(ctx.docKind, doc);
    }));
  }
});

/* ============================================================
   Invoices / bills
   ============================================================ */
App.register('portal-invoices', {
  title: 'Invoices',
  render(root) {
    const ctx = partyContext();
    const today = todayISO();
    let q = '';
    const draw = () => {
      const docs = (db[ctx.invColl] || []).filter(d => d[ctx.fk] === ctx.party.id);
      const term = norm(q);
      const list = docs
        .filter(d => !term || [d.number, d.date, d.status].join(' ').toLowerCase().includes(term))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number)));
      const body = list.map(d => {
        const c = openDocs(ctx.side, ctx.party.id).find(x => x.id === d.id) || { total: invoiceTotal(d), paid: 0, balance: invoiceTotal(d), due: d.dueDate || d.date };
        return `<tr>
          <td><div class="cell-main">${esc(d.number)}</div><div class="cell-sub">${esc(d.paymentTerms || d.payment || '')}</div></td>
          <td>${fmtDate(d.date)}</td>
          <td>${fmtDate(c.due)}</td>
          <td class="num">${money(c.total)}</td>
          <td class="num">${money(c.paid)}</td>
          <td class="num"><b>${money(c.balance)}</b></td>
          <td>${badge(docState(c, today))}</td>
          <td class="num"><button class="btn btn-ghost btn-sm" data-doc="${d.id}">View</button></td>
        </tr>`;
      }).join('');
      root.querySelector('#pBody').innerHTML = body || `<tr><td colspan="8">${UI.empty(`No ${ctx.supplier ? 'bills' : 'invoices'} yet`, 'Documents issued to your account appear here.')}</td></tr>`;
      root.querySelector('#pCount').textContent = `${list.length} of ${docs.length}`;
    };
    const totalOpen = r2(sum(partyDocs(ctx), d => d.balance));

    root.innerHTML = `${head(
      ctx.supplier ? 'Bills from us' : 'Your invoices',
      ctx.supplier ? 'Every bill raised against your account, with settlement status.' : 'Every invoice issued to your account, with settlement status.',
      '<button class="btn btn-ghost" data-go="portal-statement">Statement of account</button>'
    )}
      <div class="card" style="padding:0;overflow:hidden">
        <div class="card-head" style="padding:16px 16px 10px">
          <div class="toolbar grow" style="max-width:360px"><input id="pSearch" placeholder="Search number or date…"/></div>
          <div class="toolbar"><span class="muted" id="pCount"></span><span class="badge ${totalOpen > 0 ? 'warn' : 'ok'}">Outstanding ${money(totalOpen)}</span></div>
        </div>
        <div class="table-wrap" style="border:0"><table>
          <thead><tr><th>Document</th><th>Date</th><th>Due</th><th class="num">Total</th><th class="num">Paid</th><th class="num">Balance</th><th>Status</th><th></th></tr></thead>
          <tbody id="pBody"></tbody>
        </table></div>
      </div>`;

    draw();
    root.querySelector('#pSearch').addEventListener('input', debounce(e => { q = e.target.value; draw(); }, 120));
    root.querySelector('#pBody').addEventListener('click', e => {
      const b = e.target.closest('[data-doc]');
      if (!b) return;
      const doc = (db[ctx.invColl] || []).find(d => d.id === b.dataset.doc);
      if (doc) openPortalDoc(ctx.docKind, doc);
    });
    const go = root.querySelector('[data-go]');
    if (go) go.addEventListener('click', () => App.go('portal-statement'));
  }
});

/* ============================================================
   Receipts / payments
   ============================================================ */
App.register('portal-payments', {
  title: 'Receipts',
  render(root) {
    const ctx = partyContext();
    const list = (db[ctx.vchColl] || []).filter(v => v.partyId === ctx.party.id)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.number).localeCompare(String(a.number)));
    const total = r2(sum(list, v => v.amount));
    const byIdMap = {};
    partyDocs(ctx).forEach(d => { byIdMap[d.id] = d.ref; });

    root.innerHTML = `${head(
      ctx.supplier ? 'Payments to us' : 'Receipts from you',
      'Each entry shows how the amount was applied against your documents.',
      '<button class="btn btn-ghost" data-go="portal-statement">Statement of account</button>'
    )}
      <div class="cols-3" style="margin-bottom:16px">
        ${stat('Entries', list.length, 'recorded')}
        ${stat('Total', money(total), 'settled')}
        ${stat('Unapplied', money(r2(sum(list, v => num(v.amount) - sum(v.allocations || [], a => a.amount)))), 'held as advance')}
      </div>
      <div class="card" style="padding:0;overflow:hidden">
        <div class="table-wrap" style="border:0"><table>
          <thead><tr><th>Reference</th><th>Date</th><th>Mode</th><th>Applied to</th><th class="num">Amount</th></tr></thead>
          <tbody>${list.map(v => `<tr>
            <td><div class="cell-main">${esc(v.number)}</div>${v.reference ? `<div class="cell-sub">${esc(v.reference)}</div>` : ''}</td>
            <td>${fmtDate(v.date)}</td>
            <td>${esc(v.mode || '—')}</td>
            <td class="cell-sub">${(v.allocations || []).map(a => esc(byIdMap[a.docId] || 'Document')).join(', ') || 'Advance on account'}</td>
            <td class="num"><b>${money(v.amount)}</b></td>
          </tr>`).join('') || `<tr><td colspan="5">${UI.empty('No payments recorded', 'Settlements against your account appear here.')}</td></tr>`}</tbody>
        </table></div>
      </div>`;

    const go = root.querySelector('[data-go]');
    if (go) go.addEventListener('click', () => App.go('portal-statement'));
  }
});

/* ============================================================
   Statement of account
   ============================================================ */
App.register('portal-statement', {
  title: 'Statement of account',
  render(root) {
    const ctx = partyContext();
    const today = todayISO();
    let from = '';
    let to = '';
    const draw = () => {
      const rows = statementRows(ctx, from, to);
      const closing = rows.length ? rows[rows.length - 1].balance : 0;
      root.querySelector('#stBody').innerHTML = rows.map(r => `<tr class="${r.bf ? 'is-bf' : ''}">
        <td>${r.date ? fmtDate(r.date) : '—'}</td>
        <td>${r.ref ? `<b>${esc(r.ref)}</b>` : '<span class="muted">—</span>'}<div class="cell-sub">${esc(r.label)}</div></td>
        <td class="num">${r.debit ? money(r.debit) : '—'}</td>
        <td class="num">${r.credit ? money(r.credit) : '—'}</td>
        <td class="num"><b>${money(r.balance)}</b></td>
      </tr>`).join('') || `<tr><td colspan="5">${UI.empty('Nothing to show', 'Adjust the date range or wait for your first document.')}</td></tr>`;
      root.querySelector('#stClosing').textContent = money(closing);
      root.querySelector('#stCount').textContent = `${rows.filter(r => !r.bf).length} movement${rows.filter(r => !r.bf).length === 1 ? '' : 's'}`;
    };

    root.innerHTML = `${head('Statement of account', `${ctx.party.name || ''} · ${ctx.party.code || ''}`, '<button class="btn btn-ghost" id="stPrint">Print / PDF</button>')}
      <div class="card">
        <div class="filter-bar" style="margin-bottom:14px">
          <label class="field" style="margin:0"><span>From</span><input type="date" id="stFrom" value="${from}" /></label>
          <label class="field" style="margin:0"><span>To</span><input type="date" id="stTo" value="${to}" /></label>
          <div class="toolbar"><button class="btn btn-ghost" id="stClear">All dates</button>
            <button class="btn btn-ghost" id="stToday">This year</button></div>
          <div class="toolbar" style="justify-content:flex-end"><span class="muted" id="stCount"></span></div>
        </div>
        <div class="table-wrap"><table>
          <thead><tr><th>Date</th><th>Document</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>
          <tbody id="stBody"></tbody>
        </table></div>
        <div class="totals" style="margin-top:14px">
          <div class="tr"><span>Closing balance</span><span id="stClosing"></span></div>
          <div class="tr"><span>As on</span><span>${fmtDate(to || today)}</span></div>
        </div>
      </div>`;

    draw();
    const rerun = () => { from = root.querySelector('#stFrom').value || ''; to = root.querySelector('#stTo').value || ''; draw(); };
    root.querySelector('#stFrom').addEventListener('change', rerun);
    root.querySelector('#stTo').addEventListener('change', rerun);
    root.querySelector('#stClear').addEventListener('click', () => {
      root.querySelector('#stFrom').value = ''; root.querySelector('#stTo').value = ''; rerun();
    });
    root.querySelector('#stToday').addEventListener('click', () => {
      root.querySelector('#stFrom').value = fyStartISO();
      root.querySelector('#stTo').value = todayISO();
      rerun();
    });
    root.querySelector('#stPrint').addEventListener('click', () => {
      printStatement(ctx, statementRows(ctx, from, to), from, to);
    });
  }
});

function printStatement(ctx, rows, from, to) {
  const c = db.company || {};
  const closing = rows.length ? rows[rows.length - 1].balance : 0;
  const html = `<div style="font-family:Inter,Arial,sans-serif;color:#111318;padding:28px;max-width:900px;margin:0 auto">
    ${companyBlock('STATEMENT OF ACCOUNT', { number: ctx.party.code || '', date: to || todayISO() })}
    <div style="margin-top:18px;border:1px solid #e2e2dc;border-radius:8px;padding:12px">
      <div style="font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#6f7680;font-weight:700">Account</div>
      <div style="font-weight:700;margin-top:4px">${esc(ctx.party.name || '')}</div>
      <div style="font-size:12px;color:#3b4148;white-space:pre-line">${esc(ctx.party.address || '')}</div>
      <div style="font-size:12px;color:#3b4148">${esc([ctx.party.city, ctx.party.state].filter(Boolean).join(', '))}</div>
      ${ctx.party.gstin ? `<div style="font-size:12px;color:#3b4148">GSTIN: ${esc(ctx.party.gstin)}</div>` : ''}
      <div style="font-size:12px;color:#3b4148;margin-top:6px">Period: ${from ? fmtDate(from) : 'beginning'} to ${to ? fmtDate(to) : fmtDate(todayISO())}</div>
    </div>
    <table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:12px">
      <thead><tr style="background:#f4f4ef">
        <th style="border:1px solid #e2e2dc;padding:6px 8px;text-align:left">Date</th>
        <th style="border:1px solid #e2e2dc;padding:6px 8px;text-align:left">Document</th>
        <th style="border:1px solid #e2e2dc;padding:6px 8px;text-align:right">Debit</th>
        <th style="border:1px solid #e2e2dc;padding:6px 8px;text-align:right">Credit</th>
        <th style="border:1px solid #e2e2dc;padding:6px 8px;text-align:right">Balance</th>
      </tr></thead>
      <tbody>${rows.map(r => `<tr>
        <td style="border:1px solid #e2e2dc;padding:6px 8px">${r.date ? esc(fmtDate(r.date)) : ''}</td>
        <td style="border:1px solid #e2e2dc;padding:6px 8px">${esc(r.ref ? r.ref + ' — ' : '')}${esc(r.label)}</td>
        <td style="border:1px solid #e2e2dc;padding:6px 8px;text-align:right">${r.debit ? esc(money(r.debit)) : ''}</td>
        <td style="border:1px solid #e2e2dc;padding:6px 8px;text-align:right">${r.credit ? esc(money(r.credit)) : ''}</td>
        <td style="border:1px solid #e2e2dc;padding:6px 8px;text-align:right">${esc(money(r.balance))}</td>
      </tr>`).join('')}</tbody>
    </table>
    <div style="display:flex;justify-content:flex-end;margin-top:12px">
      <div style="font-size:13px;font-weight:700">Closing balance: ${esc(money(closing))}</div>
    </div>
    <div style="font-size:11px;color:#6f7680;margin-top:22px">This is a computer-generated statement from ${esc(c.name || 'the company')}.</div>
  </div>`;
  document.body.classList.add('is-printing');
  UI.print(html);
  setTimeout(() => document.body.classList.remove('is-printing'), 800);
}

/* ============================================================
   Company details (editable by the party)
   ============================================================ */
App.register('portal-profile', {
  title: 'Company details',
  render(root) {
    const ctx = partyContext();
    const p = ctx.party;
    root.innerHTML = `${head('Company details', 'Keep your contact and billing details current.')}
      <div class="cols-2">
        <div class="card">
          <div class="card-head"><div><h3>Billing details</h3><div class="muted">Used on documents issued to you</div></div></div>
          <form id="profileForm">
            <div class="field-row">
              ${F.input('name', 'Company name', p.name, { req: true })}
              ${F.input('gstin', 'GSTIN', p.gstin)}
            </div>
            <div class="field-row">
              ${F.input('phone', 'Phone', p.phone)}
              ${F.input('email', 'Billing email', p.email, { type: 'email' })}
            </div>
            ${F.textarea('address', 'Address', p.address, { rows: 2 })}
            <div class="field-row">
              ${F.input('city', 'City', p.city)}
              ${F.input('state', 'State', p.state, { placeholder: 'Tamil Nadu' })}
            </div>
            ${ctx.supplier ? F.input('contactPerson', 'Contact person', p.contactPerson) : ''}
            <div class="toolbar"><button class="btn btn-primary" type="submit">Save details</button>
              <span class="muted">Changes are visible to the company immediately.</span></div>
          </form>
        </div>
        <div class="stack">
          <div class="card">
            <div class="card-head"><div><h3>Sign-in</h3><div class="muted">Managed by the company</div></div></div>
            <div class="kv">
              <div class="k">Email</div><div class="v">${esc(Session.user.email)}</div>
              <div class="k">Access</div><div class="v">${ctx.supplier ? 'Supplier portal' : 'Customer portal'}</div>
              <div class="k">Account code</div><div class="v">${esc(p.code || '—')}</div>
              <div class="k">Status</div><div class="v">${esc(Session.user.status)}</div>
            </div>
            <p class="muted" style="margin-top:12px">To change your sign-in email or password, contact the company administrator.</p>
          </div>
          <div class="card">
            <div class="card-head"><div><h3>Need something?</h3></div></div>
            <div class="kv">
              <div class="k">Company</div><div class="v">${esc((db.company || {}).name || '—')}</div>
              <div class="k">Phone</div><div class="v">${esc((db.company || {}).phone || '—')}</div>
              <div class="k">Email</div><div class="v">${esc((db.company || {}).email || '—')}</div>
            </div>
          </div>
        </div>
      </div>`;

    root.querySelector('#profileForm').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      const btn = f.querySelector('button[type=submit]');
      if (btn) btn.disabled = true;
      try {
        const res = await API.call('POST', '/api/party-profile', {
          name: v(f, 'name'), gstin: v(f, 'gstin'), phone: v(f, 'phone'), email: v(f, 'email'),
          address: v(f, 'address'), city: v(f, 'city'), state: v(f, 'state'),
          contactPerson: v(f, 'contactPerson')
        });
        Sync.adopt(res);
        UI.toast('Your details were saved.', 'ok');
        App.rerender();
      } catch (err) {
        UI.toast(err.message, 'bad');
      } finally { if (btn) btn.disabled = false; }
    });
  }
});
