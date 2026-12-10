/* ============================================================
   Trade Flow ERP — core: API client, live sync, auth, UI, router
   ============================================================ */
'use strict';

const DB_VERSION = 2;
const CLIENT_ID = (() => {
  try {
    const key = 'tradeflow_client_id';
    let id = sessionStorage.getItem(key);
    if (!id) { id = 'C' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36); sessionStorage.setItem(key, id); }
    return id;
  } catch (e) { return 'C' + Math.random().toString(36).slice(2, 10); }
})();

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

/* ---------- local shape of the workspace ---------- */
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
function normalizeState(raw) {
  const base = blankDb();
  const out = raw && typeof raw === 'object' ? raw : {};
  Object.keys(base).forEach(k => {
    if (Array.isArray(base[k])) out[k] = Array.isArray(out[k]) ? out[k] : [];
    else if (!out[k] || typeof out[k] !== 'object' || Array.isArray(out[k])) out[k] = base[k];
  });
  out.settings.stockIncludeDraft = !!out.settings.stockIncludeDraft;
  return out;
}

window.db = blankDb();
window.Session = { user: null };

/* ---------- HTTP ---------- */
const API = {
  async call(method, path, payload) {
    let res;
    const headers = { 'x-client-id': CLIENT_ID };
    if (payload !== undefined) headers['content-type'] = 'application/json';
    try {
      res = await fetch(path, {
        method, headers, credentials: 'same-origin',
        body: payload === undefined ? undefined : JSON.stringify(payload)
      });
    } catch (e) {
      throw new Error('Cannot reach the server. Check that it is running.');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) throw new Error((data && data.error) || ('Request failed (' + res.status + ')'));
    return data || {};
  },
  get(path) { return this.call('GET', path); },
  post(path, payload) { return this.call('POST', path, payload === undefined ? {} : payload); },
  patch(path, payload) { return this.call('PATCH', path, payload || {}); },
  del(path, payload) { return this.call('DELETE', path, payload); }
};

/* ---------- write-through sync ----------
   Pages mutate `db` in memory. On every save() the changed rows are
   diffed against the last confirmed state and sent to the server,
   which applies them in a transaction and broadcasts the change. */
const Sync = {
  rev: 0,
  base: null,
  busy: false,
  dirty: false,
  timer: null,
  pending: false,

  index(state) {
    const map = {};
    Object.keys(state).forEach(key => {
      if (key === 'users' || key === 'meta') return;
      const val = state[key];
      if (Array.isArray(val)) {
        val.forEach(row => {
          if (!row || row.id === undefined || row.id === null) return;
          map[key + '|' + row.id] = JSON.stringify(row);
        });
      } else if (val && typeof val === 'object') {
        map['@' + key] = JSON.stringify(val);
      }
    });
    return map;
  },
  adopt(payload) {
    window.db = normalizeState(payload.state);
    this.rev = Number(payload.rev) || 0;
    this.base = this.index(window.db);
  },
  schedule() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 50);
  },
  async flush() {
    if (this.busy) { this.dirty = true; return; }
    if (!Session.user || !Auth.isStaff()) return;
    const current = this.index(db);
    const base = this.base || {};
    const sets = [];
    const dels = [];
    Object.keys(current).forEach(key => {
      if (current[key] === base[key]) return;
      const cut = key.indexOf('|');
      if (cut < 0) { sets.push({ coll: key.slice(1), row: JSON.parse(current[key]) }); return; }
      sets.push({ coll: key.slice(0, cut), id: key.slice(cut + 1), row: JSON.parse(current[key]) });
    });
    Object.keys(base).forEach(key => {
      if (key in current || key.charAt(0) === '@') return;
      const cut = key.indexOf('|');
      if (cut < 0) return;
      dels.push({ coll: key.slice(0, cut), id: key.slice(cut + 1) });
    });
    if (!sets.length && !dels.length) return;
    this.busy = true;
    try {
      const res = await API.call('POST', '/api/sync', { sets, dels });
      this.rev = Number(res.rev) || this.rev;
      this.base = current;
    } catch (err) {
      UI.toast(err.message, 'bad');
    } finally {
      this.busy = false;
      if (this.dirty) { this.dirty = false; this.schedule(); }
    }
  }
};
function save() {
  Sync.schedule();
  if (typeof App !== 'undefined' && App.onChange) App.onChange();
}

/* ---------- live updates ---------- */
const Live = {
  ws: null,
  timer: null,
  heart: null,
  retry: 0,
  connected: false,
  stopped: true,

  connect() {
    this.close();
    this.stopped = false;
    if (!Session.user) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws;
    try { ws = new WebSocket(proto + '//' + location.host + '/ws'); } catch (e) { this.retryConnect(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.connected = true;
      this.paint();
      clearInterval(this.heart);
      this.heart = setInterval(() => { try { ws.send('ping'); } catch (e) { /* ignore */ } }, 45000);
    };
    ws.onmessage = e => {
      let msg = null;
      try { msg = JSON.parse(e.data); } catch (err) { return; }
      if (msg && msg.type === 'changed' && msg.origin !== CLIENT_ID) this.refresh(msg.by);
    };
    ws.onclose = () => {
      this.connected = false;
      clearInterval(this.heart);
      this.paint();
      if (!this.stopped) this.retryConnect();
    };
    ws.onerror = () => {};
  },
  retryConnect() {
    clearTimeout(this.timer);
    const wait = Math.min(15000, 700 * Math.pow(1.8, this.retry++));
    this.timer = setTimeout(() => { if (!this.stopped) this.connect(); }, wait);
  },
  close() {
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.heart);
    if (this.ws) { try { this.ws.onclose = null; this.ws.close(); } catch (e) { /* ignore */ } }
    this.ws = null;
    this.connected = false;
    this.paint();
  },
  async refresh(by) {
    if (!Session.user) return;
    try {
      const res = await API.call('GET', '/api/state');
      Sync.adopt(res);
      if (res.user) Session.user = res.user;
    } catch (e) { return; }
    const root = document.getElementById('modalRoot');
    if (root && !root.hidden) {
      if (!Sync.pending) {
        Sync.pending = true;
        UI.toast((by ? by + ' ' : 'Someone ') + 'changed data. Close this window to refresh.', 'warn');
      }
      return;
    }
    Sync.pending = false;
    if (typeof App !== 'undefined' && Session.user) {
      App.updateUserChrome();
      App.buildNav();
      App.rerender();
    }
  },
  paint() {
    const pill = document.querySelector('.live-pill');
    if (!pill) return;
    const label = pill.querySelector('span');
    pill.classList.toggle('is-off', !this.connected);
    if (label) label.textContent = this.connected ? 'Live' : 'Reconnecting';
    pill.title = this.connected
      ? 'Connected to the server — changes appear for everyone instantly'
      : 'Trying to reconnect to the server';
  }
};

/* ---------- auth ---------- */
const Auth = {
  async login(email, password) {
    const res = await API.call('POST', '/api/login', { email, password });
    this.enterWith(res);
  },
  async register(payload) {
    return await API.call('POST', '/api/register', payload);
  },
  async verifyOtp(email, code) {
    const res = await API.call('POST', '/api/verify-otp', { email, code });
    this.enterWith(res);
  },
  async resendOtp(email) {
    return await API.call('POST', '/api/resend-otp', { email });
  },
  enterWith(res) {
    Sync.adopt(res);
    Session.user = res.user;
    this.enter();
  },
  enter() {
    document.getElementById('authScreen').hidden = true;
    document.getElementById('appShell').hidden = false;
    App.mount();
    Live.connect();
  },
  async logout() {
    Live.close();
    try { await API.call('POST', '/api/logout'); } catch (e) { /* offline sign-out still clears the screen */ }
    Session.user = null;
    Sync.base = null;
    Sync.pending = false;
    window.db = blankDb();
    document.getElementById('appShell').hidden = true;
    document.getElementById('authScreen').hidden = false;
    document.getElementById('sideNav').innerHTML = '';
    document.getElementById('view').innerHTML = '';
    location.hash = '';
  },
  async restore() {
    const res = await API.call('GET', '/api/me');
    this.enterWith(res);
    return true;
  },
  async reload() {
    const res = await API.call('GET', '/api/state');
    Sync.adopt(res);
    if (res.user) Session.user = res.user;
    return res;
  },
  isAdmin() { return !!Session.user && Session.user.role === 'Admin'; },
  isStaff() { return !!Session.user && (Session.user.role === 'Admin' || Session.user.role === 'User'); },
  isParty() { return !!Session.user && (Session.user.role === 'Customer' || Session.user.role === 'Supplier'); }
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
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = msg;
    root.appendChild(el);
    while (root.children.length > 4) root.removeChild(root.firstChild);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = '.25s'; setTimeout(() => el.remove(), 260); }, 3400);
  },
  openModal(cfg) {
    const root = document.getElementById('modalRoot');
    const wrap = document.createElement('div');
    wrap.className = 'modal' + (cfg.wide ? ' wide' : '');
    wrap.innerHTML = `
      <div class="modal-head"><h3>${esc(cfg.title || '')}</h3><button class="modal-close" data-close aria-label="Close">&times;</button></div>
      <form novalidate ${cfg.formId ? `id="${cfg.formId}"` : ''}>
        <div class="modal-body">${cfg.body || ''}</div>
        ${cfg.footer === false ? '' : `<div class="modal-foot">${cfg.footerLeft || ''}
          <button type="button" class="btn btn-ghost" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary">${esc(cfg.submitLabel || 'Save')}</button></div>`}
      </form>`;
    root.innerHTML = '';
    root.appendChild(wrap);
    root.hidden = false;
    const close = () => {
      root.hidden = true;
      root.innerHTML = '';
      if (cfg.onClose) cfg.onClose();
      if (Sync.pending) {
        Sync.pending = false;
        setTimeout(() => { if (Session.user && typeof Live !== 'undefined') Live.refresh(''); }, 30);
      }
    };
    wrap.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
    root.onclick = e => { if (e.target === root) close(); };
    const form = wrap.querySelector('form');
    if (form) form.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = form.querySelector('button[type=submit]');
      if (btn) btn.disabled = true;
      try {
        const res = cfg.onSubmit ? await cfg.onSubmit(form, wrap) : true;
        if (res !== false) close();
      } catch (err) {
        UI.toast(err.message || String(err), 'bad');
      } finally { if (btn) btn.disabled = false; }
    });
    const first = wrap.querySelector('input:not([readonly]):not([type=hidden]),select,textarea');
    if (first) setTimeout(() => first.focus(), 40);
    if (cfg.onMount) cfg.onMount(wrap);
    return { el: wrap, close };
  },
  confirm(message, opts) {
    opts = opts || {};
    return new Promise(resolve => {
      let answered = false;
      const done = val => { if (!answered) { answered = true; resolve(val); } };
      const m = this.openModal({
        title: opts.title || 'Please confirm',
        body: `<p style="font-size:13.5px;line-height:1.6">${message}</p>`,
        submitLabel: opts.confirmLabel || 'Confirm',
        onSubmit: () => { done(true); },
        onClose: () => done(false)
      });
      m.el.querySelectorAll('[data-close], .modal-close').forEach(b => b.addEventListener('click', () => done(false)));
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

function NAV_PARTY() {
  const supplier = Session.user && Session.user.role === 'Supplier';
  return [
    { group: 'My account', items: [
      { id: 'portal', label: 'Overview' },
      { id: 'portal-invoices', label: supplier ? 'Bills' : 'Invoices' },
      { id: 'portal-payments', label: supplier ? 'Payments' : 'Receipts' },
      { id: 'portal-statement', label: 'Statement of account' }
    ] },
    { group: 'Profile', items: [{ id: 'portal-profile', label: 'Company details' }] }
  ];
}
function navFor() { return Auth.isParty() ? NAV_PARTY() : NAV; }

const App = {
  pages: {},
  current: 'dashboard',
  register(id, def) { this.pages[id] = def; },
  home() { return Auth.isParty() ? 'portal' : 'dashboard'; },
  mount() {
    this.buildNav();
    this.updateUserChrome();
    const dateEl = document.getElementById('topbarDate');
    if (dateEl) dateEl.textContent = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
    if (typeof Live !== 'undefined') Live.paint();
    if (!this._mounted) {
      this._mounted = true;
      window.addEventListener('hashchange', () => this.renderFromHash());
    }
    this.renderFromHash();
  },
  buildNav() {
    const nav = document.getElementById('sideNav');
    nav.innerHTML = navFor().map(g => {
      const items = g.items.filter(it => !it.admin || Auth.isAdmin());
      if (!items.length) return '';
      return `<div class="nav-group"><div class="nav-group-title">${esc(g.group)}</div>
        ${items.map(it => `<button class="nav-link" data-nav="${it.id}"><span>${esc(it.label)}</span></button>`).join('')}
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
    const avatar = document.getElementById('sideAvatar');
    const name = document.getElementById('sideUserName');
    const role = document.getElementById('sideUserRole');
    if (avatar) avatar.textContent = initials || 'U';
    if (name) name.textContent = u.name || u.email || '—';
    if (role) role.textContent = u.role === 'Admin' ? 'Administrator' : u.role === 'Customer' ? 'Customer portal' : u.role === 'Supplier' ? 'Supplier portal' : 'Team member';
  },
  renderFromHash() {
    if (!Session.user) return;
    const raw = (location.hash || '').replace(/^#\/?/, '').trim();
    this.go(raw || this.home(), true);
  },
  go(id, fromHash) {
    if (!this.pages[id]) id = this.home();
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
  return `<div class="page-head"><div><h1>${esc(title)}</h1>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}</div>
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
