/* ============================================================
   Trade Flow ERP — boot, auth forms, settings pages
   ============================================================ */
'use strict';

/* ---------- auth screen ---------- */
document.querySelectorAll('.auth-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.auth-tab').forEach(t => t.classList.toggle('is-active', t === tab));
    const isLogin = tab.dataset.tab === 'login';
    document.getElementById('loginForm').hidden = !isLogin;
    document.getElementById('registerForm').hidden = isLogin;
  });
});

['loginForm', 'registerForm'].forEach(id => {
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
});

document.getElementById('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  const err = document.getElementById('loginError');
  err.hidden = true;
  try {
    await Auth.login(f.email.value, f.password.value);
    f.reset();
    UI.toast('Signed in. Welcome back.', 'ok');
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

document.getElementById('registerForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  const err = document.getElementById('registerError');
  err.hidden = true;
  if (f.password.value !== f.confirm.value) {
    err.textContent = 'Passwords do not match.';
    err.hidden = false;
    return;
  }
  try {
    await Auth.register({ name: f.name.value, email: f.email.value, password: f.password.value, company: f.company.value });
    f.reset();
    UI.toast('Account created. You are now signed in.', 'ok');
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

/* ---------- global actions ---------- */
const ACTIONS = {
  'auth.logout': () => {
    Auth.logout();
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
  exportBackup() {
    const payload = { format: 'tradeflow-erp-backup', version: DB_VERSION, exportedAt: new Date().toISOString(), data: db };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `tradeflow-backup-${todayISO()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    Audit.log('EXPORT', 'Backup', todayISO(), 'Full data export');
    save();
    UI.toast('Backup downloaded.', 'ok');
  },
  importBackup(file, cb) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        const state = parsed.data || parsed;
        if (!state || !Array.isArray(state.users)) throw new Error('This file is not a Trade Flow backup.');
        window.db = state;
        save();
        cb(null);
        UI.toast('Backup restored.', 'ok');
      } catch (err) { cb(err); }
    };
    reader.readAsText(file);
  }
};

App.register('company', {
  title: 'Company Profile',
  render(root) {
    const c = db.company || {};
    root.innerHTML = `
      ${head('Company Profile', 'These details appear on every quotation, order and invoice you print.')}
      <div class="card">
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
              <div style="width:150px;height:70px;border:1px dashed var(--line-2);border-radius:9px;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#fafbfd">
                ${c.logo ? `<img src="${c.logo}" style="max-width:100%;max-height:100%;object-fit:contain" alt="logo"/>` : '<span class="muted">No logo</span>'}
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
      <div class="cols-2">
        <div class="card">
          <div class="card-head"><div><h3>Data &amp; backup</h3><div class="muted">Everything lives in this browser.</div></div></div>
          <div class="toolbar">
            <button class="btn btn-ghost" id="btnExport">Download backup</button>
            <button class="btn btn-ghost" id="btnImport">Restore backup</button>
            <input type="file" id="importFile" accept="application/json" hidden />
            <button class="btn btn-danger" id="btnReset">Reset all data</button>
          </div>
          <p class="muted" style="margin-top:10px">A backup contains all masters, documents, accounts and user accounts. Restoring replaces the current data in this browser.</p>
        </div>
        <div class="card">
          <div class="card-head"><div><h3>Workspace at a glance</h3></div></div>
          <div class="kv">
            <div class="k">Customers</div><div class="v">${db.customers.length}</div>
            <div class="k">Suppliers</div><div class="v">${db.suppliers.length}</div>
            <div class="k">Items</div><div class="v">${db.items.length}</div>
            <div class="k">Sales invoices</div><div class="v">${db.salesInvoices.length}</div>
            <div class="k">Purchase invoices</div><div class="v">${db.purchaseInvoices.length}</div>
            <div class="k">User accounts</div><div class="v">${db.users.length}</div>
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

    root.querySelector('#btnExport').addEventListener('click', () => Company.exportBackup());
    const importFile = root.querySelector('#importFile');
    root.querySelector('#btnImport').addEventListener('click', () => importFile.click());
    importFile.addEventListener('change', () => {
      const f = importFile.files[0];
      if (!f) return;
      UI.confirm('Restoring a backup replaces all current data. Continue?', { confirmLabel: 'Restore' }).then(ok => {
        if (!ok) return;
        Company.importBackup(f, err => {
          if (err) { UI.toast(err.message, 'bad'); return; }
          App.buildNav(); App.rerender();
        });
        importFile.value = '';
      });
    });
    root.querySelector('#btnReset').addEventListener('click', async () => {
      const ok = await UI.confirm('This permanently deletes all customers, suppliers, items, documents, accounts and extra users in this browser. The administrator account is kept. Continue?', { confirmLabel: 'Delete everything', title: 'Reset all data' });
      if (!ok) return;
      try { localStorage.removeItem(STORE_KEY); } catch (e) {}
      location.reload();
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
    const rows = db.users.map(u => `<tr>
      <td><div class="cell-main">${esc(u.name)}</div><div class="cell-sub">${esc(u.email)}</div></td>
      <td>${u.role === 'Admin' ? '<span class="badge brand">Administrator</span>' : '<span class="badge">Team member</span>'}</td>
      <td>${badge(u.status)}</td>
      <td>${esc((u.createdAt || '').slice(0, 10))}</td>
      <td><div class="row-actions">
        <button class="btn btn-ghost btn-sm" data-edit="${u.id}">Edit</button>
        ${u.role === 'Admin' ? '<span class="tag">Protected</span>' : `<button class="btn btn-danger btn-sm" data-del="${u.id}">Remove</button>`}
      </div></td></tr>`).join('');

    root.innerHTML = `${head('User Accounts', 'There is exactly one administrator. Everyone else gets full operational access without account-management rights.', '<button class="btn btn-primary" id="addUser">New user</button>')}
      <div class="card" style="padding:0;overflow:hidden">
        <div class="table-wrap" style="border:0"><table>
          <thead><tr><th>User</th><th>Role</th><th>Status</th><th>Created</th><th></th></tr></thead>
          <tbody>${rows || `<tr><td colspan="5">${UI.empty('No users yet')}</td></tr>`}</tbody>
        </table></div>
      </div>
      <div class="card"><h3 style="font-size:13px;margin-bottom:6px">About administrator access</h3>
        <p class="muted">The administrator account is <code>admin@gmail.com</code> and is created by the system. It cannot be duplicated, renamed into another admin, or recreated through sign-up. Administrator rights cover user management, the audit trail and data reset.</p>
      </div>`;

    const openForm = (user) => {
      UI.openModal({
        title: user ? 'Edit user' : 'New user',
        submitLabel: user ? 'Save changes' : 'Create user',
        body: `${F.input('name', 'Full name', user ? user.name : '', { req: true })}
          ${F.input('email', 'Email', user ? user.email : '', { type: 'email', req: true, readonly: !!(user && user.role === 'Admin') })}
          ${F.input('password', user ? 'New password (optional)' : 'Password', '', { type: 'password', placeholder: user ? 'Leave blank to keep current' : 'At least 6 characters' })}
          ${user && user.role === 'Admin' ? '<input type="hidden" name="status" value="Active" /><div class="pill-note">This is the built-in administrator. Its address stays admin@gmail.com and the account always remains active; you can change the display name or reset the password.</div>' : F.select('status', 'Status', user ? user.status : 'Active', ['Active', 'Inactive'])}
          ${user && user.role === 'Admin' ? '' : '<div class="pill-note">New accounts are always created with the team-member role. Administrator access cannot be granted here.</div>'}`,
        onSubmit(form) {
          const name = v(form, 'name'), email = norm(v(form, 'email')), pass = v(form, 'password');
          if (!name || !email) throw new Error('Name and email are required.');
          if (db.users.some(x => norm(x.email) === email && (!user || x.id !== user.id))) throw new Error('That email is already registered.');
          if (!user && pass.length < 6) throw new Error('Password must be at least 6 characters.');
          if (email === 'admin@gmail.com' && !user) throw new Error('That address is reserved for the administrator.');
          if (user && user.role === 'Admin') {
            user.name = name;
            if (pass) { user.salt = makeSalt(); user.passHash = hashPassword(pass, user.salt); }
            Audit.log('UPDATE', 'User', user.email, 'Administrator profile');
            save(); App.rerender(); UI.toast('User saved.', 'ok');
            return;
          }
          if (user) {
            user.name = name; user.email = email; user.status = v(form, 'status');
            if (pass) { user.salt = makeSalt(); user.passHash = hashPassword(pass, user.salt); }
            Audit.log('UPDATE', 'User', email, '');
          } else {
            const salt = makeSalt();
            db.users.push({ id: uid('USR'), name, email, role: 'User', status: v(form, 'status'), salt, passHash: hashPassword(pass, salt), createdAt: new Date().toISOString() });
            Audit.log('CREATE', 'User', email, '');
          }
          save(); App.rerender(); UI.toast('User saved.', 'ok');
        }
      });
    };
    root.querySelector('#addUser').addEventListener('click', () => openForm(null));
    root.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openForm(db.users.find(u => u.id === b.dataset.edit))));
    root.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      const u = db.users.find(x => x.id === b.dataset.del);
      if (!u || u.role === 'Admin') return;
      if (!(await UI.confirm(`Remove the account for ${u.email}?`, { confirmLabel: 'Remove' }))) return;
      db.users = db.users.filter(x => x.id !== u.id);
      Audit.log('DELETE', 'User', u.email, '');
      save(); App.rerender(); UI.toast('User removed.');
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
    root.innerHTML = `${head('Audit Trail', 'Every create, update, delete, posting, sign-in and export is recorded with the user and timestamp.', '<button class="btn btn-ghost" id="btnExportAudit">Export CSV</button>')}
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
window.addEventListener('beforeprint', () => {});
if (!Auth.restore()) {
  document.getElementById('authScreen').hidden = false;
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    const root = document.getElementById('modalRoot');
    if (!root.hidden) { root.hidden = true; root.innerHTML = ''; }
  }
});
