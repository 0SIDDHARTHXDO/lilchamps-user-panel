import express from 'express';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createLocalStore, hash, token, equal, passwordHash, passwordMatches, fail } from './api-store.mjs';
import { localPhotoCatalog } from './api-school-photos.mjs';
import { parse, txt, idSchema, roleGate, audit, describeDraft, projectSite, getReleasedItems, registerEditorial } from './api-content.mjs';
import { registerOffice } from './api-inbox.mjs';
import { registerPrivacy } from './api-privacy.mjs';
import { validatePasswordStore, validPasswordHash, consumePasswordLoginAttempt, requestNetworkAddress } from './server-auth.mjs';
export { getReleasedItems };
export { createInitialState, createLocalStore } from './api-store.mjs';
const MIN = 60000,
  ABS = 8 * 60 * MIN,
  IDLE = 30 * MIN,
  roles = ['super', 'content', 'media', 'admission'];
const publicStaff = ({
  uid,
  name,
  role
}) => ({
  uid,
  name,
  role
});
const staffDto = u => ({
  ...publicStaff(u),
  email: u.email,
  active: u.active,
  roleVersion: u.roleVersion,
  lastAccessAt: u.lastAccessAt || null
});
const denied = () => fail(401, 'UNAUTHORIZED', 'Sign in with an authorized staff account.');
const unavailable = () => fail(503, 'NOT_READY', 'This service is not configured or is temporarily unavailable.');
const cookieValue = q => (q.get('cookie') || '').split(';').map(v => v.trim()).find(v => v.startsWith('__session='))?.slice(10);
const rateError = () => fail(429, 'TRY_LATER', 'Too many attempts. Please try again later.');
export function isLoopbackRequest(q) {
  const a = q.socket?.remoteAddress || '',
    host = q.get('host') || '';
  return /^(?:::ffff:)?127\.\d{1,3}\.\d{1,3}\.\d{1,3}$|^::1$/i.test(a) && /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(host);
}
export function createApi(options = {}) {
  const production = options.production === true || options.cloud === true || process.env.NODE_ENV === 'production' && options.production !== false;
  const passwordMode = options.authMode === 'password';
  if (options.authMode !== undefined && !['password', 'provider'].includes(options.authMode)) throw Error('Unsupported authentication mode');
  if (passwordMode && options.production !== true) throw Error('Hosted password authentication requires explicit production:true');
  if (passwordMode) {
    validatePasswordStore(options.store);
    let canonical;
    try { canonical = new URL(options.origin); } catch { throw Error('Hosted password authentication requires a canonical origin'); }
    if (canonical.origin !== options.origin || canonical.protocol !== 'https:' && !(options.mode === 'emulator' && canonical.protocol === 'http:')) throw Error('Hosted password authentication requires a canonical HTTPS origin');
  }
  const opt = {
      ...options,
      mediaAllowed: options.mediaAllowed || options.media?.mediaAllowed,
      production,
      requireAppCheck: production && (!passwordMode || options.requireAppCheck === true),
      networkAddress: options.networkAddress || (q => requestNetworkAddress(q, {vercel: options.vercel === true}))
    },
    clock = opt.clock || Date.now;
  const store = opt.store || (!production ? createLocalStore({
    directory: opt.localDir || opt.directory || fileURLToPath(new URL('../.local/', import.meta.url)),
    previewSite: opt.previewSite,
    clock
  }) : null);
  const router = express.Router();
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: production,
    path: '/'
  };
  function boundary(q, r) {
    r.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer'
    });
    q.apiRequestId ??= randomUUID();
    if (!production && !isLoopbackRequest(q)) fail(403, 'LOOPBACK_ONLY', 'This preview is only available on this computer.');
    const origin = q.get('origin'),
      host = q.get('host');
    const same = production ? opt.origin || `https://${host}` : `${q.socket.encrypted ? 'https' : 'http'}://${host}`;
    if (passwordMode && (!opt.origin || host?.toLowerCase() !== new URL(opt.origin).host)) fail(403, 'ORIGIN_DENIED', 'Use the same website to make this request.');
    const needsOrigin = passwordMode && !['GET', 'HEAD', 'OPTIONS'].includes(q.method);
    if (q.get('sec-fetch-site') === 'cross-site' || (origin !== undefined || needsOrigin) && origin !== same || q.get('sec-fetch-site') === 'same-site' && !origin) fail(403, 'ORIGIN_DENIED', 'Use the same website to make this request.');
    if (!store) unavailable();
  }
  const ready = s => {
    if (!s || s.schemaVersion !== 1 || !s.settings || production && s.settings.preview !== false) unavailable();
    return s;
  };
  const load = async () => ready(await store.read());
  // Only this symbol denotes a complete snapshot. q.apiState also serves the
  // supplied-photo middleware, which only needs preview and withdrawal settings.
  const fullState = Symbol('request private snapshot');
  const txn = async fn => store.transaction(async state => ({
    state: ready(state),
    result: await fn(state, clock())
  }));
  function member(s, q, now) {
    const a = s.sessions[q.sessionKey];
    const u = a && s.staff[a.uid];
    if (!a || !(now < a.expiresAt && now - a.lastSeenAt < IDLE) || !u?.active || a.uid !== u.uid || u.roleVersion !== a.roleVersion || !roles.includes(u.role) || production && !passwordMode && q.verifiedUid !== u.uid || q.staff && (q.staff.uid !== u.uid || q.staff.role !== u.role)) denied();
    q.staff = publicStaff(u);
    q.sessionRecord = a;
    return a;
  }
  const fresh = (q, now) => {
    if (!q.sessionRecord || now - q.sessionRecord.authAt > 5 * MIN) fail(403, 'REAUTH_REQUIRED', 'Sign in again to complete this action.');
  };
  const checkCsrf = (q, a) => {
    if (!a || !equal(a.csrf, q.get('x-csrf-token'))) fail(403, 'CSRF', 'Refresh your session and try again.');
  };
  const read = async (q, fn, projection, ...args) => {
    // A scoped read includes this principal in the *same* snapshot as its data.
    // Stores without the optional projection retain the original single read.
    const s = q[fullState] ?? (projection && store[projection]
      ? ready(await store[projection](q.sessionKey, q.verifiedUid, ...args))
      : (q[fullState] = await load()));
    const session = member(s, q, clock());
    if (!['GET', 'HEAD', 'OPTIONS'].includes(q.method)) checkCsrf(q, session);
    return fn(s);
  };
  const mutate = (q, fn) => txn((s, n) => {
    const a = member(s, q, n);
    checkCsrf(q, a);
    if (n - a.lastSeenAt >= 5 * MIN) a.lastSeenAt = n;
    return fn(s, n);
  });
  const getPublicSite = async () => {
    if (!store) unavailable();
    return projectSite(store.readPublic ? await store.readPublic() : await store.read(), clock(), opt);
  };
  async function requireStaff(q, r, next) {
    try {
      boundary(q, r);
      const raw = cookieValue(q);
      if (!raw || raw.length > 8192) {
        if (!production && q.method === 'GET' && q.originalUrl.split('?')[0].endsWith('/admin/session')) await store.initialize?.();
        denied();
      }
      q.sessionKey = hash(raw);
      if (production && !passwordMode) {
        if (!opt.verifySessionCookie) unavailable();
        try {
          const claims = await opt.verifySessionCookie(raw, true);
          if (!claims?.uid || claims.email_verified !== true) denied();
          q.verifiedUid = claims.uid;
        } catch {
          denied();
        }
      }
      const s = store.readStaffSession ? ready(await store.readStaffSession(q.sessionKey, q.verifiedUid)) : (q[fullState] = await load());
      member(s, q, clock());
      if (passwordMode) q.verifiedUid = q.staff.uid;
      q.apiState = { settings: s.settings };
      next();
    } catch (e) {
      sendError(e, q, r, next);
    }
  }
  function requireCsrf(q, r, next) {
    try {
      boundary(q, r);
      checkCsrf(q, q.sessionRecord);
      next();
    } catch (e) {
      sendError(e, q, r, next);
    }
  }
  function sendError(e, q, r, next) {
    if (r.headersSent) return next(e);
    const known = e.exposed === true,
      parseError = e.type === 'entity.parse.failed',
      tooLarge = e.type === 'entity.too.large';
    const status = known ? e.status : tooLarge ? 413 : parseError ? 400 : 503;
    if (status === 429) r.set('Retry-After', '600');
    r.set('Cache-Control', 'private, no-store').status(status).json({
      code: known ? e.code : tooLarge ? 'TOO_LARGE' : parseError ? 'BAD_JSON' : 'UNAVAILABLE',
      message: known ? e.message : parseError ? 'Invalid JSON.' : tooLarge ? 'Request is too large.' : 'Service temporarily unavailable.',
      requestId: q.apiRequestId || randomUUID(),
      ...(known && e.fieldErrors ? {
        fieldErrors: e.fieldErrors
      } : {}),
      ...(known && e.currentRev ? {
        currentRev: e.currentRev
      } : {})
    });
  }
  Object.assign(router, {
    getPublicSite,
    store,
    requireStaff,
    requireCsrf,
    getReleasedItems
  });
  router.use((q, r, next) => {
    boundary(q, r);
    next();
  });
  router.get('/public/site', async (q, r) => r.json(await getPublicSite()));
  // Functions may have already parsed JSON: enforce byte limits on its raw buffer too.
  function jsonBody(limit) {
    return [(q, r, next) => {
      if (!['POST', 'PATCH'].includes(q.method)) return next();
      if ((q.rawBody?.length || 0) > limit || Number(q.get('content-length')) > limit || q.body !== undefined && Buffer.byteLength(JSON.stringify(q.body)) > limit) fail(413, 'TOO_LARGE', 'Request is too large.');
      if ((q.rawBody?.length || q.get('content-length') > 0 || q.body !== undefined) && !q.is('application/json')) fail(415, 'JSON_REQUIRED', 'Send a JSON request.');
      next();
    }, express.json({
      limit
    })];
  }
  router.use('/forms', ...jsonBody(12 * 1024));
  router.use('/admin', ...jsonBody(96 * 1024));
  const ctx = {
    opt,
    clock,
    read,
    mutate,
    fresh,
    txn,
    store
  };
  registerOffice(router, ctx, 'public');
  const attempts = new Map();
  function throttleLogin(key) {
    const now = clock();
    for (const [k, v] of attempts) if (v.until <= now) attempts.delete(k);
    if (!attempts.has(key) && attempts.size >= 1024) rateError();
    const entry = attempts.get(key) || { n: 0, until: now + 10 * MIN };
    if (++entry.n > 30) rateError();
    attempts.set(key, entry);
  }
  router.post('/admin/session', async (q, r) => {
    // Firebase Auth protects the hosted password step. The Hosting proxy may
    // share an address across visitors, so bound valid exchanges per verified UID.
    if (!production) throttleLogin(q.socket.remoteAddress || 'loopback');
    const now = clock();
    let raw, uid, authAt, verifiedEmail, claims, checkedPasswordHash;
    const loginStaff = async lookup => store.readLoginStaff ? ready(await store.readLoginStaff(lookup)).staff : (await load()).staff;
    if (production && !passwordMode) {
      if (![opt.verifyIdToken, opt.createSessionCookie, opt.verifySessionCookie].every(f => typeof f === 'function')) unavailable();
      const {
        idToken
      } = parse(z.object({
        idToken: z.string().min(1).max(16384)
      }).strict(), q.body);
      try {
        claims = await opt.verifyIdToken(idToken, true);
      } catch {
        denied();
      }
      authAt = Number(claims?.auth_time) * 1000;
      uid = claims?.uid;
      verifiedEmail = claims?.email?.toLowerCase();
      if (!uid || claims.email_verified !== true || !verifiedEmail || !Number.isFinite(authAt) || authAt > now + 30000 || now - authAt > 5 * MIN) denied();
      const staff = await loginStaff({ uid });
      const u = Object.hasOwn(staff, uid) && staff[uid];
      if (!u?.active || u.email?.toLowerCase() !== verifiedEmail || u.role === 'super' && !claims.firebase?.sign_in_second_factor) denied();
      throttleLogin(uid);
      try {
        raw = await opt.createSessionCookie(idToken, {
          expiresIn: ABS
        });
      } catch {
        unavailable();
      }
      if (typeof raw !== 'string' || !raw) unavailable();
    } else {
      const b = parse(z.object({
        email: z.string().max(254),
        password: z.string().min(1).max(512)
      }).strict(), q.body);
      const email = b.email.trim().toLowerCase();
      if (passwordMode && !await consumePasswordLoginAttempt(store, {email, ip: opt.networkAddress(q), now})) rateError();
      const u = Object.values(await loginStaff({ email })).find(u => u.email?.toLowerCase() === email);
      checkedPasswordHash = passwordMode && !validPasswordHash(u?.passwordHash) ? undefined : u?.passwordHash;
      const ok = await passwordMatches(b.password, checkedPasswordHash);
      if (!ok || !u?.active) denied();
      uid = u.uid;
      verifiedEmail = email;
      raw = token();
      authAt = now;
    }
    const csrf = token(),
      previous = cookieValue(q);
    const key = hash(raw), previousKey = previous ? hash(previous) : null;
    // Both adapters commit this small login delta atomically with a fresh
    // account check. The legacy adapter retains its full-state transaction.
    const issue = (u, n) => {
      if (!u?.active || u.uid !== uid || !roles.includes(u.role) || ((!production || passwordMode) && (u.passwordHash !== checkedPasswordHash || passwordMode && u.email?.toLowerCase() !== verifiedEmail)) || production && !passwordMode && (authAt < (u.authValidAfter || 0) || u.email?.toLowerCase() !== verifiedEmail || u.role === 'super' && !claims.firebase?.sign_in_second_factor)) denied();
      const session = { uid, roleVersion: u.roleVersion, csrf, authAt, lastSeenAt: n, expiresAt: n + ABS };
      const log = { audit: [] };
      audit(log, u, 'session.login', uid, n);
      return { session, event: log.audit[0], lastAccessAt: new Date(n).toISOString(), result: { staff: publicStaff(u), csrf } };
    };
    const result = store.commitLogin ? await store.commitLogin({ uid, key, previousKey, idle: IDLE }, state => {
      ready(state);
      return issue(state.staff[uid], clock());
    }) : await txn((s, n) => {
      const u = Object.hasOwn(s.staff, uid) && s.staff[uid];
      const change = issue(u, n);
      for (const [k, v] of Object.entries(s.sessions)) if (v.expiresAt <= n || n - v.lastSeenAt >= IDLE) delete s.sessions[k];
      if (previousKey) delete s.sessions[previousKey];
      s.sessions[key] = change.session;
      u.lastAccessAt = change.lastAccessAt;
      s.audit.unshift(change.event);
      return change.result;
    });
    r.cookie('__session', raw, {
      ...cookieOptions,
      maxAge: ABS
    }).json(result);
  });
  router.use('/admin', requireStaff, (q, r, next) => ['GET', 'HEAD', 'OPTIONS'].includes(q.method) ? next() : requireCsrf(q, r, next));
  router.get('/admin/session', (q, r) => r.json({
    staff: q.staff,
    csrf: q.sessionRecord.csrf
  }));
  router.post('/admin/logout', async (q, r) => {
    await mutate(q, (s, n) => {
      delete s.sessions[q.sessionKey];
      audit(s, q.staff, 'session.logout', q.staff.uid, n);
      return true;
    });
    r.clearCookie('__session', cookieOptions).sendStatus(204);
  });
  registerEditorial(router, ctx);
  registerOffice(router, ctx, 'private');
  registerPrivacy(router, ctx);
  router.get('/admin/dashboard', async (q, r) => r.json(await read(q, s => {
    const now = clock(),
      role = q.staff.role,
      counts = {},
      view = {
        asOf: new Date(now).toISOString(),
        counts
      };
    if (['super', 'content', 'media'].includes(role)) {
      const drafts = Object.values(s.drafts).filter(d => role !== 'media' || d.kind === 'album').map(d => describeDraft(s, d, now));
      const live = getReleasedItems(s, now).filter(i => role !== 'media' || i.kind === 'album');
      Object.assign(counts, {
        drafts: drafts.filter(d => d.state === 'draft').length,
        published: live.length,
        scheduled: drafts.filter(d => d.state === 'scheduled').length,
        albums: live.filter(d => d.kind === 'album').length,
        media: (s.listedMediaCount ?? Object.values(s.media || {}).filter(m => m.listed !== false).length) + localPhotoCatalog(s,opt).size
      });
    }
    if (['super', 'admission'].includes(role) && s.officeSummary) {
      Object.assign(counts, s.officeSummary.counts);
      view.recentEnquiries = s.officeSummary.recentEnquiries;
    } else if (['super', 'admission'].includes(role)) {
      const a = Object.values(s.inbox.admissions),
        c = Object.values(s.inbox.contact);
      Object.assign(counts, {
        admissions: a.length,
        newAdmissions: a.filter(i => i.status === 'new').length,
        contact: c.length,
        unreadContact: c.filter(i => !i.read && i.status !== 'archived').length
      });
      view.recentEnquiries = a.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, 5).map(({
        id,
        reference,
        receivedAt,
        status
      }) => ({
        id,
        reference,
        receivedAt,
        status
      }));
    }
    view.recent = s.audit.filter(a => role === 'super' || role === 'admission' && a.action === 'inbox.update' || role === 'content' && (a.action.startsWith('content.') || a.action.startsWith('media.')) || role === 'media' && (a.action.startsWith('media.') || a.action.startsWith('content.') && s.drafts[a.target]?.kind === 'album')).slice(0, 10);
    return view;
  }, 'readDashboard')));
  router.get('/admin/audit', async (q, r) => r.json(await read(q, s => {
    roleGate(q.staff, 'super');
    return {
      items: s.audit.slice(0, 250)
    };
  })));
  router.get('/admin/staff', async (q, r) => r.json(await read(q, s => {
    roleGate(q.staff, 'super');
    return {
      items: Object.values(s.staff).map(staffDto)
    };
  })));
  router.post('/admin/staff', async (q, r) => {
    roleGate(q.staff, 'super');
    if (passwordMode) fail(403, 'ENV_CREDENTIALS', 'Provision hosted staff credentials through the server administrator configuration.');
    fresh(q, clock());
    const b = parse(z.object({
      name: txt(100, 1),
      email: z.string().email().max(254),
      role: z.enum(roles),
      uid: idSchema.optional(),
      password: z.string().min(12).max(512).optional()
    }).strict(), q.body);
    const email = b.email.toLowerCase();
    let uid = b.uid || token(16),
      temporaryPassword,
      encoded;
    if (production) {
      if (b.password) fail(422, 'INVALID_INPUT', 'Manage credentials with the identity provider.');
      if (!opt.lookupUser) unavailable();
      let user;
      try {
        user = await opt.lookupUser(email);
      } catch {
        fail(422, 'NOT_PROVISIONED', 'Provision and verify this identity with the provider first.');
      }
      if (!user?.emailVerified || user.disabled || user.email.toLowerCase() !== email || b.uid && b.uid !== user.uid) fail(422, 'NOT_PROVISIONED', 'This identity is not ready.');
      uid = parse(idSchema, user.uid);
    } else {
      temporaryPassword = b.password ? undefined : token(20);
      encoded = await passwordHash(b.password || temporaryPassword);
    }
    const item = await mutate(q, (s, n) => {
      roleGate(q.staff, 'super');
      fresh(q, n);
      if (Object.hasOwn(s.staff, uid) || Object.values(s.staff).some(v => v.email.toLowerCase() === email)) fail(409, 'ALREADY_EXISTS', 'Staff member already exists.');
      const u = {
        uid,
        email,
        name: b.name,
        role: b.role,
        active: true,
        roleVersion: 1,
        ...(encoded ? {
          passwordHash: encoded
        } : {})
      };
      s.staff[uid] = u;
      audit(s, q.staff, 'staff.create', uid, n);
      return staffDto(u);
    });
    r.status(201).json({
      item,
      ...(temporaryPassword ? {
        temporaryPassword
      } : {})
    });
  });
  const updateStaff = (revoke = false) => async (q, r) => {
    const changes = parse(z.object({
      name: txt(100, 1).optional(),
      role: z.enum(roles).optional(),
      active: z.boolean().optional()
    }).strict(), q.body || {});
    const item = await mutate(q, (s, n) => {
      roleGate(q.staff, 'super');
      fresh(q, n);
      const uid = q.params.uid,
        u = Object.hasOwn(s.staff, uid) && s.staff[uid];
      if (!u) fail(404, 'NOT_FOUND', 'Staff member not found.');
      if (u.role === 'super' && u.active && (changes.role && changes.role !== 'super' || changes.active === false) && !Object.values(s.staff).some(v => v.uid !== uid && v.role === 'super' && v.active)) fail(409, 'LAST_SUPER', 'Keep at least one active super administrator.');
      Object.assign(u, changes);
      u.roleVersion++;
      if (production) u.authValidAfter = n;
      for (const [k, v] of Object.entries(s.sessions)) if (v.uid === uid) delete s.sessions[k];
      audit(s, q.staff, revoke ? 'staff.revoke' : 'staff.update', uid, n);
      return staffDto(u);
    });
    if (production && opt.revokeRefreshTokens) await opt.revokeRefreshTokens(item.uid);
    r.json({
      item
    });
  };
  router.patch('/admin/staff/:uid', updateStaff());
  router.post('/admin/staff/:uid/revoke', updateStaff(true));
  router.use((q, r) => fail(404, 'NOT_FOUND', 'Endpoint not found.'));
  router.use(sendError);
  return router;
}
