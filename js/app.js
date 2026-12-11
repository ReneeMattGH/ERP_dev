/* ============================================================
   Trade Flow ERP — boot, sign in, workspace settings pages
   ============================================================ */
'use strict';

/* ---------- auth screen ---------- */
document.querySelectorAll('.auth-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    pendingVerifyEmail = null;
    document.getElementById('verifyForm').hidden = true;
    document.querySelectorAll('.auth-tab').forEach(t => t.classList.toggle('is-active', t === tab));
    const isLogin = tab.dataset.tab === 'login';
    document.getElementById('loginForm').hidden = !isLogin;
    document.getElementById('registerForm').hidden = isLogin;
    const err = document.getElementById(isLogin ? 'loginError' : 'registerError');
    if (err) err.hidden = true;
  });
});

const roleSelect = document.getElementById('regRole');
const companyField = document.getElementById('regCompany');
const companyLabel = document.getElementById('regCompanyLabel');
const registerNote = document.getElementById('regNote');
function syncRegisterCopy() {
  const role = roleSelect ? roleSelect.value : 'User';
  if (companyLabel) companyLabel.textContent = role === 'User' ? 'Company (optional)' : 'Company name';
  if (companyField) companyField.placeholder = role === 'User' ? 'Optional' : 'Your business name';
  if (registerNote) {
    registerNote.textContent = role === 'Customer'
      ? 'You will get a customer portal: your invoices, receipts and statement of account.'
      : role === 'Supplier'
        ? 'You will get a supplier portal: your bills, payments and statement of account.'
        : 'Team accounts get full access to sales, purchasing, inventory, accounts and payroll.';
  }
}
if (roleSelect) { roleSelect.addEventListener('change', syncRegisterCopy); syncRegisterCopy(); }

['loginForm', 'registerForm', 'verifyForm'].forEach(id => {
  const form = document.getElementById(id);
  if (!form) return;
  form.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const el = e.target;
    if (!el || el.tagName !== 'INPUT') return;
    e.preventDefault();
    if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  });
  const submit = form.querySelector('button[type=submit]');
  if (submit) submit.addEventListener('click', e => {
    e.preventDefault();
    if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  });
});

document.getElementById('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  const err = document.getElementById('loginError');
  const btn = f.querySelector('button[type=submit]');
  err.hidden = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Signing in…'; }
  try {
    await Auth.login(f.email.value, f.password.value);
    f.reset();
    UI.toast('Signed in. Welcome back.', 'ok');
  } catch (ex) {
    let msg = ex.message || 'Request failed';
    if (/404|Cannot reach|Failed to fetch/i.test(msg)) msg = 'Server not running. Start it with: bun run server/index.js';
    err.textContent = msg;
    err.hidden = false;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Sign in'; }
  }
});

let pendingVerifyEmail = null;
function showVerifyForm(email, devCode) {
  document.getElementById('loginForm').hidden = true;
  document.getElementById('registerForm').hidden = true;
  const tabs = document.getElementById('authTabs');
  if (tabs) tabs.hidden = true;
  const vf = document.getElementById('verifyForm');
  vf.hidden = false;
  document.getElementById('verifyEmailText').textContent = email;
  const dev = document.getElementById('verifyDev');
  if (devCode) { dev.textContent = 'Development mode: your verification code is ' + devCode; dev.hidden = false; }
  else { dev.textContent = 'We sent a 6-digit code to your email. Enter it below to continue.'; dev.hidden = false; }
  const err = document.getElementById('verifyError');
  if (err) { err.hidden = true; err.textContent = ''; }
  const input = vf.querySelector('input[name=code]');
  if (input) { input.value = ''; setTimeout(() => input.focus(), 40); }
}
function showRegisterForm() {
  pendingVerifyEmail = null;
  document.getElementById('verifyForm').hidden = true;
  document.getElementById('loginForm').hidden = true;
  document.getElementById('registerForm').hidden = false;
  const tabs = document.getElementById('authTabs');
  if (tabs) tabs.hidden = false;
  document.querySelectorAll('.auth-tab').forEach(t => t.classList.toggle('is-active', t.dataset.tab === 'register'));
}
function showLoginForm() {
  pendingVerifyEmail = null;
  document.getElementById('verifyForm').hidden = true;
  document.getElementById('registerForm').hidden = true;
  document.getElementById('loginForm').hidden = false;
  const tabs = document.getElementById('authTabs');
  if (tabs) tabs.hidden = false;
  document.querySelectorAll('.auth-tab').forEach(t => t.classList.toggle('is-active', t.dataset.tab === 'login'));
}

document.getElementById('registerForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  const err = document.getElementById('registerError');
  const btn = f.querySelector('button[type=submit]');
  err.hidden = true;
  if (f.password.value !== f.confirm.value) {
    err.textContent = 'Passwords do not match.';
    err.hidden = false;
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = 'Creating account…'; }
  try {
    const res = await Auth.register({
      name: f.name.value, company: f.company.value,
      email: f.email.value, password: f.password.value,
      role: f.role ? f.role.value : 'User'
    });
    pendingVerifyEmail = res.email;
    f.reset();
    syncRegisterCopy();
    showVerifyForm(res.email, res.devCode);
    UI.toast('Verification code sent to your email.', 'ok');
  } catch (ex) {
    let msg = ex.message || 'Request failed';
    if (/404|Cannot reach|Failed to fetch/i.test(msg)) msg = 'Server not running. Start it with: bun run server/index.js';
    err.textContent = msg;
    err.hidden = false;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Create account'; }
  }
});

document.getElementById('verifyForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  const err = document.getElementById('verifyError');
  const btn = f.querySelector('button[type=submit]');
  err.hidden = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Verifying…'; }
  try {
    await Auth.verifyOtp(pendingVerifyEmail, f.code.value.trim());
    pendingVerifyEmail = null;
    UI.toast('Email verified. Welcome!', 'ok');
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Verify and continue'; }
  }
});

document.getElementById('resendOtpBtn').addEventListener('click', async () => {
  if (!pendingVerifyEmail) return;
  const btn = document.getElementById('resendOtpBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await Auth.resendOtp(pendingVerifyEmail);
    showVerifyForm(res.email, res.devCode);
    UI.toast('A new code has been sent.', 'ok');
  } catch (ex) {
    const err = document.getElementById('verifyError');
    if (err) { err.textContent = ex.message; err.hidden = false; }
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById('backToRegister').addEventListener('click', () => {
  showRegisterForm();
});

/* ---------- global actions ---------- */
const ACTIONS = {
  'auth.logout': async () => {
    await Auth.logout();
    UI.toast('Signed out.');
  },
  'ui.toggleSidebar': () => {
    document.getElementById('sidebar').classList.toggle('is-open');
  },
  'app.backup': () => Company.exportBackup()
};
document.addEventListener('click', e => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const fn = ACTIONS[t.dataset.act];
  if (fn) { e.preventDefault(); fn(t); }
});

/* ============================================================
   Company profile + data management
   ============================================================ */
const Company = {
  async exportBackup() {
    try {
      const payload = await API.call('GET', '/api/backup');
      const blob = new Blob([JSON.stringify({ format: 'tradeflow-erp-backup', version: DB_VERSION, ...payload }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `tradeflow-backup-${todayISO()}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      Audit.log('EXPORT', 'Backup', todayISO(), 'Full data export');
      save();
      UI.toast('Backup downloaded.', 'ok');
    } catch (err) { UI.toast(err.message, 'bad'); }
  },
  async importBackup(file, cb) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const state = parsed.data || parsed;
      if (!state || typeof state !== 'object') throw new Error('This file is not a Trade Flow backup.');
      const res = await API.call('POST', '/api/restore', { data: state });
      Sync.adopt(res);
      await Auth.reload();
      cb(null);
      UI.toast('Backup restored.', 'ok');
    } catch (err) { cb(err); }
  }
};

App.register('company', {
  title: 'Company Profile',
  render(root) {
    const c = db.company || {};
    const counts = {
      customers: db.customers.length, suppliers: db.suppliers.length, items: db.items.length,
      docs: db.salesInvoices.length + db.purchaseInvoices.length + db.quotations.length + db.salesOrders.length + db.purchaseOrders.length,
      vouchers: db.receipts.length + db.payments.length, users: db.users.length
    };
    root.innerHTML = `
      ${head('Company Profile', 'These details appear on every quotation, order and invoice you print.')}
      <div class="cols-2">
        <div class="card">
          <div class="card-head"><div><h3>Business details</h3><div class="muted">Used on documents and for GST calculations</div></div></div>
          <form id="companyForm">
            <div class="field-row">
              ${F.input('name', 'Company name', c.name, { req: true, placeholder: 'Acme Trading Pvt Ltd' })}
              ${F.input('gstin', 'GSTIN', c.gstin, { placeholder: '33ABCDE1234F1Z5' })}
            </div>
            <div class="field-row">
              ${F.input('phone', 'Phone', c.phone)}
              ${F.input('email', 'Email', c.email, { type: 'email' })}
            </div>
            ${F.textarea('address', 'Address', c.address, { rows: 2 })}
            <div class="field-row">
              ${F.input('city', 'City', c.city)}
              ${F.input('state', 'State', c.state, { placeholder: 'Tamil Nadu' })}
            </div>
            <div class="field-row">
              ${F.input('pincode', 'PIN code', c.pincode)}
              ${F.input('website', 'Website', c.website)}
            </div>
            <div class="field">
              <span>Company logo</span>
              <div style="display:flex;gap:14px;align-items:center">
                <div class="logo-slot">
                  ${c.logo ? `<img src="${c.logo}" alt="Company logo"/>` : '<span class="muted">No logo</span>'}
                </div>
                <div>
                  <input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp" style="font-size:12px"/>
                  ${c.logo ? '<button type="button" class="btn btn-danger btn-sm" id="logoRemove" style="margin-top:8px">Remove logo</button>' : ''}
                  <div class="muted">PNG, JPG or WEBP, up to 2 MB.</div>
                </div>
              </div>
            </div>
            <div class="toolbar" style="margin-top:6px">
              <button class="btn btn-primary" type="submit">Save company details</button>
              <span class="muted" id="companyMsg"></span>
            </div>
          </form>
        </div>

        <div class="stack">
          <div class="card">
            <div class="card-head"><div><h3>Workspace</h3><div class="muted">Live counts from the database</div></div></div>
            <div class="kv">
              <div class="k">Customers</div><div class="v">${counts.customers}</div>
              <div class="k">Suppliers</div><div class="v">${counts.suppliers}</div>
              <div class="k">Items</div><div class="v">${counts.items}</div>
              <div class="k">Documents</div><div class="v">${counts.docs}</div>
              <div class="k">Receipts &amp; payments</div><div class="v">${counts.vouchers}</div>
              <div class="k">User accounts</div><div class="v">${counts.users}</div>
              <div class="k">Database revision</div><div class="v">#${Sync.rev}</div>
            </div>
          </div>

          <div class="card">
            <div class="card-head"><div><h3>Backup &amp; data</h3><div class="muted">Server database, shared by every user</div></div></div>
            <div class="toolbar">
              <button class="btn btn-ghost" id="btnExport">Download backup</button>
              <button class="btn btn-ghost" id="btnImport">Restore backup</button>
              <input type="file" id="importFile" accept="application/json" hidden />
              ${Auth.isAdmin() ? '<button class="btn btn-danger" id="btnReset">Reset workspace</button>' : ''}
            </div>
            <p class="muted" style="margin-top:10px">A backup contains all masters, documents and accounts. Restoring replaces the business data for every user; sign-in accounts are managed separately.</p>
          </div>

          <div class="card">
            <div class="card-head"><div><h3>Your password</h3><div class="muted">${esc(Session.user.email)}</div></div></div>
            <form id="passwordForm">
              ${F.input('current', 'Current password', '', { type: 'password', req: true })}
              <div class="field-row">
                ${F.input('next', 'New password', '', { type: 'password', req: true })}
                ${F.input('confirm', 'Confirm new password', '', { type: 'password', req: true })}
              </div>
              <button class="btn btn-ghost" type="submit">Change password</button>
            </form>
          </div>
        </div>
      </div>`;

    let pendingLogo = c.logo || '';
    const fileInput = root.querySelector('#logoFile');
    fileInput.addEventListener('change', () => {
      const f = fileInput.files[0];
      if (!f) return;
      if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size > 2 * 1024 * 1024) { UI.toast('Choose a PNG, JPG or WEBP under 2 MB.', 'bad'); return; }
      const r = new FileReader();
      r.onload = () => { pendingLogo = r.result; UI.toast('Logo ready — save to apply.'); };
      r.readAsDataURL(f);
    });
    const rm = root.querySelector('#logoRemove');
    if (rm) rm.addEventListener('click', () => { pendingLogo = ''; UI.toast('Logo cleared — save to apply.'); });

    root.querySelector('#companyForm').addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target;
      if (!v(f, 'name')) { UI.toast('Company name is required.', 'bad'); return; }
      db.company = {
        name: v(f, 'name'), gstin: v(f, 'gstin').toUpperCase(), phone: v(f, 'phone'), email: v(f, 'email'),
        address: v(f, 'address'), city: v(f, 'city'), state: v(f, 'state'), pincode: v(f, 'pincode'),
        website: v(f, 'website'), logo: pendingLogo
      };
      Audit.log('UPDATE', 'Company', db.company.name, '');
      save();
      root.querySelector('#companyMsg').textContent = 'Saved.';
      UI.toast('Company details saved.', 'ok');
    });

    root.querySelector('#passwordForm').addEventListener('submit', async e => {
      e.preventDefault();
      const f = e.target;
      if (f.next.value !== f.confirm.value) { UI.toast('The new passwords do not match.', 'bad'); return; }
      try {
        await API.call('POST', '/api/password', { current: f.current.value, next: f.next.value });
        f.reset();
        UI.toast('Password changed.', 'ok');
      } catch (err) { UI.toast(err.message, 'bad'); }
    });

    root.querySelector('#btnExport').addEventListener('click', () => Company.exportBackup());
    const importFile = root.querySelector('#importFile');
    root.querySelector('#btnImport').addEventListener('click', () => importFile.click());
    importFile.addEventListener('change', () => {
      const f = importFile.files[0];
      if (!f) return;
      UI.confirm('Restoring a backup replaces the business data for every user. Continue?', { confirmLabel: 'Restore' }).then(ok => {
        if (!ok) { importFile.value = ''; return; }
        Company.importBackup(f, err => {
          if (err) { UI.toast(err.message, 'bad'); return; }
          App.buildNav(); App.rerender();
        });
        importFile.value = '';
      });
    });
    const reset = root.querySelector('#btnReset');
    if (reset) reset.addEventListener('click', async () => {
      const ok = await UI.confirm('This deletes every customer, supplier, item, document, voucher and portal account for all users. The administrator account and chart of accounts are kept. Continue?', { confirmLabel: 'Delete business data', title: 'Reset workspace' });
      if (!ok) return;
      try {
        const res = await API.call('POST', '/api/reset', {});
        Sync.adopt(res);
        await Auth.reload();
        App.buildNav();
        App.go('dashboard');
        UI.toast('Workspace cleared.', 'ok');
      } catch (err) { UI.toast(err.message, 'bad'); }
    });
  }
});

/* ============================================================
   User accounts (admin only)
   ============================================================ */
App.register('users', {
  title: 'User Accounts',
  render(root) {
    if (!Auth.isAdmin()) {
      root.innerHTML = head('User Accounts') + `<div class="card">${UI.empty('Administrator only', 'Only the administrator can manage accounts.')}</div>`;
      return;
    }
    const users = db.users || [];
    const staff = users.filter(u => u.role === 'Admin' || u.role === 'User');
    const portal = users.filter(u => u.role === 'Customer' || u.role === 'Supplier');

    const roleBadge = u => {
      if (u.role === 'Admin') return '<span class="badge brand">Administrator</span>';
      if (u.role === 'User') return '<span class="badge">Team member</span>';
      const party = byId(u.role === 'Customer' ? 'customers' : 'suppliers', u.partyId);
      return `<span class="badge info">${u.role} portal</span><div class="cell-sub">${esc(party ? party.code + ' — ' + party.name : 'No linked record')}</div>`;
    };

    const table = (list, emptyTitle, emptySub) => `<div class="table-wrap" style="border:0"><table>
      <thead><tr><th>Account</th><th>Type</th><th>Access</th><th>Created</th><th></th></tr></thead>
      <tbody>${list.map(u => `<tr>
        <td><div class="cell-main">${esc(u.name)}</div><div class="cell-sub">${esc(u.email)}</div></td>
        <td>${roleBadge(u)}</td>
        <td>${badge(u.status)}</td>
        <td>${esc(String(u.createdAt || '').slice(0, 10) || '—')}</td>
        <td><div class="row-actions">
          ${u.role === 'Admin' ? '<span class="tag">Protected</span>' : u.role === 'User'
            ? `<button class="btn btn-ghost btn-sm" data-edit="${u.id}">Edit</button><button class="btn btn-danger btn-sm" data-del="${u.id}">Remove</button>`
            : `<button class="btn btn-ghost btn-sm" data-portal="${u.id}">Manage</button><button class="btn btn-danger btn-sm" data-revoke="${u.id}">Revoke</button>`}
        </div></td></tr>`).join('') || `<tr><td colspan="5">${UI.empty(emptyTitle, emptySub)}</td></tr>`}</tbody>
    </table></div>`;

    root.innerHTML = `${head('User Accounts', 'One administrator, unlimited team members, and portal logins for customers and suppliers.',
      '<button class="btn btn-primary" id="addUser">New team member</button>')}
      <div class="card" style="padding:0;overflow:hidden">
        <div class="card-head" style="padding:16px 16px 10px"><div><h3>Team</h3><div class="muted">Full operational access, no account management</div></div></div>
        ${table(staff, 'No team accounts yet', 'Invite a colleague to work alongside you.')}
      </div>
      <div class="card" style="padding:0;overflow:hidden">
        <div class="card-head" style="padding:16px 16px 10px"><div><h3>Customer &amp; supplier portals</h3><div class="muted">They see only their own invoices, payments and statement</div></div></div>
        ${table(portal, 'No portal logins yet', 'Open a customer or supplier and choose “Portal login” to issue one.')}
      </div>
      <div class="card">
        <h3 style="font-size:13px;margin-bottom:6px">Administrator access</h3>
        <p class="muted">The administrator account is <code>admin@gmail.com</code>, created by the system when the database is first initialised. It cannot be duplicated, renamed, disabled or removed, and sign-up refuses that address. Only the administrator can manage accounts, view the audit trail and reset the workspace.</p>
      </div>`;

    const openForm = (user) => {
      UI.openModal({
        title: user ? 'Edit team member' : 'New team member',
        submitLabel: user ? 'Save changes' : 'Create account',
        body: `${F.input('name', 'Full name', user ? user.name : '', { req: true })}
          ${F.input('email', 'Email', user ? user.email : '', { type: 'email', req: true, readonly: !!(user && user.role === 'Admin') })}
          ${F.input('password', user ? 'New password (optional)' : 'Password', '', { type: 'password', placeholder: user ? 'Leave blank to keep current' : 'At least 6 characters' })}
          ${user && user.role === 'Admin' ? '<input type="hidden" name="status" value="Active" /><div class="pill-note">This is the built-in administrator. Its address stays admin@gmail.com and the account stays active; you can change the display name or reset the password.</div>' : F.select('status', 'Status', user ? user.status : 'Active', ['Active', 'Inactive'])}
          ${user && user.role === 'Admin' ? '' : '<div class="pill-note">Team members get every operational module. Administrator rights cannot be granted here.</div>'}`,
        async onSubmit(form) {
          const name = v(form, 'name');
          const email = norm(v(form, 'email'));
          const pass = v(form, 'password');
          if (!name || !email) throw new Error('Name and email are required.');
          const body = { name, email, password: pass || undefined };
          if (!user || user.role !== 'Admin') body.status = v(form, 'status') || 'Active';
          if (user) await API.patch('/api/users/' + encodeURIComponent(user.id), body);
          else await API.post('/api/users', body);
          await Auth.reload();
          App.rerender();
          UI.toast('Account saved.', 'ok');
        }
      });
    };

    root.querySelector('#addUser').addEventListener('click', () => openForm(null));
    root.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openForm(db.users.find(u => u.id === b.dataset.edit))));
    root.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      const u = db.users.find(x => x.id === b.dataset.del);
      if (!u || u.role === 'Admin') return;
      if (!(await UI.confirm(`Remove the account for ${esc(u.email)}? They will be signed out everywhere.`, { confirmLabel: 'Remove' }))) return;
      try {
        await API.del('/api/users/' + encodeURIComponent(u.id));
        await Auth.reload(); App.rerender(); UI.toast('Account removed.');
      } catch (err) { UI.toast(err.message, 'bad'); }
    }));
    root.querySelectorAll('[data-portal]').forEach(b => b.addEventListener('click', () => {
      const u = db.users.find(x => x.id === b.dataset.portal);
      const party = u && byId(u.role === 'Customer' ? 'customers' : 'suppliers', u.partyId);
      if (party) PartyAccount.open(u.role, party);
      else UI.toast('The linked customer or supplier record no longer exists.', 'bad');
    }));
    root.querySelectorAll('[data-revoke]').forEach(b => b.addEventListener('click', async () => {
      const u = db.users.find(x => x.id === b.dataset.revoke);
      if (!u) return;
      if (!(await UI.confirm(`Revoke the portal login for ${esc(u.email)}? The customer record stays.`, { confirmLabel: 'Revoke' }))) return;
      try {
        await API.del('/api/party-account', { partyId: u.partyId });
        await Auth.reload(); App.rerender(); UI.toast('Portal login revoked.');
      } catch (err) { UI.toast(err.message, 'bad'); }
    }));
  }
});

/* ============================================================
   Audit trail
   ============================================================ */
App.register('audit', {
  title: 'Audit Trail',
  render(root) {
    if (!Auth.isAdmin()) {
      root.innerHTML = head('Audit Trail') + `<div class="card">${UI.empty('Administrator only', 'Only the administrator can view the audit trail.')}</div>`;
      return;
    }
    const events = (db.auditTrail || []).slice().reverse();
    const body = events.map(e => `<tr>
      <td>${esc(new Date(e.at).toLocaleString('en-IN'))}</td>
      <td>${esc(e.user)}</td>
      <td>${badge(e.action)}</td>
      <td>${esc(e.entity)}</td>
      <td>${esc(e.ref)}</td>
      <td class="cell-sub">${esc(e.detail || '')}</td>
    </tr>`).join('');
    root.innerHTML = `${head('Audit Trail', 'Every create, update, delete, posting, sign-in and export recorded with the user and timestamp.', '<button class="btn btn-ghost" id="btnExportAudit">Export CSV</button>')}
      <div class="card" style="padding:0;overflow:hidden">
        <div class="table-wrap" style="border:0"><table>
          <thead><tr><th>When</th><th>User</th><th>Action</th><th>Entity</th><th>Reference</th><th>Detail</th></tr></thead>
          <tbody>${body || `<tr><td colspan="6">${UI.empty('No events recorded yet')}</td></tr>`}</tbody>
        </table></div>
      </div>`;
    root.querySelector('#btnExportAudit').addEventListener('click', () => {
      if (!events.length) { UI.toast('No events to export.', 'bad'); return; }
      const csv = [['When', 'User', 'Action', 'Entity', 'Reference', 'Detail'],
        ...events.map(e => [new Date(e.at).toISOString(), e.user, e.action, e.entity, e.ref, e.detail])]
        .map(r => r.map(x => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `audit-trail-${todayISO()}.csv`;
      a.click();
    });
  }
});

/* ---------- boot ---------- */
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    const root = document.getElementById('modalRoot');
    if (!root.hidden) { root.hidden = true; root.innerHTML = ''; }
  }
});

(async () => {
  try {
    const restored = await Auth.restore();
    if (!restored) document.getElementById('authScreen').hidden = false;
  } catch (err) {
    document.getElementById('authScreen').hidden = false;
    const box = document.getElementById('loginError');
    if (box && /reach the server/i.test(err.message)) {
      box.textContent = 'The application server is not running. Start it with “bun run server/index.js”.';
      box.hidden = false;
    }
  }
})();

/* ---------- server health check ---------- */
(async function checkServer() {
  let ok = false;
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    ok = r.ok;
  } catch (e) { ok = false; }
  if (ok) return;
  const banner = document.createElement('div');
  banner.style.cssText = 'position:fixed;top:0;left:0;right:0;padding:10px 14px;background:#fdecea;color:#8a2f24;font-size:13px;text-align:center;z-index:9999;font-weight:600';
  banner.textContent = 'Server not running. Open a terminal in the project folder and run: bun run server/index.js';
  document.body.appendChild(banner);
})();
