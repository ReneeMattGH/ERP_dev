/* ============================================================
   Trade Flow ERP — SQLite data layer
   Rows live in a real database on the server. Each business
   record is a row in `records`; accounts, sessions and the
   revision counter have their own tables.
   ============================================================ */
'use strict';

import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const ADMIN_EMAIL = 'admin@gmail.com';
const ADMIN_PASSWORD = 'admin@1234';

export const COLLECTIONS = [
  'customers', 'suppliers', 'items', 'warehouses', 'territories', 'salesPersons', 'employees',
  'quotations', 'salesOrders', 'salesInvoices', 'purchaseOrders', 'purchaseInvoices',
  'stockAdjustments', 'receipts', 'payments', 'partyOpening', 'bankAccounts',
  'journalEntries', 'financeAccounts', 'boms', 'workOrders', 'productionEntries',
  'attendance', 'leaves', 'payroll', 'crmLeads', 'expenseClaims', 'auditTrail'
];
export const SINGLETONS = ['company', 'settings', 'meta'];
const WRITABLE = new Set([...COLLECTIONS, ...SINGLETONS]);
const PROTECTED_ACCOUNTS = new Set(['FA-CASH', 'FA-BANK', 'FA-AR', 'FA-INV', 'FA-AP', 'FA-GSTOUT', 'FA-GSTIN', 'FA-CAP', 'FA-SALES', 'FA-COGS', 'FA-OPEX']);

const FINANCE_SEED = [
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
const BANK_SEED = [
  { id: 'ACC_CASH', name: 'Cash in Hand', type: 'Cash', opening: 0 },
  { id: 'ACC_BANK', name: 'Bank Account', type: 'Bank', opening: 0 }
];

const norm = v => String(v ?? '').trim().toLowerCase();
const partyIdOf = u => (u ? String(u.partyId || u.party_id || '') : '');
const nowISO = () => new Date().toISOString();
const rid = prefix => prefix + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 6).toUpperCase();

function hash(password) {
  return Bun.password.hashSync(String(password), { algorithm: 'argon2id', memoryCost: 19456, timeCost: 2 });
}
function verify(password, stored) {
  try { return Bun.password.verifySync(String(password), String(stored)); } catch { return false; }
}

export function openStore(dbPath) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  const db = new Database(dbPath, { create: true });
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS records (
      coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (coll, id)
    );
    CREATE TABLE IF NOT EXISTS singletons (
      name TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      role TEXT NOT NULL, status TEXT NOT NULL, party_id TEXT,
      password_hash TEXT NOT NULL, must_change INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pending_registrations (
      email TEXT PRIMARY KEY, name TEXT NOT NULL, company TEXT NOT NULL,
      role TEXT NOT NULL, password_hash TEXT NOT NULL, otp_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS records_coll ON records(coll);
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  `);

  const store = { db };

  const q = {
    rec: db.query('SELECT data FROM records WHERE coll = ? AND id = ?'),
    putRec: db.query(`INSERT INTO records (coll, id, data, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(coll, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`),
    delRec: db.query('DELETE FROM records WHERE coll = ? AND id = ?'),
    putSingle: db.query(`INSERT INTO singletons (name, data, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(name) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`),
    getSingle: db.query('SELECT data FROM singletons WHERE name = ?'),
    userByEmail: db.query('SELECT * FROM users WHERE email = ?'),
    userById: db.query('SELECT * FROM users WHERE id = ?'),
    userByParty: db.query('SELECT * FROM users WHERE party_id = ? AND role = ?'),
    usersAll: db.query('SELECT * FROM users ORDER BY created_at'),
    putUser: db.query(`INSERT INTO users (id, email, name, role, status, party_id, password_hash, must_change, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    delUser: db.query('DELETE FROM users WHERE id = ?'),
    session: db.query('SELECT * FROM sessions WHERE token = ?'),
    putSession: db.query('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)'),
    delSession: db.query('DELETE FROM sessions WHERE token = ?'),
    delUserSessions: db.query('DELETE FROM sessions WHERE user_id = ?'),
    pendingByEmail: db.query('SELECT * FROM pending_registrations WHERE email = ?'),
    putPending: db.query(`INSERT INTO pending_registrations (email, name, company, role, password_hash, otp_hash, expires_at, attempts, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT(email) DO UPDATE SET name = excluded.name, company = excluded.company, role = excluded.role,
        password_hash = excluded.password_hash, otp_hash = excluded.otp_hash, expires_at = excluded.expires_at,
        attempts = 0, created_at = excluded.created_at`),
    delPending: db.query('DELETE FROM pending_registrations WHERE email = ?'),
    updatePendingOtp: db.query('UPDATE pending_registrations SET otp_hash = ?, expires_at = ?, attempts = 0 WHERE email = ?'),
    updatePendingAttempts: db.query('UPDATE pending_registrations SET attempts = ? WHERE email = ?'),
    rev: db.query(`SELECT value FROM meta_state WHERE key = 'rev'`)
  };

  /* ---------------- seeding ---------------- */
  const admin = q.userByEmail.get(ADMIN_EMAIL);
  if (!admin) {
    q.putUser.run('USR_ADMIN', ADMIN_EMAIL, 'Administrator', 'Admin', 'Active', null, hash(ADMIN_PASSWORD), 0, nowISO());
  }
  if (!q.rev.get()) db.query(`INSERT INTO meta_state (key, value) VALUES ('rev', '1')`).run();
  if (!q.getSingle.get('meta')) q.putSingle.run('meta', JSON.stringify({ version: 2, createdAt: nowISO() }), nowISO());
  if (!q.getSingle.get('company')) q.putSingle.run('company', JSON.stringify({}), nowISO());
  if (!q.getSingle.get('settings')) q.putSingle.run('settings', JSON.stringify({ stockIncludeDraft: false, currency: 'INR' }), nowISO());
  if (!db.query(`SELECT 1 AS x FROM records WHERE coll = 'financeAccounts' LIMIT 1`).get()) {
    FINANCE_SEED.forEach(a => q.putRec.run('financeAccounts', a.id, JSON.stringify(a), nowISO()));
  }
  if (!db.query(`SELECT 1 AS x FROM records WHERE coll = 'bankAccounts' LIMIT 1`).get()) {
    BANK_SEED.forEach(a => q.putRec.run('bankAccounts', a.id, JSON.stringify(a), nowISO()));
  }

  /* ---------------- helpers ---------------- */
  function rev() { return Number((q.rev.get() || {}).value || 1); }
  function bumpRev() {
    const next = rev() + 1;
    db.query(`INSERT INTO meta_state (key, value) VALUES ('rev', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(String(next));
    return next;
  }
  function publicUser(row) {
    if (!row) return null;
    return {
      id: row.id, email: row.email, name: row.name, role: row.role, status: row.status,
      partyId: row.party_id || '', partyType: row.party_id ? row.role : '',
      mustChange: !!row.must_change, createdAt: row.created_at
    };
  }
  function readState() {
    const out = {};
    COLLECTIONS.forEach(c => { out[c] = []; });
    for (const row of db.query('SELECT coll, data FROM records ORDER BY rowid').all()) {
      if (!out[row.coll]) continue;
      try { out[row.coll].push(JSON.parse(row.data)); } catch { /* skip corrupt row */ }
    }
    SINGLETONS.forEach(name => {
      const r = q.getSingle.get(name);
      out[name] = r ? JSON.parse(r.data) : {};
    });
    out.users = q.usersAll.all().map(publicUser);
    return out;
  }
  function stateFor(user) {
    const full = readState();
    if (!user || (user.role !== 'Customer' && user.role !== 'Supplier')) return full;
    const isCustomer = user.role === 'Customer';
    const pid = partyIdOf(user);
    const empty = {};
    COLLECTIONS.forEach(c => { empty[c] = []; });
    const partyColl = isCustomer ? 'customers' : 'suppliers';
    const invColl = isCustomer ? 'salesInvoices' : 'purchaseInvoices';
    const voucherColl = isCustomer ? 'receipts' : 'payments';
    const fk = isCustomer ? 'customerId' : 'supplierId';
    const party = full[partyColl].find(p => p.id === pid);
    const docs = full[invColl].filter(d => d[fk] === pid);
    const itemIds = new Set();
    docs.forEach(d => (d.lines || []).forEach(l => { if (l.itemId) itemIds.add(l.itemId); }));
    return Object.assign(empty, {
      company: full.company, settings: full.settings, meta: full.meta,
      [partyColl]: party ? [party] : [],
      [invColl]: docs,
      [voucherColl]: full[voucherColl].filter(v => v.partyId === pid),
      partyOpening: full.partyOpening.filter(o => o.partyId === pid),
      items: full.items.filter(i => itemIds.has(i.id)),
      users: full.users.filter(u => u.id === user.id)
    });
  }

  function logAudit(actor, action, entity, ref, detail) {
    const row = {
      id: rid('AUD'), at: nowISO(), user: actor || 'system', action,
      entity: entity || '', ref: ref || '', detail: detail || ''
    };
    q.putRec.run('auditTrail', row.id, JSON.stringify(row), row.at);
    const count = db.query(`SELECT COUNT(*) AS n FROM records WHERE coll = 'auditTrail'`).get().n;
    if (count > 2000) {
      db.query(`DELETE FROM records WHERE coll = 'auditTrail' AND rowid IN
        (SELECT rowid FROM records WHERE coll = 'auditTrail' ORDER BY rowid LIMIT ?)`).run(count - 1500);
    }
  }

  /* ---------------- sync ---------------- */
  function applySync(actor, payload) {
    if (!actor || (actor.role !== 'Admin' && actor.role !== 'User')) {
      const e = new Error('This account has read-only access.');
      e.status = 403;
      throw e;
    }
    const sets = Array.isArray(payload && payload.sets) ? payload.sets.slice(0, 4000) : [];
    const dels = Array.isArray(payload && payload.dels) ? payload.dels.slice(0, 2000) : [];
    const touched = new Set();
    const at = nowISO();

    db.transaction(() => {
      for (const s of sets) {
        if (!s || typeof s !== 'object') continue;
        const coll = String(s.coll || '');
        if (!WRITABLE.has(coll) || coll === 'users') continue;
        const row = s.row;
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const json = JSON.stringify(row);
        if (json.length > 512 * 1024) continue;
        if (SINGLETONS.includes(coll)) {
          q.putSingle.run(coll, json, at);
          touched.add(coll);
          continue;
        }
        const id = String(row.id || s.id || '');
        if (!id) continue;
        if (coll === 'financeAccounts') {
          const existing = q.rec.get(coll, id);
          if (existing) {
            const parsed = JSON.parse(existing.data);
            if (parsed.system || PROTECTED_ACCOUNTS.has(id)) continue;
          }
        }
        q.putRec.run(coll, id, json, at);
        touched.add(coll);
      }
      for (const d of dels) {
        if (!d || typeof d !== 'object') continue;
        const coll = String(d.coll || '');
        const id = String(d.id || '');
        if (!WRITABLE.has(coll) || coll === 'users' || !id) continue;
        if (coll === 'financeAccounts' && PROTECTED_ACCOUNTS.has(id)) continue;
        q.delRec.run(coll, id);
        if (coll === 'customers' || coll === 'suppliers') {
          const linked = q.userByParty.all(id, coll === 'customers' ? 'Customer' : 'Supplier');
          linked.forEach(u => { q.delUserSessions.run(u.id); q.delUser.run(u.id); });
        }
        touched.add(coll);
      }
    })();

    const next = bumpRev();
    return { rev: next, colls: [...touched] };
  }

  /* ---------------- accounts ---------------- */
  function login(email, password) {
    const row = q.userByEmail.get(norm(email));
    const generic = new Error('Email or password is incorrect.');
    if (!row) {
      Bun.password.verifySync(String(password), Bun.password.hashSync('placeholder-value', { algorithm: 'argon2id' }));
      throw generic;
    }
    if (!verify(password, row.password_hash)) throw generic;
    if (row.status !== 'Active') throw new Error('This account has been disabled. Contact your administrator.');
    return publicUser(row);
  }

  function createSession(userId, days = 7) {
    const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
    const created = nowISO();
    const expires = new Date(Date.now() + days * 86400000).toISOString();
    q.putSession.run(token, userId, created, expires);
    return { token, expires };
  }
  function sessionUser(token) {
    if (!token) return null;
    const s = q.session.get(String(token));
    if (!s) return null;
    if (new Date(s.expires_at).getTime() < Date.now()) {
      q.delSession.run(s.token);
      return null;
    }
    const u = q.userById.get(s.user_id);
    if (!u || u.status !== 'Active') return null;
    return publicUser(u);
  }
  function destroySession(token) { if (token) q.delSession.run(String(token)); }
  function purgeSessions() {
    db.query('DELETE FROM sessions WHERE expires_at < ?').run(nowISO());
  }

  function genOtp() { return String(Math.floor(100000 + Math.random() * 900000)); }

  function createPendingRegistration({ name, email, password, company, role }) {
    const clean = norm(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error('Enter a valid email address.');
    if (clean === ADMIN_EMAIL) throw new Error('This address is reserved for the system administrator.');
    if (q.userByEmail.get(clean)) throw new Error('An account with this email already exists.');
    if (String(password || '').length < 6) throw new Error('Password must be at least 6 characters.');
    const wanted = role === 'Customer' || role === 'Supplier' ? role : 'User';
    const displayName = String(name || '').trim() || clean.split('@')[0];
    const orgName = String(company || '').trim();
    const code = genOtp();
    const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    db.transaction(() => {
      q.putPending.run(clean, displayName, orgName, wanted, hash(password), hash(code), expires, nowISO());
    })();
    logAudit(clean, 'SIGNUP_STARTED', wanted === 'User' ? 'User' : wanted, clean, 'Email verification pending');
    return { email: clean, code, expiresIn: 600 };
  }

  function verifyRegistration({ email, code }) {
    const clean = norm(email);
    const pending = q.pendingByEmail.get(clean);
    if (!pending) throw new Error('No pending registration for this email. Please sign up again.');
    if (new Date(pending.expires_at).getTime() < Date.now()) throw new Error('Your verification code has expired. Request a new one.');
    if (pending.attempts >= 5) throw new Error('Too many incorrect attempts. Request a new code.');
    q.updatePendingAttempts.run(pending.attempts + 1, clean);
    if (!verify(code, pending.otp_hash)) throw new Error('Incorrect verification code.');

    const created = db.transaction(() => {
      let partyId = null;
      if (pending.role !== 'User') {
        const coll = pending.role === 'Customer' ? 'customers' : 'suppliers';
        const prefix = pending.role === 'Customer' ? 'CUS' : 'SUP';
        const partyCode = nextCode(coll, prefix);
        const party = pending.role === 'Customer'
          ? { id: partyCode, code: partyCode, name: pending.company || pending.name, gstin: '', phone: '', email: clean, city: '', state: 'Tamil Nadu', address: '', territory: '', salesPersonId: '' }
          : { id: partyCode, code: partyCode, name: pending.company || pending.name, gstin: '', phone: '', email: clean, city: '', state: 'Tamil Nadu', address: '', contactPerson: pending.name };
        q.putRec.run(coll, partyCode, JSON.stringify(party), nowISO());
        partyId = partyCode;
      }
      const id = rid('USR_');
      q.putUser.run(id, clean, pending.name, pending.role, 'Active', partyId, pending.password_hash, 0, nowISO());
      if (pending.role === 'User') {
        const co = JSON.parse((q.getSingle.get('company') || {}).data || '{}');
        if (!co.name && pending.company) q.putSingle.run('company', JSON.stringify({ ...co, name: pending.company }), nowISO());
      }
      q.delPending.run(clean);
      return id;
    })();

    logAudit(clean, 'SIGNUP', pending.role === 'User' ? 'User' : pending.role, clean, pending.role === 'User' ? 'Team account created' : `${pending.role} portal account created`);
    bumpRev();
    return publicUser(q.userById.get(created));
  }

  function resendRegistrationOtp(email) {
    const clean = norm(email);
    const pending = q.pendingByEmail.get(clean);
    if (!pending) throw new Error('No pending registration for this email. Please sign up again.');
    const code = genOtp();
    const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    q.updatePendingOtp.run(hash(code), expires, clean);
    return { email: clean, code, expiresIn: 600 };
  }

  function deletePendingRegistration(email) {
    q.delPending.run(norm(email));
  }

  function nextCode(coll, prefix) {
    const rows = db.query('SELECT id FROM records WHERE coll = ?').all(coll);
    let max = 0;
    rows.forEach(r => {
      const m = String(r.id).match(new RegExp('^' + prefix + '(\\d+)$'));
      if (m) max = Math.max(max, Number(m[1]));
    });
    return prefix + String(max + 1).padStart(3, '0');
  }

  function createUser({ name, email, password, status, role }) {
    const clean = norm(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error('Enter a valid email address.');
    if (clean === ADMIN_EMAIL) throw new Error('That address is reserved for the administrator.');
    if (q.userByEmail.get(clean)) throw new Error('That email is already registered.');
    if (String(password || '').length < 6) throw new Error('Password must be at least 6 characters.');
    const id = rid('USR_');
    q.putUser.run(id, clean, String(name || '').trim() || clean.split('@')[0], 'User', status === 'Inactive' ? 'Inactive' : 'Active', null, hash(password), 0, nowISO());
    logAudit('admin', 'CREATE', 'User', clean, 'Team account');
    bumpRev();
    return publicUser(q.userById.get(id));
  }

  function updateUser(id, changes) {
    const row = q.userById.get(String(id || ''));
    if (!row) throw new Error('That account no longer exists.');
    const name = String(changes.name ?? row.name).trim() || row.name;
    let email = row.email;
    if (row.role !== 'Admin' && changes.email !== undefined) {
      const clean = norm(changes.email);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error('Enter a valid email address.');
      if (clean === ADMIN_EMAIL) throw new Error('That address is reserved for the administrator.');
      const clash = q.userByEmail.get(clean);
      if (clash && clash.id !== row.id) throw new Error('That email is already registered.');
      email = clean;
    }
    const status = row.role === 'Admin' ? 'Active'
      : (changes.status === 'Inactive' ? 'Inactive' : 'Active');
    const pass = String(changes.password || '');
    if (pass && pass.length < 6) throw new Error('Password must be at least 6 characters.');
    q.putUser.run(row.id, email, name, row.role, status, row.party_id, pass ? hash(pass) : row.password_hash, 0, row.created_at);
    if (status === 'Inactive') q.delUserSessions.run(row.id);
    logAudit('admin', 'UPDATE', 'User', email, row.role === 'Admin' ? 'Administrator profile' : '');
    bumpRev();
    return publicUser(q.userById.get(row.id));
  }

  function deleteUser(id) {
    const row = q.userById.get(String(id || ''));
    if (!row) return false;
    if (row.role === 'Admin') throw new Error('The administrator account cannot be removed.');
    q.delUserSessions.run(row.id);
    q.delUser.run(row.id);
    logAudit('admin', 'DELETE', 'User', row.email, '');
    bumpRev();
    return true;
  }

  function setPartyAccount({ partyType, partyId, email, password, status }) {
    const type = partyType === 'Supplier' ? 'Supplier' : 'Customer';
    const coll = type === 'Customer' ? 'customers' : 'suppliers';
    const partyRow = q.rec.get(coll, String(partyId || ''));
    if (!partyRow) throw new Error('That party no longer exists.');
    const party = JSON.parse(partyRow.data);
    const existing = q.userByParty.get(party.id, type);
    const clean = norm(email || (existing ? existing.email : party.email));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error('Enter a valid email address for the login.');
    if (clean === ADMIN_EMAIL) throw new Error('That address is reserved for the administrator.');
    const clash = q.userByEmail.get(clean);
    if (clash && (!existing || clash.id !== existing.id)) throw new Error('That email is already registered.');
    const pass = String(password || '');
    if (!existing && pass.length < 6) throw new Error('Set a password of at least 6 characters.');
    if (pass && pass.length < 6) throw new Error('Password must be at least 6 characters.');
    const wantedStatus = status === 'Inactive' ? 'Inactive' : 'Active';
    let id;
    if (existing) {
      id = existing.id;
      q.putUser.run(id, clean, party.name, type, wantedStatus, party.id, pass ? hash(pass) : existing.password_hash, 0, existing.created_at);
      if (wantedStatus === 'Inactive') q.delUserSessions.run(id);
    } else {
      id = rid('USR_');
      q.putUser.run(id, clean, party.name, type, wantedStatus, party.id, hash(pass), 0, nowISO());
    }
    if (!party.email) q.putRec.run(coll, party.id, JSON.stringify({ ...party, email: clean }), nowISO());
    logAudit('admin', existing ? 'UPDATE' : 'CREATE', `${type} account`, clean, party.name);
    bumpRev();
    return publicUser(q.userById.get(id));
  }

  function revokePartyAccount(partyId) {
    const rows = db.query('SELECT * FROM users WHERE party_id = ?').all(String(partyId || ''));
    rows.forEach(u => { q.delUserSessions.run(u.id); q.delUser.run(u.id); logAudit('admin', 'DELETE', 'Portal account', u.email, ''); });
    if (rows.length) bumpRev();
    return rows.length;
  }

  function partyAccounts(partyId) {
    return db.query('SELECT * FROM users WHERE party_id = ?').all(String(partyId || '')).map(publicUser);
  }

  function changePassword(userId, current, next) {
    const row = q.userById.get(String(userId));
    if (!row) throw new Error('Account not found.');
    if (!verify(current, row.password_hash)) throw new Error('Your current password is incorrect.');
    if (String(next || '').length < 6) throw new Error('The new password must be at least 6 characters.');
    q.putUser.run(row.id, row.email, row.name, row.role, row.status, row.party_id, hash(next), 0, row.created_at);
    logAudit(row.email, 'UPDATE', 'Password', row.email, 'Changed by the account holder');
    return true;
  }

  function updatePartyProfile(user, data) {
    const coll = user.role === 'Customer' ? 'customers' : 'suppliers';
    const row = q.rec.get(coll, partyIdOf(user));
    if (!row) throw new Error('Your company record was not found.');
    const party = JSON.parse(row.data);
    const next = {
      ...party,
      name: String(data.name || party.name).trim(),
      phone: String(data.phone ?? party.phone ?? ''),
      email: String(data.email ?? party.email ?? ''),
      address: String(data.address ?? party.address ?? ''),
      city: String(data.city ?? party.city ?? ''),
      state: String(data.state ?? party.state ?? ''),
      gstin: String(data.gstin ?? party.gstin ?? '').toUpperCase()
    };
    if (user.role === 'Supplier') next.contactPerson = String(data.contactPerson ?? party.contactPerson ?? '');
    q.putRec.run(coll, party.id, JSON.stringify(next), nowISO());
    logAudit(user.email, 'UPDATE', 'Company profile', party.code, 'Updated by the account holder');
    bumpRev();
    return next;
  }

  /* ---------------- bulk ---------------- */
  function resetBusinessData() {
    db.transaction(() => {
      COLLECTIONS.forEach(coll => {
        if (coll === 'financeAccounts') return;
        db.query('DELETE FROM records WHERE coll = ?').run(coll);
      });
      BANK_SEED.forEach(a => q.putRec.run('bankAccounts', a.id, JSON.stringify(a), nowISO()));
      q.putSingle.run('company', JSON.stringify({}), nowISO());
      q.putSingle.run('settings', JSON.stringify({ stockIncludeDraft: false, currency: 'INR' }), nowISO());
      db.query(`DELETE FROM users WHERE role <> 'Admin'`).run();
      db.query('DELETE FROM sessions WHERE user_id NOT IN (SELECT id FROM users)').run();
      db.query('DELETE FROM pending_registrations').run();
    })();
    logAudit('admin', 'RESET', 'Workspace', 'all', 'All business data cleared');
    return bumpRev();
  }

  function importState(state) {
    if (!state || typeof state !== 'object') throw new Error('This file is not a Trade Flow backup.');
    db.transaction(() => {
      COLLECTIONS.forEach(coll => {
        if (coll === 'financeAccounts') return;
        db.query('DELETE FROM records WHERE coll = ?').run(coll);
      });
      COLLECTIONS.forEach(coll => {
        if (coll === 'financeAccounts') return;
        (Array.isArray(state[coll]) ? state[coll] : []).forEach(row => {
          if (row && typeof row === 'object' && row.id) q.putRec.run(coll, String(row.id), JSON.stringify(row), nowISO());
        });
      });
      SINGLETONS.forEach(name => {
        if (state[name] && typeof state[name] === 'object') q.putSingle.run(name, JSON.stringify(state[name]), nowISO());
      });
    })();
    logAudit('admin', 'RESTORE', 'Backup', nowISO().slice(0, 10), 'Data restored from file');
    return bumpRev();
  }

  Object.assign(store, {
    rev, bumpRev, readState, stateFor, applySync, logAudit,
    login, createSession, sessionUser, destroySession, purgeSessions,
    createPendingRegistration, verifyRegistration, resendRegistrationOtp, deletePendingRegistration,
    createUser, updateUser, deleteUser, setPartyAccount, revokePartyAccount, partyAccounts, changePassword,
    updatePartyProfile, resetBusinessData, importState, nextCode
  });
  return store;
}
