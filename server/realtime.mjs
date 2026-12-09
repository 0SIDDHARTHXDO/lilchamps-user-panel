// Server-only small-school adapter. /school is one ETag-protected envelope:
// {format:'school-json-v1',version:N,data:{<allowlisted state field>:JSON-string}}.
// JSON strings preserve empty maps/arrays and media variant keys such as w640.webp.
// This is deliberately NOT a scalable unbounded datastore: every write reads and
// replaces the full envelope, bounded to 4 MiB, 8 attempts and 15 seconds by default.
// Callbacks may run repeatedly; they must have no external side effects. A failed
// network PUT is NOT retried (its outcome may be unknown); only HTTP 412 is retried.
import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { getAppCheck } from 'firebase-admin/app-check';
import { validMediaObjectKey } from './media.mjs';
import { realtimeIdentity, validateRealtimeConfig } from './realtime-config.mjs';

export const REALTIME_FORMAT = 'school-json-v1';
export const REALTIME_LIMITS = Object.freeze({ maxBytes: 4 * 1024 * 1024, maxAttempts: 8, transactionTimeoutMs: 15000, requestTimeoutMs: 5000 });
const fields = ['schemaVersion', 'settingsRev', 'settings', 'drafts', 'releases', 'history', 'inbox', 'staff', 'sessions', 'receipts', 'limits', 'audit', 'media', 'privacyCases', 'digestKey'];
const maps = ['drafts', 'releases', 'history', 'staff', 'sessions', 'receipts', 'limits', 'media', 'privacyCases'];
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
function jsonValue(value, depth = 0) {
  if (depth > 40) throw Error('RTDB JSON nesting limit exceeded');
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return;
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length || Object.getOwnPropertySymbols(value).length) throw Error('Sparse or decorated RTDB arrays are forbidden');
    for (const element of value) jsonValue(element, depth + 1);
    return;
  }
  if (!object(value) || Object.getOwnPropertySymbols(value).length) throw Error('Only plain JSON values may enter RTDB');
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (forbidden.has(key) || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) throw Error('Unsafe RTDB JSON property');
    jsonValue(descriptor.value, depth + 1);
  }
}
export function normalizeRealtimeState(input) {
  if (!object(input)) throw Error('Invalid RTDB state');
  jsonValue(input);
  if (Object.keys(input).some(key => !fields.includes(key))) throw Error('Unknown RTDB state field');
  const state = structuredClone(input);
  if (state.schemaVersion !== 1 || !Number.isSafeInteger(state.settingsRev) || state.settingsRev < 1 || !object(state.settings) || state.settings.preview !== false) throw Error('RTDB school must be explicitly imported with preview=false');
  for (const key of maps) {
    state[key] ??= {};
    if (!object(state[key])) throw Error(`Invalid RTDB map ${key}`);
  }
  state.inbox ??= { admissions: {}, contact: {} };
  if (!object(state.inbox) || Object.keys(state.inbox).some(key => !['admissions', 'contact'].includes(key))) throw Error('Invalid RTDB inbox');
  for (const key of ['admissions', 'contact']) {
    state.inbox[key] ??= {};
    if (!object(state.inbox[key])) throw Error('Invalid RTDB inbox collection');
  }
  state.audit ??= [];
  if (!Array.isArray(state.audit)) throw Error('Invalid RTDB audit list');
  if (state.digestKey !== undefined && (typeof state.digestKey !== 'string' || !/^[\w-]{43,128}$/.test(state.digestKey))) throw Error('Invalid private digest key');
  return state;
}
export function encodeRealtimeState(state, version = 0, maxBytes = REALTIME_LIMITS.maxBytes) {
  if (!Number.isSafeInteger(version) || version < 0) throw Error('Invalid RTDB envelope version');
  const normalized = normalizeRealtimeState(state), data = {};
  for (const key of fields) if (Object.hasOwn(normalized, key)) data[key] = JSON.stringify(normalized[key]);
  const envelope = { format: REALTIME_FORMAT, version, data };
  if (Buffer.byteLength(JSON.stringify(envelope)) > maxBytes) throw Error('RTDB state exceeds small-school size limit');
  return envelope;
}
export function decodeRealtimeState(envelope, maxBytes = REALTIME_LIMITS.maxBytes) {
  if (envelope === null) return null;
  jsonValue(envelope);
  if (!object(envelope) || Object.keys(envelope).sort().join(',') !== 'data,format,version' || envelope.format !== REALTIME_FORMAT || !Number.isSafeInteger(envelope.version) || envelope.version < 0 || !object(envelope.data)) throw Error('Invalid RTDB envelope');
  if (Buffer.byteLength(JSON.stringify(envelope)) > maxBytes) throw Error('RTDB state exceeds small-school size limit');
  const state = {};
  for (const [key, value] of Object.entries(envelope.data)) {
    if (!fields.includes(key) || typeof value !== 'string') throw Error('Unknown or unencoded RTDB field');
    try { state[key] = JSON.parse(value); } catch { throw Error('Invalid encoded RTDB field'); }
  }
  return normalizeRealtimeState(state);
}
function bounded(value, minimum, maximum, label) {
  if (!Number.isInteger(value) || value < minimum || value > maximum) throw Error(`Invalid RTDB ${label}`);
  return value;
}
function busy(message = 'RTDB transaction contention limit exceeded') {
  return Object.assign(Error(message), { status: 503, code: 'STORE_BUSY' });
}
async function timed(work, remaining, message) {
  if (remaining <= 0) throw busy(message);
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(work), new Promise((_, reject) => { timer = setTimeout(() => reject(busy(message)), remaining); })]);
  } finally { clearTimeout(timer); }
}
export function createRealtimeStore({ databaseURL, projectId, getAccessToken, fetch: request = globalThis.fetch, ...options }) {
  // Infrastructure validates cloud credentials. Direct store injection is useful
  // for isolated CAS tests; it still only accepts the project default or loopback.
  const url = new URL(databaseURL);
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && projectId?.startsWith('demo-');
  if (!local && (url.protocol !== 'https:' || ![`${projectId}-default-rtdb.firebaseio.com`, `${projectId}.firebaseio.com`].includes(url.hostname)) || url.username || url.password || url.pathname !== '/' || url.search || url.hash || !local && url.port) throw Error('Invalid RTDB store endpoint');
  if (typeof getAccessToken !== 'function' || typeof request !== 'function') throw Error('RTDB requires an explicit server access token provider');
  const maxBytes = bounded(options.maxBytes ?? REALTIME_LIMITS.maxBytes, 1024, REALTIME_LIMITS.maxBytes, 'size bound');
  const maxAttempts = bounded(options.maxAttempts ?? REALTIME_LIMITS.maxAttempts, 1, 12, 'retry bound');
  const transactionTimeoutMs = bounded(options.transactionTimeoutMs ?? REALTIME_LIMITS.transactionTimeoutMs, 100, 30000, 'time bound');
  const requestTimeoutMs = bounded(options.requestTimeoutMs ?? REALTIME_LIMITS.requestTimeoutMs, 50, 10000, 'request time bound');
  const endpoint = new URL('/school.json', url.origin);
  if (local) endpoint.searchParams.set('ns', `${projectId}-default-rtdb`);
  async function call(method, { etag, body, until = Date.now() + transactionTimeoutMs } = {}) {
    const remaining = Math.min(requestTimeoutMs, until - Date.now());
    return timed(async () => {
      const controller = new AbortController(), abort = setTimeout(() => controller.abort(), Math.max(1, remaining));
      try {
        const auth = await getAccessToken();
        if (controller.signal.aborted || Date.now() >= until) throw busy('RTDB request time limit exceeded');
        const accessToken = typeof auth === 'string' ? auth : auth?.access_token;
        if (!accessToken) throw Error('Missing RTDB server access token');
        const headers = { Authorization: `Bearer ${accessToken}` };
        if (method === 'GET') headers['X-Firebase-ETag'] = 'true';
        if (etag) headers['If-Match'] = etag;
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        const response = await request(endpoint.href, { method, headers, body, signal: controller.signal, redirect: 'error' });
        // 412 is the ONLY retryable outcome. Never expose response text or tokens.
        if (response.status === 412 && method === 'PUT') return { conflict: true };
        if (!response.ok) throw Object.assign(Error(`RTDB request failed (${response.status})`), { status: 503, code: 'STORE_UNAVAILABLE' });
        if (method !== 'GET') return { conflict: false };
        if (Number(response.headers.get('content-length') || 0) > maxBytes) throw Error('RTDB response exceeds size limit');
        let text = '';
        if (response.body?.getReader) {
          const reader = response.body.getReader(), chunks = [];
          let size = 0;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              size += value.byteLength;
              if (size > maxBytes) throw Error('RTDB response exceeds size limit');
              chunks.push(Buffer.from(value));
            }
            text = Buffer.concat(chunks).toString('utf8');
          } finally { await reader.cancel().catch(() => {}); }
        } else {
          text = await response.text();
          if (Buffer.byteLength(text) > maxBytes) throw Error('RTDB response exceeds size limit');
        }
        const envelope = JSON.parse(text), state = decodeRealtimeState(envelope, maxBytes), tag = response.headers.get('etag');
        // Firebase returns base64 hash tokens (or null_etag) without HTTP
        // quotation in some emulator/REST versions. Preserve the exact token.
        if (!tag || tag.length > 256 || !/^(?:"[A-Za-z0-9_+/=-]+"|[A-Za-z0-9_+/=-]+)$/.test(tag)) throw Error('RTDB did not provide a safe ETag');
        return { envelope, state, etag: tag };
      } finally { clearTimeout(abort); }
    }, remaining, 'RTDB request time limit exceeded');
  }
  async function read() { return (await call('GET')).state; }
  async function transaction(fn) {
    if (typeof fn !== 'function') throw Error('RTDB transaction requires a callback');
    const until = Date.now() + transactionTimeoutMs;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const current = await call('GET', { until });
      const before = current.envelope && encodeRealtimeState(current.state, current.envelope.version, maxBytes);
      const out = await timed(() => fn(current.state), until - Date.now(), 'RTDB callback time limit exceeded');
      // null, undefined or {state:null,result} aborts without deleting /school.
      if (out == null) return undefined;
      if (!object(out) || !Object.hasOwn(out, 'state')) throw Error('Transaction did not supply state');
      if (out.state === null) return out.result;
      const same = encodeRealtimeState(out.state, current.envelope?.version ?? 0, maxBytes);
      if (before && JSON.stringify(before.data) === JSON.stringify(same.data)) return out.result;
      const next = encodeRealtimeState(out.state, (current.envelope?.version ?? 0) + 1, maxBytes);
      const committed = await call('PUT', { etag: current.etag, body: JSON.stringify(next), until });
      if (!committed.conflict) return out.result;
      if (attempt + 1 < maxAttempts) await timed(() => delay(Math.min(10 * 2 ** attempt, 200) + Math.floor(Math.random() * 20)), until - Date.now(), 'RTDB contention time limit exceeded');
    }
    throw busy();
  }
  return {
    mode: 'realtime', read, transaction,
    async getMedia(id) { return (await read())?.media?.[id] ?? null; },
    async readPublic() {
      const state = await read();
      if (!state) return null;
      // Only public delivery metadata, never quarantine sources, leases, cleanup
      // ledgers, password hashes, sessions, intake records, audit or digest keys.
      const media = {};
      const publicMediaFields = ['id', 'stage', 'alt', 'width', 'height', 'variants', 'aliases', 'rev', 'hold', 'legalHold', 'owner', 'submittedBy', 'reviewer', 'reviewerRole', 'scope', 'scan', 'reviewedAt', 'rightsEnd', 'rights', 'consentCaseId'];
      for (const [id, record] of Object.entries(state.media)) {
        media[id] = Object.fromEntries(publicMediaFields.filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]]));
        if (record.consent) media[id].consent = Object.fromEntries(['rights', 'assetId', 'caseId', 'verifiedBy', 'verifiedRole', 'scope', 'endsAt'].filter(key => Object.hasOwn(record.consent, key)).map(key => [key, record.consent[key]]));
      }
      return { settings: state.settings, releases: state.releases, media };
    },
    async initialize() {
      return transaction(state => {
        if (!state) throw Object.assign(Error('Import database.seed.json before initializing RTDB'), { status: 503, code: 'NOT_READY' });
        if (state.digestKey) return { state: null, result: undefined };
        state.digestKey = randomBytes(32).toString('base64url');
        return { state, result: undefined };
      });
    }
  };
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
// Independent copy of the generation-pinned private bucket adapter; deliberately
// not imported from firebase.mjs, whose dependency tree includes Firestore/Auth.
export function createRealtimeStorage(bucket, mode) {
  const file = (key, generation) => {
    if (!validMediaObjectKey(key) || generation && !/^\d+$/.test(String(generation))) throw Error('Invalid private object reference');
    return bucket.file(key, generation ? { generation } : {});
  };
  return {
    mode,
    async put(key, bytes, mime) {
      const target = file(key);
      try { await target.save(bytes, { resumable: false, validation: 'crc32c', preconditionOpts: { ifGenerationMatch: 0 }, metadata: { contentType: mime, cacheControl: 'private, no-store', metadata: { sha256: sha256(bytes) } } }); }
      catch (error) { if (Number(error.code) !== 412) throw error; }
      const [meta] = await target.getMetadata();
      if (meta.metadata?.firebaseStorageDownloadTokens) { await target.delete({ ifGenerationMatch: meta.generation }); throw Error('Token-bearing media objects are forbidden'); }
      if (meta.metadata?.sha256 !== sha256(bytes) || Number(meta.size) !== bytes.length || !meta.generation) throw Error('Unsafe or conflicting private object metadata');
      return String(meta.generation);
    },
    async get(key, generation) { const [bytes] = await file(key, generation).download({ validation: 'crc32c' }); return bytes; },
    async remove(key, generation) { try { await file(key, generation).delete(generation ? { ifGenerationMatch: generation } : {}); } catch (error) { if (Number(error.code) !== 404) throw error; } }
  };
}
export async function provisionRealtimeCredentials(store, { email, passwordHash, uid = 'school-admin', name = 'School administrator' }) {
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || typeof passwordHash !== 'string' || !/^[\w-]{16,128}:[a-fA-F0-9]{128}$/.test(passwordHash) || !/^[\w-]{1,128}$/.test(uid) || forbidden.has(uid) || typeof name !== 'string' || name.length > 100) throw Error('Valid staff email and server-only scrypt password hash are required');
  const normalizedEmail = email.toLowerCase();
  return store.transaction(state => {
    if (!state) throw Error('Import the school seed before provisioning staff');
    if (Object.keys(state.staff).length) throw Error('First-staff provisioning refuses an existing staff membership');
    state.digestKey ||= randomBytes(32).toString('base64url');
    state.staff[uid] = { uid, name, email: normalizedEmail, passwordHash, role: 'super', active: true, roleVersion: 1 };
    return { state, result: { uid, email: normalizedEmail } };
  });
}
// Env contract: SCHOOL_MODE=production|staging|emulator,
// SCHOOL_BACKEND=realtime, FIREBASE_PROJECT_ID, FIREBASE_DATABASE_URL,
// FIREBASE_STORAGE_BUCKET, FIREBASE_SERVICE_ACCOUNT_JSON (live only).
// Emulator: demo-* ID, HTTP loopback databaseURL, DATABASE/STORAGE emulator hosts.
export async function createRealtimeInfrastructure(options = {}) {
  const env = options.env ?? process.env;
  const identity = options.projectId && options.databaseURL && options.bucketName ? options : { ...realtimeIdentity(env), ...options };
  const config = validateRealtimeConfig({ ...identity, mode: options.mode ?? env.SCHOOL_MODE }, env);
  // Storage SDK reads process.env. Reject mismatched overrides rather than
  // mutating global routing configuration in a shared Vercel process.
  for (const key of ['FIREBASE_DATABASE_EMULATOR_HOST', 'FIREBASE_STORAGE_EMULATOR_HOST', 'STORAGE_EMULATOR_HOST']) if ((env[key] || '') !== (process.env[key] || '')) throw Error('Emulator environment must be configured on the process before connecting');
  const credential = config.mode === 'emulator' ? { getAccessToken: async () => ({ access_token: 'owner', expires_in: 3600 }) } : cert({ projectId: config.serviceAccount.project_id, clientEmail: config.serviceAccount.client_email, privateKey: config.serviceAccount.private_key });
  const name = `school-realtime-${config.mode}-${config.projectId}`;
  const existing = getApps().find(app => app.name === name);
  if (existing && (existing.options.databaseURL !== config.databaseURL || existing.options.storageBucket !== config.bucketName || config.mode !== 'emulator' && existing.options.credential?.clientEmail !== config.serviceAccount.client_email)) throw Error('RTDB app identity mismatch');
  const app = existing || initializeApp({ projectId: config.projectId, databaseURL: config.databaseURL, storageBucket: config.bucketName, credential }, name);
  let bucket;
  if (config.mode === 'emulator') {
    const { Storage } = await import('@google-cloud/storage');
    bucket = new Storage({ projectId: config.projectId, apiEndpoint: `http://${env.FIREBASE_STORAGE_EMULATOR_HOST}`, useAuthWithCustomEndpoint: false }).bucket(config.bucketName);
  } else bucket = getStorage(app).bucket(config.bucketName);
  const store = createRealtimeStore({ ...config, ...options, databaseURL: config.databaseURL, projectId: config.projectId, getAccessToken: () => app.options.credential.getAccessToken() });
  return { store, storage: createRealtimeStorage(bucket, config.mode), app, appCheck: getAppCheck(app) };
}
