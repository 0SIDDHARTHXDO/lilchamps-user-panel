import { z } from 'zod';
import { fail, token, hash } from './api-store.mjs';
import { schoolPhotoSlug, localPhotoCatalog, lookupDisplay, displayUrl, previewUrl, photoEnabled, releasedPhotoUrls } from './api-school-photos.mjs';
export const txt = (max, min = 0) => z.string().transform(s => s.normalize('NFC').trim()).pipe(z.string().min(min).max(max).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/));
export const idSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/).refine(id => !(id in Object.prototype));
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120);
const instant = z.string().datetime({
    offset: true
  }),
  day = z.string().date();
export function parse(schema, value) {
  const r = schema.safeParse(value);
  if (!r.success) {
    const fieldErrors = {};
    for (const e of r.error.issues) fieldErrors[e.path.join('.') || 'form'] = 'Check this field.';
    fail(422, 'INVALID_INPUT', 'Check the supplied fields.', {
      fieldErrors
    });
  }
  return r.data;
}
const kinds = ['page', 'notice', 'event', 'album', 'video', 'achievement', 'faculty', 'testimonial', 'section'];
const mediaPath = z.string().max(200).regex(/^(?:|\/art\/[\w-]+\.(?:webp|png|jpe?g|svg)|\/m\/[\w-]+\/[\w.-]+|\/school-photos\/[a-z0-9]+(?:-[a-z0-9]+)*\/display\.webp)$/);
const href = z.string().max(240).regex(/^(?:|\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?(?:#[\w-]+)?)$/);
const props = {
  id: idSchema,
  kind: z.enum(kinds),
  slug,
  title: txt(180, 1),
  summary: txt(3000),
  body: txt(24000),
  category: txt(100),
  image: mediaPath,
  date: z.union([day, z.literal('')]),
  endDate: z.union([day, z.literal('')]).optional(),
  priority: z.enum(['normal', 'important', 'urgent']).optional(),
  pinned: z.boolean().optional(),
  surfaces: z.array(z.enum(['detail', 'list', 'ticker', 'banner', 'popup'])).max(5).optional(),
  attachments: z.array(mediaPath).max(12).optional(),
  images: z.array(z.object({
    src: mediaPath,
    alt: txt(300, 1),
    caption: txt(600).optional()
  }).strict()).max(100).optional(),
  videoId: z.string().regex(/^(?:|[A-Za-z0-9_-]{11})$/).optional(),
  position: z.number().int().min(0).max(100000).optional(),
  href: href.optional(),
  motion: txt(40).optional(),
  expiresAt: z.union([instant, z.literal('')]).optional(),
  publishAt: z.union([instant, z.literal('')]).optional()
};
const itemSchema = z.object(props).strict(),
  itemKeys = Object.keys(props);
const routes = ['/', '/about', '/principal', '/academics', '/facilities', '/faculty', '/achievements', '/notices', '/events', '/gallery/photos', '/gallery/videos', '/admissions', '/privacy', '/contact'];
const config = {
  name: txt(150, 1),
  shortName: txt(70, 1),
  strapline: txt(160),
  email: z.union([z.string().email().max(254), z.literal('')]),
  phone: txt(60),
  address: txt(500),
  hours: txt(300),
  admissionState: z.enum(['open', 'closed', 'coming-soon']),
  classes: z.array(txt(90, 1)).max(80),
  privacyVersion: txt(100, 1),
  preview: z.boolean(),
  heroTitle: txt(200),
  heroAccent: txt(200),
  heroText: txt(1000),
  heroImage: mediaPath,
  heroEyebrow: txt(150),
  enabledPages: z.array(z.enum(routes)).max(30),
  primaryColor: z.string().regex(/^#[\da-fA-F]{6}$/),
  logo: mediaPath.optional(),
  footerText: txt(1000).optional()
};
function readableColor(hex) {
  const linear = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const lum = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  return 1.05 / (lum + 0.05) >= 4.5;
}
const privacyPage = i => i?.kind === 'page' && i.slug === 'privacy';
export function privacyNoticeVersion(s, now) {
  const p = Object.values(s.releases || {}).map(r => active(r, now)).find(a => eligible(a, now) && privacyPage(a.item));
  if (!p?.item.body?.trim()) return '';
  return p.privacyVersion ? 'policy-' + hash(`${s.settings.privacyVersion}\0${p.privacyVersion}`).slice(0, 32) : s.settings.privacyVersion;
}
const settingKeys = Object.keys(config),
  rev = z.number().int().positive();
const project = (o, keys) => Object.fromEntries(keys.filter(k => Object.hasOwn(o, k) && o[k] !== undefined).map(k => [k, o[k]]));
const baseItem = o => project(o, itemKeys);
export const roleGate = (staff, ...roles) => {
  if (!roles.includes(staff?.role)) fail(403, 'FORBIDDEN', 'This action is not permitted.');
};
export const checkRev = (actual, expected) => {
  if (!Number.isInteger(expected)) fail(422, 'EXPECTED_REV', 'A revision is required.');
  if (actual !== expected) fail(409, 'CONFLICT', 'This record changed. Reload before saving.', {
    currentRev: actual
  });
};
export function audit(s, staff, action, target, now, extra = {}) {
  s.audit.unshift({
    id: token(12),
    actor: staff?.uid || 'system',
    action,
    target,
    at: new Date(now).toISOString(),
    ...extra
  });
}
function enabled(s, p) {
  return ['/', '/privacy', '/admissions', '/contact'].includes(p) || s.settings.enabledPages?.includes(p);
}
const parents = {
  notice: '/notices',
  event: '/events',
  album: '/gallery/photos',
  video: '/gallery/videos',
  faculty: '/faculty',
  achievement: '/achievements',
  testimonial: '/',
  section: '/'
};
const active = (r, now) => r?.scheduled && Date.parse(r.scheduled.publishAt) <= now ? r.scheduled : r?.live;
const eligible = (snap, now) => snap && Date.parse(snap.publishAt) <= now && (!snap.item.expiresAt || Date.parse(snap.item.expiresAt) > now);
export function getReleasedItems(s, now = Date.now()) {
  return Object.values(s.releases || {}).flatMap(r => {
    const a = active(r, now);
    return eligible(a, now) && enabled(s, a.item.kind === 'page' ? '/' + a.item.slug : parents[a.item.kind]) ? [baseItem(a.item)] : [];
  });
}
function validLink(s, url, now) {
  const p = url?.split('#')[0];
  if (!p) return true;
  if (routes.includes(p)) return enabled(s, p);
  return getReleasedItems(s, now).some(i => ['event', 'notice', 'album'].includes(i.kind) && p === parents[i.kind] + '/' + i.slug);
}
function allowed(s, url, scope, now, opt) {
  if (!url) return false;
  if (url.startsWith('/art/')) return !opt.production && s.settings.preview === true && /^\/art\/[a-z0-9-]+\.(?:webp|png|jpe?g|svg)$/.test(url);
  if (url.startsWith('/school-photos/')) {
    const p = lookupDisplay(localPhotoCatalog(s, opt), url);
    return !!p && photoEnabled(s, p.slug);
  }
  return /^\/m\/[\w-]+\/[\w.-]+$/.test(url) && opt.mediaAllowed?.(s, url, scope, now) === true;
}
function validPlacement(kind, field) {
  return field === 'image' || field === 'images' && kind === 'album' || field === 'attachments' && kind === 'notice';
}
function validateSuppliedEdits(s, fields, kind, now, opt) {
  const check = (url, field) => {
    if (url?.startsWith('/school-photos/') && !(validPlacement(kind, field) && allowed(s, url, kind, now, opt))) {
      fail(422, 'MEDIA_UNAVAILABLE', 'Choose an available photo for this local preview.');
    }
  };
  check(fields.image, 'image');
  fields.images?.forEach(i => check(i.src, 'images'));
  fields.attachments?.forEach(u => check(u, 'attachments'));
}
function projectMedia(s, item, now, opt, strict = false) {
  const check = (u, field) => {
    const ok = allowed(s, u, item.kind, now, opt) && (!u.startsWith('/school-photos/') || validPlacement(item.kind, field));
    if (strict && !ok) fail(422, 'MEDIA_UNAVAILABLE', 'Select an available image for this usage scope.');
    return ok;
  };
  const out = baseItem(item);
  if (out.image && !check(out.image, 'image')) out.image = '';
  if (out.images) out.images = out.images.filter(i => check(i.src, 'images')).map(i => project(i, ['src', 'alt', 'caption']));
  if (out.attachments) out.attachments = out.attachments.filter(u => check(u, 'attachments'));
  if (out.href && !validLink(s, out.href, now)) {
    if (strict) fail(422, 'LINK_UNAVAILABLE', 'Choose an enabled destination.');
    out.href = '';
  }
  return out;
}
export function projectSite(s, now, opt) {
  if (!s?.settings || !s.releases || opt.production && s.settings.preview !== false) fail(503, 'NOT_READY', 'The published site is not ready.');
  const settings = project(s.settings, settingKeys);
  settings.privacyVersion = privacyNoticeVersion(s, now);
  for (const [k, scope] of [['heroImage', 'hero'], ['logo', 'logo']]) if (settings[k] && !allowed(s, settings[k], scope, now, opt)) settings[k] = '';
  const items = getReleasedItems(s, now).map(i => projectMedia(s, i, now, opt));
  const site = { settings, items };
  const catalog = localPhotoCatalog(s, opt);
  if (catalog.size) {
    const widths = {};
    for (const url of releasedPhotoUrls(site)) {
      const p = lookupDisplay(catalog, url);
      if (p) widths[url] = [...p.widths];
    }
    if (Object.keys(widths).length) site.schoolPhotoWidths = widths;
  }
  return site;
}
function getDraft(s, id) {
  if (!Object.hasOwn(s.drafts, id)) fail(404, 'NOT_FOUND', 'Record not found.');
  return s.drafts[id];
}
function editable(staff, kind, action) {
  if (staff.role === 'media' && kind === 'album' && [undefined, 'restore'].includes(action)) return;
  roleGate(staff, 'super', 'content');
}
export function describeDraft(s, d, now) {
  const r = s.releases[d.id],
    a = active(r, now);
  const out = {
    ...d
  };
  delete out.liveRev;
  if (eligible(a, now)) out.liveRev = a.version;
  if (['scheduled', 'published'].includes(out.state) && a?.version === d.rev) out.state = eligible(a, now) ? 'published' : 'expired';
  return out;
}
function settle(s, id, now) {
  const r = s.releases[id] || {};
  if (r.scheduled && Date.parse(r.scheduled.publishAt) <= now) r.live = r.scheduled;
  delete r.scheduled;
  s.releases[id] = r;
  return r;
}
function record(s, d, staff, action, now) {
  d.updatedAt = new Date(now).toISOString();
  s.drafts[d.id] = d;
  (s.history[d.id] ??= []).unshift({
    version: d.rev,
    rev: d.rev,
    at: d.updatedAt,
    action,
    actor: staff.uid,
    item: baseItem(d)
  });
  audit(s, staff, 'content.' + action, d.id, now);
  return {
    item: describeDraft(s, d, now)
  };
}
export function registerEditorial(router, c) {
  const {
    read,
    mutate,
    clock,
    opt
  } = c;
  function policyEdit(q, now, ...items) {
    if (items.some(privacyPage)) {
      roleGate(q.staff, 'super');
      c.fresh(q, now);
    }
  }
  const collectionPath = '/admin/school-collection';
  function requireCatalog(q, s) {
    roleGate(q.staff, 'super', 'content', 'media');
    const catalog = localPhotoCatalog(s, opt);
    if (!catalog.size) fail(404, 'NOT_FOUND', 'School photo collection unavailable.');
    return catalog;
  }
  function collectionDto(s, catalog) {
    return {
      localOnly: !opt.production, rev: s.settings.schoolPhotoControls?.rev ?? 1,
      items: Array.from(catalog.values(), p => {
        const enabled = photoEnabled(s, p.slug);
        return { ...p, url: displayUrl(p.slug), previewUrl: enabled ? previewUrl(p.slug) : null, enabled };
      })
    };
  }
  router.get(collectionPath, (q, r) => r.json(collectionDto(q.apiState, requireCatalog(q, q.apiState))));
  const control = z.object({ enabled: z.boolean(), expectedRev: rev }).strict();
  router.patch([collectionPath, collectionPath + '/:slug'], async (q, r) => r.json(await mutate(q, (s, now) => {
    const catalog = requireCatalog(q, s);
    const { slug, enabled, expectedRev } = q.params.slug === undefined
      ? parse(control.extend({ slug: schoolPhotoSlug }), q.body)
      : { ...parse(control, q.body), slug: parse(schoolPhotoSlug, q.params.slug) };
    if (!catalog.has(slug)) fail(404, 'NOT_FOUND', 'School photo unavailable.');
    const previous = s.settings.schoolPhotoControls ?? { rev: 1, withdrawn: [] };
    checkRev(previous.rev, expectedRev);
    if (enabled !== photoEnabled(s, slug)) {
      s.settings.schoolPhotoControls = { rev: previous.rev + 1, withdrawn: enabled ? previous.withdrawn.filter(id => id !== slug) : [...previous.withdrawn, slug] };
      audit(s, q.staff, enabled ? (opt.production ? 'media.school-photo.enable' : 'media.school-photo.enable-local') : (opt.production ? 'media.school-photo.withdraw' : 'media.school-photo.withdraw-local'), slug, now);
    }
    return collectionDto(s, catalog);
  })));
  router.get('/admin/content', async (q, r) => r.json(await read(q, s => {
    roleGate(q.staff, 'super', 'content', 'media');
    return {
      items: Object.values(s.drafts).filter(d => q.staff.role !== 'media' || d.kind === 'album').map(d => describeDraft(s, d, clock()))
    };
  }, 'readContentList')));
  // Detail and history retain the list's draft/release semantics. Privacy-page
  // writes still require a fresh super session; reading it is not a policy edit.
  router.get('/admin/content/:id', async (q, r) => {
    roleGate(q.staff, 'super', 'content', 'media');
    const id = q.params.id;
    if (!idSchema.safeParse(id).success) fail(404, 'NOT_FOUND', 'Record not found.');
    r.json(await read(q, s => {
      const d = getDraft(s, id);
      editable(q.staff, d.kind);
      return { item: describeDraft(s, d, clock()) };
    }, 'readContentItem', id));
  });
  router.post('/admin/content', async (q, r) => {
    const i = parse(itemSchema, {
      id: token(12),
      summary: '',
      body: '',
      category: '',
      image: '',
      date: '',
      ...q.body
    });
    r.status(201).json(await mutate(q, (s, now) => {
      editable(q.staff, i.kind);
      policyEdit(q, now, i);
      validateSuppliedEdits(s, i, i.kind, now, opt);
      if (Object.hasOwn(s.drafts, i.id)) fail(409, 'CONFLICT', 'ID already in use.');
      return record(s, {
        ...i,
        rev: 1,
        state: 'draft'
      }, q.staff, 'create', now);
    }));
  });
  router.patch('/admin/content/:id', async (q, r) => {
    const {
      expectedRev,
      ...changes
    } = parse(itemSchema.partial().omit({
      id: true,
      kind: true
    }).extend({
      expectedRev: rev
    }).strict(), q.body);
    r.json(await mutate(q, (s, now) => {
      const d = getDraft(s, q.params.id);
      editable(q.staff, d.kind);
      policyEdit(q, now, d, {
        ...d,
        ...changes
      }, active(s.releases[d.id], now)?.item);
      checkRev(d.rev, expectedRev);
      validateSuppliedEdits(s, changes, d.kind, now, opt);
      settle(s, d.id, now);
      return record(s, {
        ...d,
        ...changes,
        rev: d.rev + 1,
        state: 'draft'
      }, q.staff, 'edit', now);
    }));
  });
  router.get('/admin/content/:id/history', async (q, r) => {
    roleGate(q.staff, 'super', 'content', 'media');
    const id = q.params.id;
    if (!idSchema.safeParse(id).success) fail(404, 'NOT_FOUND', 'Record not found.');
    r.json(await read(q, s => {
      const d = getDraft(s, id);
      editable(q.staff, d.kind);
      return { versions: s.history[id] };
    }, 'readContentHistory', id));
  });
  router.post('/admin/content/:id/actions/:action', async (q, r) => {
    const {
      expectedRev,
      publishAt,
      version
    } = parse(z.object({
      expectedRev: rev,
      publishAt: instant.optional(),
      version: rev.optional(),
      reason: txt(200).optional()
    }).strict(), q.body);
    const action = parse(z.enum(['publish', 'schedule', 'unpublish', 'archive', 'restore']), q.params.action);
    r.json(await mutate(q, (s, now) => {
      let d = getDraft(s, q.params.id);
      editable(q.staff, d.kind, action);
      policyEdit(q, now, d, active(s.releases[d.id], now)?.item);
      checkRev(d.rev, expectedRev);
      const release = settle(s, d.id, now);
      if (action === 'publish' || action === 'schedule') {
        if (d.state === 'archived') fail(409, 'ARCHIVED', 'Restore this draft before publishing.');
        const at = action === 'schedule' ? Date.parse(publishAt || d.publishAt) : now;
        if (!Number.isFinite(at) || action === 'schedule' && at <= now || d.expiresAt && Date.parse(d.expiresAt) <= at) fail(422, 'INVALID_TIME', 'Check the release and expiry times.');
        for (const [id, other] of Object.entries(s.releases)) if (id !== d.id && [other.live, other.scheduled].some(a => a?.item.kind === d.kind && a.item.slug === d.slug)) fail(409, 'SLUG_IN_USE', 'Another release uses this slug.');
        if (d.date && d.endDate && d.endDate < d.date) fail(422, 'INVALID_TIME', 'The end date must follow the start date.');
        if (privacyPage(d) && !d.body.trim()) fail(422, 'NOTICE_REQUIRED', 'Publish the complete privacy notice.');
        projectMedia(s, d, at, opt, true);
        const item = {
          ...baseItem(d),
          publishAt: new Date(at).toISOString()
        };
        const snap = {
          item,
          version: d.rev + 1,
          publishAt: item.publishAt,
          ...(privacyPage(d) ? {
            privacyVersion: token(16)
          } : {})
        };
        release[action === 'publish' ? 'live' : 'scheduled'] = snap;
        d = {
          ...d,
          publishAt: item.publishAt,
          state: action === 'publish' ? 'published' : 'scheduled'
        };
      } else if (action === 'restore') {
        const v = version ? s.history[d.id].find(v => v.version === version) : null;
        if (version && !v) fail(404, 'NOT_FOUND', 'Version not found.');
        policyEdit(q, now, v?.item);
        validateSuppliedEdits(s, v?.item || d, d.kind, now, opt);
        d = {
          ...(v?.item || baseItem(d)),
          rev: d.rev,
          state: 'draft'
        };
      } else {
        delete s.releases[d.id];
        d = {
          ...d,
          state: action === 'archive' ? 'archived' : 'draft'
        };
      }
      d.rev++;
      return record(s, d, q.staff, action, now);
    }));
  });
  router.get('/admin/settings', async (q, r) => r.json(await read(q, s => {
    roleGate(q.staff, 'super', 'content');
    return {
      settings: project(s.settings, settingKeys),
      rev: s.settingsRev
    };
  }, 'readStaffSettings')));
  router.patch('/admin/settings', async (q, r) => {
    const {
      expectedRev,
      ...changes
    } = parse(z.object(config).omit({
      preview: true
    }).partial().extend({
      expectedRev: rev.optional()
    }).strict(), q.body);
    r.json(await mutate(q, (s, now) => {
      roleGate(q.staff, 'super', 'content');
      if (expectedRev !== undefined) checkRev(s.settingsRev, expectedRev);
      const policy = ['classes', 'privacyVersion', 'primaryColor', 'logo'].some(k => k in changes && JSON.stringify(changes[k]) !== JSON.stringify(s.settings[k]));
      if (policy) {
        roleGate(q.staff, 'super');
        c.fresh(q, now);
      }
      if (changes.primaryColor && !readableColor(changes.primaryColor)) fail(422, 'LOW_CONTRAST', 'Choose a primary color with at least 4.5:1 contrast against white.');
      if (changes.classes && new Set(changes.classes).size !== changes.classes.length) fail(422, 'DUPLICATE_CLASS', 'Class labels must be unique.');
      for (const [k, scope] of [['heroImage', 'hero'], ['logo', 'logo']]) if (changes[k] && !allowed(s, changes[k], scope, now, opt)) fail(422, 'MEDIA_UNAVAILABLE', 'Select approved media.');
      const before = getReleasedItems(s, now);
      s.settings = {
        ...s.settings,
        ...changes
      };
      if (changes.enabledPages && before.some(i => i.href && !validLink(s, i.href, now))) fail(409, 'LINK_IN_USE', 'Update published links before disabling their destination.');
      s.settingsRev++;
      audit(s, q.staff, 'settings.update', 'settings', now);
      return {
        settings: project(s.settings, settingKeys),
        rev: s.settingsRev
      };
    }));
  });
}
