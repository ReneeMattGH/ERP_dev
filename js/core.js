/* ============================================================
   Trade Flow ERP — core: storage, auth, sync, UI, router
   ============================================================ */
'use strict';

const STORE_KEY = 'tradeflow_erp_state_v1';
const SESSION_KEY = 'tradeflow_erp_session';
const DB_VERSION = 1;

/* ---------- small SHA-256 (sync) ---------- */
function sha256(ascii) {
  ascii = unescape(encodeURIComponent(String(ascii)));
  function rr(v, a) { return (v >>> a) | (v << (32 - a)); }
  const maxWord = Math.pow(2, 32);
  let result = '', words = [], asciiBitLength = ascii.length * 8;
  let hash = sha256.h = sha256.h || [], k = sha256.k = sha256.k || [], primeCounter = k.length;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (Math.pow(candidate, .5) * maxWord) | 0;
      k[primeCounter++] = (Math.pow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  ascii += '\x80';
  while (ascii.length % 64 - 56) ascii += '\x00';
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    if (j >> 8) return '';
    words[i >> 2] |= j << ((3 - i) % 4) * 8;
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;
  for (let j = 0; j < words.length;) {
    const w = words.slice(j, j += 16), oldHash = hash;
    hash = hash.slice(0, 8);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2], a = hash[0], e = hash[4];
      const temp1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ ((~e) & hash[6])) + k[i]
        + (w[i] = (i < 16) ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
      const temp2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(temp1 + temp2) | 0].concat(hash);
      hash[4] = (hash[4] + temp1) | 0;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + oldHash[i]) | 0;
  }
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (hash[i] >> (j * 8)) & 255;
      result += ((b < 16) ? 0 : '') + b.toString(16);
    }
  }
  return result;
}
function hashPassword(password, salt) { return sha256(salt + '::' + password); }
function makeSalt() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }

/* ---------- helpers ---------- */
const num = v => { const n = Number(String(v ?? '').replace(/,/g, '')); return isFinite(n) ? n : 0; };
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const r4 = n => Math.round((Number(n) || 0) * 10000) / 10000;
const uid = p => (p || 'ID') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = v => String(v ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const norm = v => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const pad2 = n => String(n).padStart(2, '0');
function todayISO() { const d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function addDays(iso, days) { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + days); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
  if (isNaN(d)) return esc(iso);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}
function monthKey(iso) { return String(iso || '').slice(0, 7); }
function daysBetween(from, to) {
  const p = s => { const [y, m, d] = String(s).split('-').map(Number); return Date.UTC(y, (m || 1) - 1, d || 1) / 86400000; };
  return Math.round(p(to) - p(from));
}
const money = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0);
const money0 = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(n) || 0);
const qtyFmt = n => { const v = r4(n); return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''); };
const pct = n => (Number(n) || 0).toFixed(2) + '%';
function fyStartISO() { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return y + '-04-01'; }
function sum(arr, fn) { return arr.reduce((a, x) => a + (Number(fn ? fn(x) : x) || 0), 0); }
function byId(coll, id) { return (db[coll] || []).find(x => x.id === id); }
function nameOf(coll, id, key) { const x = byId(coll, id); return x ? (x[key || 'name'] || '') : ''; }

/* ---------- database ---------- */
function blankDb() {
  return {
    meta: { version: DB_VERSION, createdAt: new Date().toISOString() },
    users: [], company: {}, settings: { stockIncludeDraft: false, currency: 'INR' },
    customers: [], suppliers: [], items: [], warehouses: [], territories: [], salesPersons: [], employees: [],
    quotations: [], salesOrders: [], salesInvoices: [], purchaseOrders: [], purchaseInvoices: [],
    stockAdjustments: [], receipts: [], payments: [], partyOpening: [], bankAccounts: [],
    journalEntries: [], financeAccounts: [], boms: [], workOrders: [], productionEntries: [],
    attendance: [], leaves: [], payroll: [], crmLeads: [], expenseClaims: [], auditTrail: []
  };
}

function seedAdmin(state) {
  const salt = 'sys-admin-salt';
  state.users.push({
    id: 'USR_ADMIN', email: 'admin@gmail.com', name: 'Administrator', company: '',
    role: 'Admin', status: 'Active', salt, passHash: hashPassword('admin@1234', salt),
    createdAt: new Date().toISOString()
  });
  state.bankAccounts.push({ id: 'ACC_CASH', name: 'Cash in Hand', type: 'Cash', opening: 0 });
  state.bankAccounts.push({ id: 'ACC_BANK', name: 'Bank Account', type: 'Bank', opening: 0 });
  state.financeAccounts = [
    { id: 'FA-CASH', code: '1000', name: 'Cash in Hand', type: 'Asset', system: true },
    { id: 'FA-BANK', code: '1010', name: 'Bank Accounts', type: 'Asset', system: true },
    { id: 'FA-AR', code: '1100', name: 'Accounts Receivable', type: 'Asset', system: true },
    { id: 'FA-INV', code: '1200', name: 'Inventory', type: 'Asset', system: true },
    { id: 'FA-AP', code: '2000', name: 'Accounts Payable', type: 'Liability', system: true },
    { id: 'FA-GSTOUT', code: '2100', name: 'Output GST', type: 'Liability', system: true },
    { id: 'FA-GSTIN', code: '1210', name: 'Input GST', type: 'Asset', system: true },
    { id: 'FA-CAP', code: '3000', name: 'Capital', type: 'Equity', system: true },
    { id: 'FA-SALES', code: '4000', name: 'Sales', type: 'Income', system: true },
    { id: 'FA-COGS', code: '5000', name: 'Cost of Goods Sold', type: 'Expense', system: true },
    { id: 'FA-OPEX', code: '6000', name: 'Operating Expenses', type: 'Expense', system: true }
  ];
  return state;
}

function loadDb() {
  let state = null;
  try { state = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { state = null; }
  if (!state || typeof state !== 'object') {
    state = seedAdmin(blankDb());
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* storage blocked */ }
  }
  const base = blankDb();
  Object.keys(base).forEach(k => {
    if (state[k] === undefined) state[k] = base[k];
    else if (Array.isArray(base[k]) && !Array.isArray(state[k])) state[k] = [];
  });
  if (!state.users.some(u => u.email === 'admin@gmail.com')) seedAdmin(state);
  return state;
}

window.db = loadDb();
window.Session = { user: null };

let saveTimer = null;
let bc = null;
try { bc = new BroadcastChannel('tradeflow-erp'); } catch (e) { bc = null; }

function save(opts) {
  opts = opts || {};
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(db));
  } catch (e) {
    UI.toast('Could not save: browser storage is full or blocked.', 'bad');
    return;
  }
  if (bc && !opts.silent) { try { bc.postMessage({ type: 'changed', at: Date.now(), by: Session.user?.email || '' }); } catch (e) {} }
  if (typeof App !== 'undefined' && App.onChange) App.onChange();
}

function adoptExternalState() {
  let next = null;
  try { next = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) {}
  if (!next) return;
  window.db = next;
  if (typeof App !== 'undefined' && App.rerender) App.rerender();
}
if (bc) bc.onmessage = e => { if (e.data && e.data.type === 'changed') adoptExternalState(); };
window.addEventListener('storage', e => { if (e.key === STORE_KEY) adoptExternalState(); });

/* ---------- auth ---------- */
const Auth = {
  async login(email, password) {
    const u = (db.users || []).find(x => norm(x.email) === norm(email));
    if (!u) throw new Error('No account found for that email address.');
    if (u.status !== 'Active') throw new Error('This account has been disabled. Contact your administrator.');
    if (hashPassword(password, u.salt) !== u.passHash) throw new Error('Incorrect password. Please try again.');
    Session.user = u;
    try { sessionStorage.setItem(SESSION_KEY, u.id); } catch (e) {}
    this.enter();
  },
  async register({ name, email, password, company }) {
    const clean = norm(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error('Enter a valid email address.');
    if (clean === 'admin@gmail.com') throw new Error('This address is reserved for the system administrator.');
    if ((db.users || []).some(u => norm(u.email) === clean)) throw new Error('An account with this email already exists.');
    if (String(password).length < 6) throw new Error('Password must be at least 6 characters.');
    const salt = makeSalt();
    const user = {
      id: uid('USR'), email: clean, name: String(name || '').trim() || clean.split('@')[0],
      company: String(company || '').trim(), role: 'User', status: 'Active',
      salt, passHash: hashPassword(password, salt), createdAt: new Date().toISOString()
    };
    db.users.push(user);
    if (!db.company.name && user.company) db.company.name = user.company;
    Audit.log('SIGNUP', 'User', user.email, 'Account created');
    save();
    Session.user = user;
    try { sessionStorage.setItem(SESSION_KEY, user.id); } catch (e) {}
    this.enter();
  },
  enter() {
    document.getElementById('authScreen').hidden = true;
    document.getElementById('appShell').hidden = false;
    App.mount();
  },
  logout() {
    Session.user = null;
    try { sessionStorage.removeItem(SESSION_KEY); } catch (e) {}
    document.getElementById('appShell').hidden = true;
    document.getElementById('authScreen').hidden = false;
    location.hash = '';
  },
  restore() {
    let id = null;
    try { id = sessionStorage.getItem(SESSION_KEY); } catch (e) {}
    if (!id) return false;
    const u = (db.users || []).find(x => x.id === id && x.status === 'Active');
    if (!u) return false;
    Session.user = u;
    this.enter();
    return true;
  },
  isAdmin() { return Session.user && Session.user.role === 'Admin'; }
};

/* ---------- audit ---------- */
const Audit = {
  log(action, entity, ref, detail) {
    if (!Array.isArray(db.auditTrail)) db.auditTrail = [];
    db.auditTrail.push({
      id: uid('AUD'), at: new Date().toISOString(),
      user: Session.user ? (Session.user.email || Session.user.name) : 'system',
      action, entity, ref: ref || '', detail: detail || ''
    });
    if (db.auditTrail.length > 2000) db.auditTrail = db.auditTrail.slice(-1500);
  }
};

/* ---------- UI ---------- */
const UI = {
  toast(msg, type) {
    const root = document.getElementById('toastRoot');
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = '.25s'; setTimeout(() => el.remove(), 260); }, 3200);
  },
  openModal(cfg) {
    const root = document.getElementById('modalRoot');
    const wrap = document.createElement('div');
    wrap.className = 'modal' + (cfg.wide ? ' wide' : '');
    wrap.innerHTML = `
      <div class="modal-head"><h3>${esc(cfg.title || '')}</h3><button class="modal-close" data-close>&times;</button></div>
      <form novalidate ${cfg.formId ? `id="${cfg.formId}"` : ''}>
        <div class="modal-body">${cfg.body || ''}</div>
        ${cfg.footer === false ? '' : `<div class="modal-foot">${cfg.footerLeft || ''}
          <button type="button" class="btn btn-ghost" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary">${esc(cfg.submitLabel || 'Save')}</button></div>`}
      </form>`;
    root.innerHTML = '';
    root.appendChild(wrap);
    root.hidden = false;
    const close = () => { root.hidden = true; root.innerHTML = ''; if (cfg.onClose) cfg.onClose(); };
    wrap.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
    root.onclick = e => { if (e.target === root) close(); };
    const form = wrap.querySelector('form');
    if (form) form.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = form.querySelector('button[type=submit]');
      if (btn) { btn.disabled = true; }
      try {
        const res = cfg.onSubmit ? await cfg.onSubmit(form, wrap) : true;
        if (res !== false) close();
      } catch (err) {
        UI.toast(err.message || String(err), 'bad');
      } finally { if (btn) btn.disabled = false; }
    });
    const first = wrap.querySelector('input:not([readonly]),select,textarea');
    if (first) setTimeout(() => first.focus(), 40);
    if (cfg.onMount) cfg.onMount(wrap);
    return { el: wrap, close };
  },
  confirm(message, opts) {
    opts = opts || {};
    return new Promise(resolve => {
      const m = this.openModal({
        title: opts.title || 'Please confirm',
        body: `<p style="font-size:13.5px;line-height:1.6">${message}</p>`,
        submitLabel: opts.confirmLabel || 'Confirm',
        onSubmit: () => { resolve(true); },
        onClose: () => resolve(false)
      });
      const cancelBtn = m.el.querySelector('[data-close]');
      if (cancelBtn) cancelBtn.addEventListener('click', () => resolve(false));
      m.el.querySelector('.modal-close').addEventListener('click', () => resolve(false));
    });
  },
  print(html) {
    const area = document.getElementById('printArea');
    area.innerHTML = html;
    window.print();
  },
  empty(title, sub) {
    return `<div class="empty"><b>${esc(title)}</b>${sub ? esc(sub) : ''}</div>`;
  }
};

/* ---------- form helpers ---------- */
const F = {
  field(label, inner, hint) {
    return `<label class="field"><span>${esc(label)}</span>${inner}${hint ? `<em class="tag" style="font-style:normal">${esc(hint)}</em>` : ''}</label>`;
  },
  input(name, label, value, opts) {
    opts = opts || {};
    return `<label class="field"><span>${esc(label)}${opts.req ? ' *' : ''}</span>
      <input name="${esc(name)}" type="${opts.type || 'text'}" value="${esc(value ?? '')}"
        ${opts.step ? `step="${opts.step}"` : ''} ${opts.min !== undefined ? `min="${opts.min}"` : ''}
        ${opts.max !== undefined ? `max="${opts.max}"` : ''} ${opts.readonly ? 'readonly' : ''}
        ${opts.placeholder ? `placeholder="${esc(opts.placeholder)}"` : ''} ${opts.req ? 'required' : ''} /></label>`;
  },
  select(name, label, value, options, opts) {
    opts = opts || {};
    const list = (options || []).map(o => typeof o === 'object'
      ? `<option value="${esc(o.value)}" ${String(o.value) === String(value) ? 'selected' : ''}>${esc(o.label)}</option>`
      : `<option value="${esc(o)}" ${String(o) === String(value) ? 'selected' : ''}>${esc(o)}</option>`).join('');
    return `<label class="field"><span>${esc(label)}${opts.req ? ' *' : ''}</span>
      <select name="${esc(name)}" ${opts.req ? 'required' : ''}>${opts.blank ? `<option value="">${esc(opts.blank)}</option>` : ''}${list}</select></label>`;
  },
  textarea(name, label, value, opts) {
    opts = opts || {};
    return `<label class="field"><span>${esc(label)}</span><textarea name="${esc(name)}" rows="${opts.rows || 3}" ${opts.placeholder ? `placeholder="${esc(opts.placeholder)}"` : ''}>${esc(value ?? '')}</textarea></label>`;
  },
  row(inner) { return `<div class="field-row">${inner}</div>`; }
};
function formValues(form) {
  const out = {};
  new FormData(form).forEach((v, k) => { out[k] = typeof v === 'string' ? v.trim() : v; });
  return out;
}
function v(f, k) { return (f.elements[k] && String(f.elements[k].value || '').trim()) || ''; }
function nv(f, k) { return num(v(f, k)); }

/* ---------- document numbering ---------- */
const DOC_PREFIX = { quotation: 'QT', salesOrder: 'SO', salesInvoice: 'INV', purchaseOrder: 'PO', purchaseInvoice: 'PINV', receipt: 'RCT', payment: 'PAY', journal: 'JV', workOrder: 'WO', production: 'PROD', bom: 'BOM' };
const DOC_COLL = {
  quotation: 'quotations', salesOrder: 'salesOrders', salesInvoice: 'salesInvoices',
  purchaseOrder: 'purchaseOrders', purchaseInvoice: 'purchaseInvoices',
  receipt: 'receipts', payment: 'payments', journal: 'journalEntries',
  workOrder: 'workOrders', production: 'productionEntries', bom: 'boms'
};
function nextNumber(kind) {
  const pre = `${DOC_PREFIX[kind] || 'DOC'}-${new Date().getFullYear()}-`;
  let max = 0;
  (db[DOC_COLL[kind]] || []).forEach(x => {
    const s = String(x.number || '');
    if (s.startsWith(pre)) max = Math.max(max, parseInt(s.slice(pre.length), 10) || 0);
  });
  return pre + String(max + 1).padStart(4, '0');
}
function uniqueCode(coll, prefixProposal, len) {
  const list = db[coll] || [];
  let i = 1;
  const head = prefixProposal || 'X';
  while (list.some(x => norm(x.code) === norm(head + String(i).padStart(len || 3, '0')))) i++;
  return head + String(i).padStart(len || 3, '0');
}

/* ---------- navigation ---------- */
const NAV = [
  { group: 'Overview', items: [{ id: 'dashboard', label: 'Dashboard' }] },
  { group: 'Masters', items: [
    { id: 'customers', label: 'Customers' }, { id: 'suppliers', label: 'Suppliers' },
    { id: 'items', label: 'Items & Services' }, { id: 'warehouses', label: 'Warehouses' },
    { id: 'territories', label: 'Territories' }, { id: 'salespersons', label: 'Sales Persons' }] },
  { group: 'Sales', items: [
    { id: 'quotations', label: 'Quotations' }, { id: 'salesorders', label: 'Sales Orders' },
    { id: 'salesinvoices', label: 'Sales Invoices' }] },
  { group: 'Purchase', items: [
    { id: 'purchaseorders', label: 'Purchase Orders' }, { id: 'purchaseinvoices', label: 'Purchase Invoices' }] },
  { group: 'Inventory', items: [
    { id: 'stockreport', label: 'Stock Report' }, { id: 'stockledger', label: 'Stock Ledger' },
    { id: 'stockadjustments', label: 'Opening / Adjustments' }, { id: 'boms', label: 'BOM Master' },
    { id: 'workorders', label: 'Work Orders' }, { id: 'production', label: 'Production' }] },
  { group: 'Accounts', items: [
    { id: 'receipts', label: 'Receipts' }, { id: 'payments', label: 'Payments' },
    { id: 'bankaccounts', label: 'Cash & Bank Accounts' },
    { id: 'outstanding', label: 'Outstanding & Ageing' }, { id: 'partyLedger', label: 'Party Ledger' },
    { id: 'cashbook', label: 'Cash & Bank Book' }, { id: 'journal', label: 'Journal Entries' },
    { id: 'trialbalance', label: 'Trial Balance' }, { id: 'balancesheet', label: 'Balance Sheet' },
    { id: 'gst', label: 'GST Summary' }] },
  { group: 'People', items: [
    { id: 'employees', label: 'Employees' }, { id: 'attendance', label: 'Attendance' },
    { id: 'leave', label: 'Leave' }, { id: 'payroll', label: 'Payroll' }] },
  { group: 'Insights', items: [
    { id: 'reports', label: 'Business Reports' }, { id: 'profitloss', label: 'Profit & Loss' },
    { id: 'crm', label: 'CRM Pipeline' }] },
  { group: 'System', items: [
    { id: 'company', label: 'Company Profile' }, { id: 'users', label: 'User Accounts', admin: true },
    { id: 'audit', label: 'Audit Trail', admin: true }] }
];

const App = {
  pages: {},
  current: 'dashboard',
  register(id, def) { this.pages[id] = def; },
  mount() {
    this.buildNav();
    this.updateUserChrome();
    const dateEl = document.getElementById('topbarDate');
    if (dateEl) dateEl.textContent = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    if (!this._mounted) {
      this._mounted = true;
      window.addEventListener('hashchange', () => this.renderFromHash());
    }
    this.renderFromHash();
  },
  buildNav() {
    const nav = document.getElementById('sideNav');
    nav.innerHTML = NAV.map(g => {
      const items = g.items.filter(it => !it.admin || Auth.isAdmin());
      if (!items.length) return '';
      return `<div class="nav-group"><div class="nav-group-title">${esc(g.group)}</div>
        ${items.map(it => `<button class="nav-link" data-nav="${it.id}"><span class="dot"></span>${esc(it.label)}</button>`).join('')}
      </div>`;
    }).join('');
    nav.querySelectorAll('[data-nav]').forEach(b => b.addEventListener('click', () => {
      location.hash = '#/' + b.dataset.nav;
      document.getElementById('sidebar').classList.remove('is-open');
    }));
  },
  updateUserChrome() {
    const u = Session.user || {};
    const initials = (u.name || u.email || 'U').trim().split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
    document.getElementById('sideAvatar').textContent = initials || 'U';
    document.getElementById('sideUserName').textContent = u.name || u.email;
    document.getElementById('sideUserRole').textContent = u.role || 'User';
  },
  renderFromHash() {
    if (!Session.user) return;
    const id = (location.hash || '').replace(/^#\/?/, '') || 'dashboard';
    this.go(id, true);
  },
  go(id, fromHash) {
    if (!this.pages[id]) id = 'dashboard';
    this.current = id;
    if (!fromHash && location.hash !== '#/' + id) { location.hash = '#/' + id; return; }
    document.querySelectorAll('[data-nav]').forEach(b => b.classList.toggle('is-active', b.dataset.nav === id));
    const page = this.pages[id];
    const view = document.getElementById('view');
    document.getElementById('crumbPage').textContent = page.title || id;
    view.innerHTML = '';
    try {
      page.render(view);
    } catch (err) {
      console.error(err);
      view.innerHTML = `<div class="card"><h3>Something went wrong</h3><p class="muted" style="margin-top:6px">${esc(err.message)}</p></div>`;
    }
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  },
  rerender() { if (Session.user) this.go(this.current, true); },
  onChange() { /* pages can override */ }
};

/* ---------- page helpers ---------- */
function head(title, sub, actions) {
  return `<div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>
    <div class="page-actions">${actions || ''}</div></div>`;
}
function stat(k, val, sub, tone) {
  return `<div class="stat"><div class="k">${esc(k)}</div><div class="v ${tone || ''}">${val}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
}
function badge(status) {
  const s = String(status || '').toLowerCase();
  let cls = '';
  if (['paid', 'active', 'completed', 'confirmed', 'posted', 'approved', 'received', 'in stock'].includes(s)) cls = 'ok';
  else if (['draft', 'pending', 'partially paid', 'partially invoiced', 'low stock', 'submitted'].includes(s)) cls = 'warn';
  else if (['cancelled', 'rejected', 'overdue', 'out of stock', 'negative', 'inactive'].includes(s)) cls = 'bad';
  else if (['sent', 'open', 'in process', 'released'].includes(s)) cls = 'info';
  return `<span class="badge ${cls}">${esc(status || '—')}</span>`;
}
function searchBox(id, placeholder, value) {
  return `<input id="${id}" placeholder="${esc(placeholder || 'Search…')}" value="${esc(value || '')}" data-filter />`;
}
function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms || 180); };
}
