/* ============================================================
   Trade Flow ERP — domain engine: tax, documents, stock
   ============================================================ */
'use strict';

/* ---------------- tax & line maths ---------------- */
function taxModeFor(stateOfParty) {
  const co = norm(db.company.state || '');
  const ps = norm(stateOfParty || '');
  if (!co || !ps) return 'INTER';
  return co === ps ? 'INTRA' : 'INTER';
}
function lineCalc(line, mode) {
  const q = num(line.qty), rate = num(line.rate), discPct = num(line.discount);
  const sub = r2(q * rate);
  const disc = r2(sub * discPct / 100);
  const taxable = r2(sub - disc);
  const cgst = mode === 'INTRA' ? r2(taxable * num(line.cgst) / 100) : 0;
  const sgst = mode === 'INTRA' ? r2(taxable * num(line.sgst) / 100) : 0;
  const igst = mode === 'INTER' ? r2(taxable * num(line.igst) / 100) : 0;
  return { q, rate, sub, disc, taxable, cgst, sgst, igst, tax: r2(cgst + sgst + igst), total: r2(taxable + cgst + sgst + igst) };
}
function docTotals(doc) {
  const mode = doc.taxType || 'INTRA';
  const t = { sub: 0, disc: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0, total: 0, qty: 0 };
  (doc.lines || []).forEach(l => {
    const x = lineCalc(l, mode);
    t.sub += x.sub; t.disc += x.disc; t.taxable += x.taxable;
    t.cgst += x.cgst; t.sgst += x.sgst; t.igst += x.igst; t.tax += x.tax; t.total += x.total; t.qty += x.q;
  });
  Object.keys(t).forEach(k => t[k] = r2(t[k]));
  return t;
}

/* ---------------- stock ---------------- */
function stockCounts(inv) {
  if (!inv || inv.status === 'Cancelled') return false;
  if (!db.settings.stockIncludeDraft && inv.status === 'Draft') return false;
  return true;
}
function stockMovements() {
  const mv = [];
  let seq = 0;
  (db.stockAdjustments || []).forEach(a => {
    const isOut = a.type === 'Decrease';
    const q = num(a.qty);
    mv.push({
      seq: seq++, date: a.date || '', itemId: a.itemId, warehouseId: a.warehouseId || '',
      type: a.type === 'Opening' ? 'Opening' : (isOut ? 'Adjustment out' : 'Adjustment in'),
      ref: a.reason || a.type, refId: a.id, party: a.reason || '',
      qIn: isOut ? 0 : q, qOut: isOut ? q : 0, rate: num(a.rate), kind: 'adj',
      order: a.type === 'Opening' ? 0 : (isOut ? 2 : 1)
    });
  });
  (db.purchaseInvoices || []).forEach(inv => {
    if (!stockCounts(inv)) return;
    const sup = byId('suppliers', inv.supplierId);
    (inv.lines || []).forEach(l => {
      if (!l.itemId) return;
      mv.push({
        seq: seq++, date: inv.date || '', itemId: l.itemId, warehouseId: inv.warehouseId || '',
        type: 'Purchase', ref: inv.number, refId: inv.id, party: sup ? sup.name : '',
        qIn: num(l.qty), qOut: 0, rate: r2(num(l.rate) * (1 - num(l.discount) / 100)), kind: 'pinv', order: 1
      });
    });
  });
  (db.salesInvoices || []).forEach(inv => {
    if (!stockCounts(inv)) return;
    const cust = byId('customers', inv.customerId);
    (inv.lines || []).forEach(l => {
      if (!l.itemId) return;
      mv.push({
        seq: seq++, date: inv.date || '', itemId: l.itemId, warehouseId: inv.warehouseId || '',
        type: 'Sale', ref: inv.number, refId: inv.id, party: cust ? cust.name : '',
        qIn: 0, qOut: num(l.qty), rate: r2(num(l.rate) * (1 - num(l.discount) / 100)), kind: 'sinv', order: 2
      });
    });
  });
  mv.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.order - b.order || a.seq - b.seq);
  return mv;
}
function stockCompute(from, to, opts) {
  opts = opts || {};
  const mv = stockMovements().filter(m => (!opts.warehouseId || m.warehouseId === opts.warehouseId) && (!opts.itemId || m.itemId === opts.itemId));
  const map = {};
  (db.items || []).forEach(i => { map[i.id] = { item: i, qty: 0, avg: 0, open: null, in: 0, out: 0, adj: 0, moved: false }; });
  mv.forEach(m => {
    const st = map[m.itemId];
    if (!st || (to && m.date > to)) return;
    const inPeriod = !from || m.date >= from;
    if (inPeriod && st.open === null) st.open = st.qty;
    if (m.qIn > 0) {
      const rate = m.rate > 0 ? m.rate : st.avg;
      st.avg = st.qty <= 0 ? rate : ((st.qty * st.avg) + (m.qIn * rate)) / (st.qty + m.qIn);
      st.qty = r4(st.qty + m.qIn);
      if (inPeriod) { st.moved = true; if (m.kind === 'adj') st.adj += m.qIn; else st.in += m.qIn; }
    }
    if (m.qOut > 0) {
      st.qty = r4(st.qty - m.qOut);
      if (inPeriod) { st.moved = true; if (m.kind === 'adj') st.adj -= m.qOut; else st.out += m.qOut; }
    }
  });
  Object.values(map).forEach(st => {
    if (st.open === null) st.open = st.qty;
    st.value = r2(st.qty > 0 ? st.qty * st.avg : 0);
  });
  return map;
}
function stockQty(itemId) {
  const m = stockCompute('', '9999-12-31');
  return m[itemId] ? m[itemId].qty : 0;
}
function stockValueTotal() {
  return r2(Object.values(stockCompute('', '9999-12-31')).reduce((a, s) => a + s.value, 0));
}
function stockStatus(q, reorder) {
  if (q < 0) return ['Negative', 'bad'];
  if (q === 0) return ['Out of stock', 'bad'];
  if (num(reorder) > 0 && q <= num(reorder)) return ['Low stock', 'warn'];
  return ['In stock', 'ok'];
}
/* reserved qty on open sales orders / ordered qty on open purchase orders */
function orderBalanceMaps() {
  const res = {}, ord = {};
  (db.salesOrders || []).forEach(so => {
    if (so.status === 'Cancelled') return;
    soBilling(so).forEach(b => {
      const line = (so.lines || []).find(l => l.lid === b.lid);
      if (line && line.itemId && b.balance > 0) res[line.itemId] = r4((res[line.itemId] || 0) + b.balance);
    });
  });
  (db.purchaseOrders || []).forEach(po => {
    if (po.status === 'Cancelled') return;
    poBilling(po).forEach(b => {
      const line = (po.lines || []).find(l => l.lid === b.lid);
      if (line && line.itemId && b.balance > 0) ord[line.itemId] = r4((ord[line.itemId] || 0) + b.balance);
    });
  });
  return { res, ord };
}

/* ---------------- order → invoice billing ---------------- */
function ensureLineIds(doc) {
  (doc.lines || []).forEach((l, i) => { if (!l.lid) l.lid = 'L' + (i + 1); });
  return doc;
}
function billingFor(order, invColl, fk, orderIdKey, invId) {
  const invs = (db[invColl] || []).filter(i => i[orderIdKey] === order.id && i.status !== 'Cancelled' && i.id !== invId);
  return (order.lines || []).map(l => {
    const ordered = num(l.qty);
    const billed = r2(invs.reduce((t, inv) => t + (inv.lines || [])
      .filter(x => x[fk] === l.lid)
      .reduce((a, x) => a + num(x.qty), 0), 0));
    return { lid: l.lid, ordered, billed, balance: Math.max(0, r4(ordered - billed)) };
  });
}
function soBilling(so, invId) { return billingFor(so, 'salesInvoices', 'soLineId', 'salesOrderId', invId); }
function poBilling(po, invId) { return billingFor(po, 'purchaseInvoices', 'poLineId', 'purchaseOrderId', invId); }
function billingTotals(list) {
  return {
    ordered: r4(sum(list, x => x.ordered)),
    billed: r4(sum(list, x => x.billed)),
    balance: r4(sum(list, x => x.balance))
  };
}

/* ---------------- settlements ---------------- */
function invoiceTotal(inv) { return docTotals(inv).total; }
function allocatedTo(side, docId, asOn, skipVoucherId) {
  const list = side === 'receipt' ? db.receipts : db.payments;
  return r2((list || []).reduce((t, vch) => {
    if (vch.id === skipVoucherId) return t;
    if (asOn && vch.date > asOn) return t;
    return t + (vch.allocations || []).filter(a => a.docId === docId).reduce((a, x) => a + num(x.amount), 0);
  }, 0));
}
function settledStatus(side, inv) {
  if (!inv) return;
  if (inv.status === 'Cancelled') return;
  const total = invoiceTotal(inv);
  const paid = allocatedTo(side, inv.id);
  const base = inv.status === 'Paid' || inv.status === 'Partially Paid' ? 'Submitted' : inv.status;
  if (total > 0 && paid >= total - 0.005) inv.status = 'Paid';
  else if (paid > 0.005) inv.status = 'Partially Paid';
  else inv.status = base || 'Submitted';
}
function syncAllSettlements() {
  (db.salesInvoices || []).forEach(i => settledStatus('receipt', i));
  (db.purchaseInvoices || []).forEach(i => settledStatus('payment', i));
}
/* open documents of a party (invoices + opening balances) */
function openDocs(side, partyId, asOn, skipVoucherId) {
  const isRec = side === 'receipt';
  const docs = [];
  const invs = (isRec ? db.salesInvoices : db.purchaseInvoices).filter(i =>
    (isRec ? i.customerId : i.supplierId) === partyId && i.status !== 'Cancelled' && (!asOn || i.date <= asOn));
  invs.forEach(i => {
    const total = invoiceTotal(i);
    const paid = allocatedTo(side, i.id, asOn, skipVoucherId);
    docs.push({
      id: i.id, kind: 'invoice', ref: i.number, date: i.date || '', due: i.dueDate || i.date || '',
      total, paid, balance: r2(total - paid), partyId
    });
  });
  (db.partyOpening || []).filter(o => o.partyId === partyId && o.partyType === (isRec ? 'Customer' : 'Supplier') && (!asOn || o.date <= asOn))
    .forEach(o => {
      const total = r2(num(o.amount));
      const paid = allocatedTo(side, o.id, asOn, skipVoucherId);
      docs.push({ id: o.id, kind: 'opening', ref: 'Opening balance', date: o.date || '', due: o.date || '', total, paid, balance: r2(total - paid), partyId });
    });
  return docs.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.ref).localeCompare(String(b.ref)));
}
function partyAdvance(side, partyId, asOn) {
  const list = side === 'receipt' ? db.receipts : db.payments;
  return r2((list || []).filter(v => v.partyId === partyId && v.kind !== 'Expense' && (!asOn || v.date <= asOn))
    .reduce((a, v) => a + num(v.amount) - sum(v.allocations || [], x => x.amount), 0));
}

/* ---------------- COGS (weighted average) ---------------- */
function cogsBetween(from, to) {
  const map = {};
  (db.items || []).forEach(i => { map[i.id] = { qty: 0, avg: 0 }; });
  let total = 0;
  stockMovements().forEach(m => {
    const st = map[m.itemId];
    if (!st) return;
    if (m.qIn > 0) {
      const rate = m.rate > 0 ? m.rate : st.avg;
      st.avg = st.qty <= 0 ? rate : ((st.qty * st.avg) + (m.qIn * rate)) / (st.qty + m.qIn);
      st.qty = r4(st.qty + m.qIn);
    }
    if (m.qOut > 0) {
      const cost = r2(m.qOut * st.avg);
      st.qty = r4(st.qty - m.qOut);
      if (m.kind === 'sinv' && m.date >= from && m.date <= to) total += cost;
    }
  });
  return r2(total);
}

/* ---------------- printable documents ---------------- */
function companyBlock(title, doc) {
  const c = db.company || {};
  return `<div style="display:flex;justify-content:space-between;gap:24px;align-items:flex-start">
    <div>
      ${c.logo ? `<img src="${c.logo}" style="max-height:64px;max-width:180px;object-fit:contain;margin-bottom:8px" alt=""/>` : ''}
      <div style="font-size:19px;font-weight:700;color:#0f172a">${esc(c.name || 'Your Company')}</div>
      <div style="font-size:12px;color:#475569;white-space:pre-line;margin-top:4px">${esc(c.address || '')}</div>
      <div style="font-size:12px;color:#475569">${esc([c.city, c.state, c.pincode].filter(Boolean).join(', '))}</div>
      <div style="font-size:12px;color:#475569;margin-top:4px">
        ${c.gstin ? 'GSTIN: ' + esc(c.gstin) + '<br/>' : ''}
        ${c.phone ? esc(c.phone) + ' &nbsp;' : ''}${c.email ? esc(c.email) : ''}
      </div>
    </div>
    <div style="text-align:right">
      <div style="font-size:22px;font-weight:700;letter-spacing:.02em;color:#312e81">${esc(title)}</div>
      <div style="font-size:12px;color:#475569;margin-top:6px">${esc(doc.number || '')}</div>
      <div style="font-size:12px;color:#475569">Date: ${esc(fmtDate(doc.date))}</div>
      ${doc.dueDate ? `<div style="font-size:12px;color:#475569">Due: ${esc(fmtDate(doc.dueDate))}</div>` : ''}
    </div>
  </div>`;
}
function printDocument(kind, doc) {
  const c = db.company || {};
  const titles = { quotation: 'QUOTATION', salesOrder: 'SALES ORDER', salesInvoice: 'TAX INVOICE', purchaseOrder: 'PURCHASE ORDER', purchaseInvoice: 'PURCHASE INVOICE' };
  const isPurchase = kind === 'purchaseOrder' || kind === 'purchaseInvoice';
  const party = isPurchase ? byId('suppliers', doc.supplierId) : byId('customers', doc.customerId);
  const t = docTotals(doc);
  const mode = doc.taxType === 'INTRA' ? 'Intra-state (CGST + SGST)' : 'Inter-state (IGST)';
  const rows = (doc.lines || []).map((l, i) => {
    const x = lineCalc(l, doc.taxType);
    return `<tr>
      <td style="border:1px solid #e2e8f0;padding:6px 8px">${i + 1}</td>
      <td style="border:1px solid #e2e8f0;padding:6px 8px"><b>${esc(l.code || '')}</b><br/><span style="color:#64748b;font-size:11px">${esc(l.desc || '')}</span></td>
      <td style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right">${qtyFmt(x.q)}</td>
      <td style="border:1px solid #e2e8f0;padding:6px 8px">${esc(l.uom || 'Nos')}</td>
      <td style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right">${money(x.rate)}</td>
      <td style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right">${x.disc ? money(x.disc) : '—'}</td>
      <td style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right">${money(x.taxable)}</td>
      <td style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right">${money(x.tax)}</td>
      <td style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right"><b>${money(x.total)}</b></td>
    </tr>`;
  }).join('');
  const html = `<div style="font-family:Inter,Arial,sans-serif;color:#0f172a;padding:28px;max-width:900px;margin:0 auto">
    ${companyBlock(titles[kind], doc)}
    <div style="display:flex;gap:20px;margin-top:22px">
      <div style="flex:1;border:1px solid #e2e8f0;border-radius:8px;padding:12px">
        <div style="font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#64748b;font-weight:700">${isPurchase ? 'Supplier' : 'Bill to'}</div>
        <div style="font-weight:700;margin-top:4px">${esc(party ? party.name : '—')}</div>
        <div style="font-size:12px;color:#475569;white-space:pre-line">${esc(party ? party.address || '' : '')}</div>
        <div style="font-size:12px;color:#475569">${esc(party ? [party.city, party.state].filter(Boolean).join(', ') : '')}</div>
        <div style="font-size:12px;color:#475569">${party && party.gstin ? 'GSTIN: ' + esc(party.gstin) : ''}</div>
      </div>
      <div style="width:250px;border:1px solid #e2e8f0;border-radius:8px;padding:12px;font-size:12px">
        <div style="display:flex;justify-content:space-between;padding:3px 0"><span style="color:#64748b">Tax mode</span><b>${mode}</b></div>
        <div style="display:flex;justify-content:space-between;padding:3px 0"><span style="color:#64748b">Status</span><b>${esc(doc.status || '—')}</b></div>
        <div style="display:flex;justify-content:space-between;padding:3px 0"><span style="color:#64748b">Payment terms</span><b>${esc(doc.paymentTerms || doc.payment || '—')}</b></div>
        ${doc.warehouseId ? `<div style="display:flex;justify-content:space-between;padding:3px 0"><span style="color:#64748b">Warehouse</span><b>${esc(nameOf('warehouses', doc.warehouseId))}</b></div>` : ''}
      </div>
    </div>
    <table style="width:100%;border-collapse:collapse;margin-top:18px;font-size:12px">
      <thead><tr style="background:#f1f5f9">
        <th style="border:1px solid #e2e8f0;padding:6px 8px;text-align:left">#</th>
        <th style="border:1px solid #e2e8f0;padding:6px 8px;text-align:left">Item</th>
        <th style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right">Qty</th>
        <th style="border:1px solid #e2e8f0;padding:6px 8px;text-align:left">UOM</th>
        <th style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right">Rate</th>
        <th style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right">Discount</th>
        <th style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right">Taxable</th>
        <th style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right">Tax</th>
        <th style="border:1px solid #e2e8f0;padding:6px 8px;text-align:right">Total</th>
      </tr></thead>
      <tbody>${rows || '<tr><td colspan="9" style="border:1px solid #e2e8f0;padding:10px;text-align:center;color:#64748b">No items</td></tr>'}</tbody>
    </table>
    <div style="display:flex;justify-content:space-between;gap:24px;margin-top:16px">
      <div style="flex:1;font-size:12px;color:#475569">
        ${doc.notes ? `<div><b style="color:#0f172a">Notes / terms</b><div style="white-space:pre-line;margin-top:3px">${esc(doc.notes)}</div></div>` : ''}
        <div style="margin-top:14px;padding-top:20px;border-top:1px dashed #cbd5e1">For ${esc(c.name || 'Company')}<br/><br/><br/>Authorised signatory</div>
      </div>
      <div style="width:280px;font-size:12.5px">
        <div style="display:flex;justify-content:space-between;padding:4px 0"><span>Subtotal</span><span>${money(t.sub)}</span></div>
        <div style="display:flex;justify-content:space-between;padding:4px 0"><span>Discount</span><span>${money(t.disc)}</span></div>
        <div style="display:flex;justify-content:space-between;padding:4px 0;border-top:1px solid #e2e8f0"><span>Taxable value</span><span>${money(t.taxable)}</span></div>
        ${doc.taxType === 'INTRA'
          ? `<div style="display:flex;justify-content:space-between;padding:4px 0"><span>CGST</span><span>${money(t.cgst)}</span></div>
             <div style="display:flex;justify-content:space-between;padding:4px 0"><span>SGST</span><span>${money(t.sgst)}</span></div>`
          : `<div style="display:flex;justify-content:space-between;padding:4px 0"><span>IGST</span><span>${money(t.igst)}</span></div>`}
        <div style="display:flex;justify-content:space-between;padding:8px 0;border-top:2px solid #0f172a;margin-top:6px;font-size:15px;font-weight:700">
          <span>Grand total</span><span>${money(t.total)}</span></div>
        <div style="font-size:11px;color:#64748b;margin-top:10px">Amount in words: ${esc(amountInWords(t.total))}</div>
      </div>
    </div>
  </div>`;
  document.body.classList.add('is-printing');
  UI.print(html);
  setTimeout(() => document.body.classList.remove('is-printing'), 800);
  Audit.log('PRINT', titles[kind], doc.number, '');
}
function amountInWords(amount) {
  const a = Math.floor(Number(amount) || 0);
  if (!a) return 'Zero rupees only';
  const ones = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
  const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
  const two = n => n < 20 ? ones[n] : tens[Math.floor(n / 10)] + (n % 10 ? '-' + ones[n % 10] : '');
  const three = n => n >= 100 ? ones[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + two(n % 100) : '') : two(n);
  const parts = [];
  const crore = Math.floor(a / 10000000);
  const lakh = Math.floor((a % 10000000) / 100000);
  const thousand = Math.floor((a % 100000) / 1000);
  const rest = a % 1000;
  if (crore) parts.push(three(crore) + ' crore');
  if (lakh) parts.push(three(lakh) + ' lakh');
  if (thousand) parts.push(three(thousand) + ' thousand');
  if (rest) parts.push(three(rest));
  const s = parts.join(' ').replace(/\s+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1) + ' rupees only';
}
