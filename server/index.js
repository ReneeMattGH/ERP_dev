/* ============================================================
   Trade Flow ERP — application server
   Static files + JSON API + live WebSocket updates.
   Run with:  bun run server/index.js
   ============================================================ */
'use strict';

import { openStore } from './db.js';
import { readFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');

// load a local .env file if present, so email keys are picked up
try {
  const envText = readFileSync(join(ROOT, '.env'), 'utf8');
  envText.split(/\r?\n/).forEach(line => {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) return;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  });
} catch { /* no .env file */ }
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = process.env.TF_DB || join(ROOT, 'data', 'tradeflow.db');

const store = openStore(DB_PATH);
store.purgeSessions();

const COOKIE = 'tf_session';
const SESSION_DAYS = 7;
const MAX_BODY = 4 * 1024 * 1024;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8'
};

const sockets = new Set();
const attempts = new Map();

/* ---------------- helpers ---------------- */
function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }
  });
}
function fail(status, message) {
  return json({ error: message }, status);
}
function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i < 0) return;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function sameOrigin(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.get('host'); } catch { return false; }
}
async function readBody(req) {
  const length = Number(req.headers.get('content-length') || 0);
  if (length > MAX_BODY) {
    const e = new Error('That request is too large.');
    e.status = 413;
    throw e;
  }
  const text = await req.text();
  if (!text) return {};
  if (text.length > MAX_BODY) {
    const e = new Error('That request is too large.');
    e.status = 413;
    throw e;
  }
  try { return JSON.parse(text); } catch {
    const e = new Error('Malformed request body.');
    e.status = 400;
    throw e;
  }
}
function currentUser(req) {
  const token = parseCookies(req.headers.get('cookie'))[COOKIE];
  return store.sessionUser(token);
}
function isStaff(user) { return !!user && (user.role === 'Admin' || user.role === 'User'); }
function isParty(user) { return !!user && (user.role === 'Customer' || user.role === 'Supplier'); }
function isAdmin(user) { return !!user && user.role === 'Admin'; }

function broadcast({ rev, by, origin, colls }) {
  const payload = JSON.stringify({ type: 'changed', rev, by: by || 'system', origin: origin || '', colls: colls || [] });
  for (const ws of sockets) {
    try { ws.send(payload); } catch { sockets.delete(ws); }
  }
}
const clientId = req => String(req.headers.get('x-client-id') || '');
const sessionCookie = token => `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

/* ---------------- static files ---------------- */
const BLOCKED_PREFIXES = ['data', 'server', 'node_modules', '.git', '.freebuff', '.cloud-attachments'];
async function serveStatic(pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  if (rel.endsWith('/')) rel += 'index.html';
  let decoded;
  try { decoded = decodeURIComponent(rel); } catch { return new Response('Bad request', { status: 400 }); }
  const full = resolve(ROOT, '.' + decoded);
  if (full !== ROOT && !full.startsWith(ROOT + sep)) return new Response('Forbidden', { status: 403 });
  const relative = full.slice(ROOT.length).replace(/^[\\/]+/, '');
  if (BLOCKED_PREFIXES.some(p => relative === p || relative.startsWith(p + sep) || relative.startsWith(p + '/'))) {
    return new Response('Not found', { status: 404 });
  }
  const file = Bun.file(full);
  if (!(await file.exists())) return new Response('Not found', { status: 404 });
  return new Response(file, {
    headers: {
      'content-type': MIME[extname(full).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store'
    }
  });
}

/* ---------------- email (OTP) ---------------- */
async function sendOtpEmail(email, code) {
  const key = process.env.VIPVAP_API_KEY || process.env.EMAIL_API_KEY;
  if (!key) {
    console.log('[dev otp] ' + email + ': ' + code);
    return { sent: false, dev: true };
  }
  const res = await fetch('https://api.vipvap.xyz/v1/send', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient: email, code: String(code) })
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const e = new Error('Could not send the verification email. ' + String(text).slice(0, 200));
    e.status = 502;
    throw e;
  }
  return { sent: true, dev: false };
}

/* ---------------- server ---------------- */
const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  development: true,
  async fetch(req, srv) {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method.toUpperCase();

    /* live updates */
    if (path === '/ws') {
      if (!sameOrigin(req)) return new Response('Forbidden', { status: 403 });
      const user = currentUser(req);
      if (!user) return new Response('Unauthorized', { status: 401 });
      if (srv.upgrade(req, { data: { userId: user.id, role: user.role } })) return;
      return new Response('Upgrade failed', { status: 500 });
    }

    if (!path.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
      return serveStatic(path);
    }

    /* api */
    try {
      if (!sameOrigin(req) && method !== 'GET') return fail(403, 'Cross-origin request blocked.');

      if (path === '/api/health') {
        return json({ ok: true, rev: store.rev(), service: 'trade-flow-erp', emailConfigured: !!(process.env.VIPVAP_API_KEY || process.env.EMAIL_API_KEY) });
      }

      if (path === '/api/login' && method === 'POST') {
        const data = await readBody(req);
        const key = String(data.email || '').toLowerCase().slice(0, 120);
        const record = attempts.get(key);
        if (record && record.count >= 8 && Date.now() - record.at < 10 * 60 * 1000) {
          return fail(429, 'Too many failed attempts. Try again in a few minutes.');
        }
        let user;
        try {
          user = store.login(data.email, data.password);
        } catch (err) {
          attempts.set(key, { count: (record && Date.now() - record.at < 10 * 60 * 1000 ? record.count : 0) + 1, at: Date.now() });
          store.logAudit(key || 'unknown', 'LOGIN', 'Session', '', 'Failed sign-in attempt');
          broadcast({ rev: store.rev(), by: 'system' });
          return fail(401, err.message);
        }
        attempts.delete(key);
        const session = store.createSession(user.id, SESSION_DAYS);
        store.logAudit(user.email, 'LOGIN', 'Session', '', 'Signed in');
        return json({ user, state: store.stateFor(user), rev: store.rev() }, 200, { 'set-cookie': sessionCookie(session.token) });
      }

      if (path === '/api/register' && method === 'POST') {
        const data = await readBody(req);
        const pending = store.createPendingRegistration({
          name: data.name, email: data.email, password: data.password,
          company: data.company, role: data.role
        });
        let emailResult;
        try {
          emailResult = await sendOtpEmail(pending.email, pending.code);
        } catch (err) {
          store.deletePendingRegistration(pending.email);
          throw err;
        }
        return json({
          pending: true, email: pending.email, expiresIn: pending.expiresIn,
          devCode: emailResult && emailResult.dev ? pending.code : undefined
        }, 202);
      }

      if (path === '/api/verify-otp' && method === 'POST') {
        const data = await readBody(req);
        const user = store.verifyRegistration({ email: data.email, code: data.code });
        const session = store.createSession(user.id, SESSION_DAYS);
        store.logAudit(user.email, 'LOGIN', 'Session', '', 'Signed in after email verification');
        broadcast({ rev: store.rev(), by: user.email, origin: clientId(req), colls: ['users'] });
        return json({ user, state: store.stateFor(user), rev: store.rev() }, 200, { 'set-cookie': sessionCookie(session.token) });
      }

      if (path === '/api/resend-otp' && method === 'POST') {
        const data = await readBody(req);
        const pending = store.resendRegistrationOtp(data.email);
        let emailResult;
        try {
          emailResult = await sendOtpEmail(pending.email, pending.code);
        } catch (err) {
          throw err;
        }
        return json({
          pending: true, email: pending.email, expiresIn: pending.expiresIn,
          devCode: emailResult && emailResult.dev ? pending.code : undefined
        }, 202);
      }

      if (path === '/api/logout' && method === 'POST') {
        const token = parseCookies(req.headers.get('cookie'))[COOKIE];
        store.destroySession(token);
        return json({ ok: true }, 200, { 'set-cookie': clearCookie() });
      }

      if (path === '/api/me' && method === 'GET') {
        const user = currentUser(req);
        if (!user) return fail(401, 'Not signed in.');
        return json({ user, state: store.stateFor(user), rev: store.rev() });
      }

      if (path === '/api/state' && method === 'GET') {
        const user = currentUser(req);
        if (!user) return fail(401, 'Not signed in.');
        return json({ user, state: store.stateFor(user), rev: store.rev() });
      }

      if (path === '/api/sync' && method === 'POST') {
        const user = currentUser(req);
        if (!user) return fail(401, 'Not signed in.');
        if (!isStaff(user)) return fail(403, 'This account has read-only access.');
        const data = await readBody(req);
        const result = store.applySync(user, data);
        if (result.colls.length) broadcast({ rev: result.rev, by: user.email, origin: clientId(req), colls: result.colls });
        return json({ rev: result.rev, colls: result.colls });
      }

      if (path === '/api/password' && method === 'POST') {
        const user = currentUser(req);
        if (!user) return fail(401, 'Not signed in.');
        const data = await readBody(req);
        store.changePassword(user.id, data.current, data.next);
        return json({ ok: true });
      }

      if (path === '/api/party-profile' && method === 'POST') {
        const user = currentUser(req);
        if (!user) return fail(401, 'Not signed in.');
        if (!isParty(user)) return fail(403, 'Only customer and supplier accounts can use this.');
        const data = await readBody(req);
        const party = store.updatePartyProfile(user, data);
        broadcast({ rev: store.rev(), by: user.email, origin: clientId(req), colls: [user.role === 'Customer' ? 'customers' : 'suppliers'] });
        return json({ party, state: store.stateFor(user), rev: store.rev() });
      }

      if (path === '/api/users' && method === 'GET') {
        const user = currentUser(req);
        if (!isAdmin(user)) return fail(403, 'Administrator only.');
        return json({ users: store.readState().users });
      }

      if (path === '/api/users' && method === 'POST') {
        const user = currentUser(req);
        if (!isAdmin(user)) return fail(403, 'Administrator only.');
        const data = await readBody(req);
        const created = store.createUser(data);
        broadcast({ rev: store.rev(), by: user.email, origin: clientId(req), colls: ['users'] });
        return json({ user: created });
      }

      const userMatch = path.match(/^\/api\/users\/([^/]+)$/);
      if (userMatch) {
        const actor = currentUser(req);
        if (!isAdmin(actor)) return fail(403, 'Administrator only.');
        const id = decodeURIComponent(userMatch[1]);
        if (method === 'PATCH') {
          const data = await readBody(req);
          const updated = store.updateUser(id, data);
          broadcast({ rev: store.rev(), by: actor.email, origin: clientId(req), colls: ['users'] });
          return json({ user: updated });
        }
        if (method === 'DELETE') {
          store.deleteUser(id);
          broadcast({ rev: store.rev(), by: actor.email, origin: clientId(req), colls: ['users'] });
          return json({ ok: true });
        }
      }

      if (path === '/api/party-account' && method === 'POST') {
        const actor = currentUser(req);
        if (!isAdmin(actor)) return fail(403, 'Administrator only.');
        const data = await readBody(req);
        const created = store.setPartyAccount(data);
        broadcast({ rev: store.rev(), by: actor.email, origin: clientId(req), colls: ['users'] });
        return json({ user: created });
      }

      if (path === '/api/party-account' && method === 'DELETE') {
        const actor = currentUser(req);
        if (!isAdmin(actor)) return fail(403, 'Administrator only.');
        const data = await readBody(req);
        const removed = store.revokePartyAccount(data.partyId);
        if (removed) broadcast({ rev: store.rev(), by: actor.email, origin: clientId(req), colls: ['users'] });
        return json({ removed });
      }

      if (path === '/api/backup' && method === 'GET') {
        const user = currentUser(req);
        if (!isAdmin(user)) return fail(403, 'Administrator only.');
        return json({ exportedAt: new Date().toISOString(), rev: store.rev(), data: store.readState() });
      }

      if (path === '/api/restore' && method === 'POST') {
        const user = currentUser(req);
        if (!isAdmin(user)) return fail(403, 'Administrator only.');
        const data = await readBody(req);
        const payload = data && data.data ? data.data : data;
        const rev = store.importState(payload);
        broadcast({ rev, by: user.email, origin: clientId(req), colls: ['all'] });
        return json({ rev, state: store.stateFor(user) });
      }

      if (path === '/api/reset' && method === 'POST') {
        const user = currentUser(req);
        if (!isAdmin(user)) return fail(403, 'Administrator only.');
        const rev = store.resetBusinessData();
        broadcast({ rev, by: user.email, origin: clientId(req), colls: ['all'] });
        return json({ rev, state: store.stateFor(user) });
      }

      return fail(404, 'Unknown endpoint.');
    } catch (err) {
      const status = err && err.status ? err.status : 400;
      if (status >= 500) console.error('[api]', err);
      return fail(status, (err && err.message) || 'Request failed.');
    }
  },
  websocket: {
    idleTimeout: 120,
    open(ws) {
      sockets.add(ws);
      try { ws.send(JSON.stringify({ type: 'hello', rev: store.rev(), clients: sockets.size })); } catch { /* ignore */ }
    },
    close(ws) { sockets.delete(ws); },
    message(ws, message) {
      if (String(message) === 'ping') { try { ws.send('pong'); } catch { /* ignore */ } }
    }
  },
  error(err) {
    console.error('[server]', err);
    return json({ error: 'Server error.' }, 500);
  }
});

/* keep the browser socket from idling out behind proxies */
setInterval(() => {
  for (const ws of sockets) {
    try { ws.ping(); } catch { sockets.delete(ws); }
  }
}, 45000);

console.log(`Trade Flow ERP running at http://${HOST}:${server.port}`);
console.log(`Database: ${DB_PATH}`);
