import { z } from 'zod';

// Identifies a derivative, never a filename supplied by a camera or by staff.
export const schoolPhotoSlug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120);
export const displayUrl = slug => `/school-photos/${slug}/display.webp`;
export const previewUrl = slug => `/api/v1/admin/school-collection/${slug}/preview`;
const dimension = z.number().int().positive().max(65535);
const photo = z.object({
  slug: schoolPhotoSlug, title: z.string().min(1).max(180), alt: z.string().min(1).max(300),
  width: dimension, height: dimension, widths: z.array(dimension).min(1).max(20), featured: z.boolean()
});
const catalogs = new WeakMap();
const empty = new Map();
export function catalogOf(manifest) {
  if (!manifest || typeof manifest !== 'object') return empty;
  if (catalogs.has(manifest)) return catalogs.get(manifest);
  // Zod projects the approved descriptive fields; never copy arbitrary metadata into a DTO.
  const list = z.array(photo).parse(manifest.photos);
  const catalog = new Map(list.map(p => [p.slug, { ...p, widths: [...new Set(p.widths)].sort((a, b) => a - b) }]));
  if (catalog.size !== list.length) throw Error('Duplicate school photo slug.');
  catalogs.set(manifest, catalog);
  return catalog;
}
export function localPhotoMode(opt = {}) {
  return !opt.production && !opt.cloud && (!opt.mode || opt.mode === 'preview') &&
    (process.env.NODE_ENV !== 'production' || process.env.SCHOOL_MODE === 'preview') &&
    (!process.env.SCHOOL_MODE || process.env.SCHOOL_MODE === 'preview') &&
    !process.env.K_SERVICE && !process.env.FUNCTION_TARGET && !process.env.GCLOUD_PROJECT;
}
export function localPhotoCatalog(s, opt = {}) {
  if (opt.production && opt.authMode === 'password' && s.settings?.preview === false && opt.approvedSchoolPhotos) return catalogOf(opt.approvedSchoolPhotos);
  return localPhotoMode(opt) && s.settings?.preview === true ? catalogOf(opt.previewSite?.schoolPhotos) : empty;
}
export function photoEnabled(s, slug) {
  return !(s.settings.schoolPhotoControls?.withdrawn || []).includes(slug);
}
export function lookupDisplay(catalog, url) {
  const slug = typeof url === 'string' && /^\/school-photos\/([a-z0-9-]+)\/display\.webp$/.exec(url)?.[1];
  return slug && catalog.get(slug);
}
// Match only actual image placements in the *projected* public site, never draft/history data.
export function releasedPhotoUrls({ settings, items }) {
  const urls = new Set();
  const add = url => { if (typeof url === 'string' && url.startsWith('/school-photos/')) urls.add(url); };
  add(settings.heroImage);
  add(settings.logo);
  for (const i of items) {
    add(i.image);
    if (i.kind === 'album') i.images?.forEach(p => add(p.src));
    if (i.kind === 'notice') i.attachments?.forEach(add);
  }
  return urls;
}
