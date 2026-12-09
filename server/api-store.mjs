import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, readFile, readdir, open, rename, unlink, chmod } from 'node:fs/promises';
import path from 'node:path';
const scrypt = promisify(scryptCb);
export const hash = value => createHash('sha256').update(value).digest('hex');
export const digest = (key, value) => createHmac('sha256', key).update(value).digest('hex');
export const token = (size = 32) => randomBytes(size).toString('base64url');
export const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && timingSafeEqual(Buffer.from(hash(a), 'hex'), Buffer.from(hash(b), 'hex'));
export async function passwordHash(password) {
  const salt = token(16);
  return `${salt}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}
export async function passwordMatches(password, encoded) {
  const [salt, expected] = (encoded || 'invalid:0').split(':');
  return equal((await scrypt(password, salt, 64)).toString('hex'), expected);
}
export function fail(status, code, message, extras = {}) {
  throw Object.assign(new Error(message), {
    status,
    code,
    exposed: true,
    ...extras
  });
}
export function createInitialState(site, now = Date.now()) {
  if (!site?.settings || !Array.isArray(site.items)) throw new Error('Missing site configuration');
  const at = new Date(now).toISOString(),
    s = {
      schemaVersion: 1,
      settings: structuredClone(site.settings),
      settingsRev: 1,
      drafts: {},
      releases: {},
      history: {},
      inbox: {
        admissions: {},
        contact: {}
      },
      staff: {},
      sessions: {},
      receipts: {},
      limits: {},
      audit: [],
      media: {},
      privacyCases: {},
      digestKey: token()
    };
  for (const item of site.items) initializePublishedItem(s, item, at);
  return s;
}
export function initializePublishedItem(s, item, at, action = 'initialize') {
  const i = structuredClone(item);
  if (!/^[-\w]{1,128}$/.test(i.id) || [s.drafts, s.releases, s.history].some(map => i.id in map)) throw new Error('Invalid or occupied seed item ID');
  s.drafts[i.id] = { ...i, rev: 1, state: 'published', liveRev: 1, updatedAt: at };
  s.releases[i.id] = { live: { item: i, version: 1, publishAt: i.publishAt || '1970-01-01T00:00:00.000Z' } };
  s.history[i.id] = [{ version: 1, rev: 1, item: i, at, action, actor: 'system' }];
}
const queues = new Map();
async function serial(key, work) {
  const next = (queues.get(key) || Promise.resolve()).then(work, work);
  queues.set(key, next);
  try {
    return await next;
  } finally {
    if (queues.get(key) === next) queues.delete(key);
  }
}
async function atomic(file, data) {
  const temp = `${file}.${token(10)}.tmp`;
  let handle;
  try {
    handle = await open(temp, 'wx', 0o600);
    await handle.writeFile(data, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temp, file);
  } finally {
    await handle?.close().catch(() => {});
    await unlink(temp).catch(() => {});
  }
}
async function json(file) {
  return JSON.parse(await readFile(file, 'utf8'));
}
export function createLocalStore({
  directory,
  previewSite,
  clock = Date.now
}) {
  const dir = path.resolve(directory),
    manifest = path.join(dir, 'state.json'),
    inboxDir = path.join(dir, 'inbox');
  async function load() {
    try {
      return await json(manifest);
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }
  async function hydrate(raw) {
    const state = structuredClone(raw);
    for (const kind of ['admissions', 'contact']) for (const [id, key] of Object.entries(state.inbox[kind])) {
      if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid record locator');
      state.inbox[kind][id] = await json(path.join(inboxDir, `${key}.json`));
    }
    return state;
  }
  async function save(state, previous) {
    const raw = {
      ...state,
      inbox: {
        admissions: {},
        contact: {}
      }
    };
    const referenced = new Set();
    for (const kind of ['admissions', 'contact']) {
      for (const [id, item] of Object.entries(state.inbox[kind])) {
        const text = JSON.stringify(item),
          key = hash(text);
        raw.inbox[kind][id] = key;
        referenced.add(`${key}.json`);
        if (previous?.inbox[kind][id] !== key) await atomic(path.join(inboxDir, `${key}.json`), text);
      }
    }
    await atomic(manifest, JSON.stringify(raw));
    for (const file of await readdir(inboxDir)) if (/^[a-f0-9]{64}\.json(?:\.[\w-]+\.tmp)?$/.test(file) && !referenced.has(file)) await unlink(path.join(inboxDir, file));
    return raw;
  }
  let editionChecked = false;
  async function initialize() {
    const raw = await load();
    if (raw) {
      if (!editionChecked && previewSite?.localEdition && raw.localEdition !== previewSite.localEdition && raw.settings?.preview === true) {
        const { upgradePreviewBrand } = await import('./preview-brand-upgrade.mjs');
        // Already under the store's writer lock. Preserve all inbox locators;
        // the migration needs neither hydration nor private object cleanup.
        if (upgradePreviewBrand(raw, previewSite, clock())) await atomic(manifest, JSON.stringify(raw));
      }
      editionChecked = true;
      return raw;
    }
    if (previewSite?.settings?.preview !== true) fail(503, 'NOT_READY', 'Local preview has not been configured.');
    await mkdir(inboxDir, {
      recursive: true,
      mode: 0o700
    });
    await chmod(dir, 0o700).catch(() => {});
    const s = createInitialState(previewSite, clock());
    if (previewSite.localEdition) s.localEdition = previewSite.localEdition;
    const email = 'admin@preview.local',
      password = token(24);
    s.staff['local-admin'] = {
      uid: 'local-admin',
      name: 'Preview administrator',
      role: 'super',
      email,
      active: true,
      roleVersion: 1,
      passwordHash: await passwordHash(password)
    };
    await atomic(path.join(dir, 'staff-access.txt'), `Local preview only. Do not share or commit this file.\nEmail: ${email}\nPassword: ${password}\n`);
    const initialized = await save(s, null);
    editionChecked = true;
    return initialized;
  }
  // Serialize read/modify/commit across both requests and preview processes.
  // Never break a lock on a timer: a paused writer may still own it. After an
  // unclean stop, an operator can remove the lock after stopping all previews.
  const lock = path.join(dir, '.state-write.lock');
  function locked(fn) {
    return serial(dir, async () => {
      await mkdir(dir, {
        recursive: true,
        mode: 0o700
      });
      const until = Date.now() + 5000;
      let owner;
      while (!owner) {
        try {
          owner = await open(lock, 'wx', 0o600);
        } catch (e) {
          if (e.code !== 'EEXIST') throw e;
          if (Date.now() >= until) fail(503, 'STORE_BUSY', 'Local data is temporarily locked.');
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      }
      try {
        await owner.writeFile(String(process.pid));
        return await fn();
      } finally {
        await owner.close();
        await unlink(lock);
      }
    });
  }
  async function publicState() {
    const {
      settings,
      releases,
      media
    } = (editionChecked && await load()) || (await locked(initialize));
    return {
      settings,
      releases,
      media
    };
  }
  return {
    directory: dir,
    initialize: async () => {
      await publicState();
    },
    read: () => locked(async () => hydrate(await initialize())),
    readPublic: publicState,
    transaction: fn => locked(async () => {
      const previous = await initialize(),
        s = await hydrate(previous),
        out = await fn(s);
      if (!out?.state) throw new Error('Transaction did not supply state');
      await save(out.state, previous);
      return out.result;
    })
  };
}
