import express from 'express';
import path from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import { isLoopbackRequest } from '../server/api.mjs';
import { catalogOf, displayUrl, localPhotoMode, photoEnabled, releasedPhotoUrls } from '../server/api-school-photos.mjs';

const privatePath = '/api/v1/admin/school-collection';
const missing = r => r.status(404).end();
const headers = {
  'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, noarchive'
};

// Only manifest-listed derivatives are bundled. Hosted images are served through
// the same publication/withdrawal checks as the public site, never a static root.
export function createSuppliedPhotoRouter({ api, staffApi, manifest, root, hosted = false }) {
  if (!path.isAbsolute(root)) throw Error('An absolute school photo directory is required.');
  const router = express.Router(), catalog = catalogOf(manifest);
  const scope = panel => (q, r, next) => {
    r.set(headers);
    if ((!hosted && !localPhotoMode()) || (r.locals.panel && !['combined', panel].includes(r.locals.panel))) return missing(r);
    const origin = q.get('origin'), fetchSite = q.get('sec-fetch-site');
    if ((!hosted && (!isLoopbackRequest(q) || (origin !== undefined && origin !== `${q.socket.encrypted ? 'https' : 'http'}://${q.get('host')}`))) ||
      ['cross-site', 'same-site'].includes(fetchSite)) return r.status(403).end();
    if (q.originalUrl.includes('?')) return missing(r);
    next();
  };
  async function bytes(q, r, p, variant) {
    if (q.get('range')) return r.status(416).end();
    try {
      const dir = await realpath(root), filename = path.join(dir, p.slug, variant + '.webp');
      if (await realpath(filename) !== filename) return missing(r); // No linked paths to other files.
      const data = await readFile(filename);
      r.set({ 'Content-Type': 'image/webp', 'Content-Length': String(data.length), 'Accept-Ranges': 'none' });
      r.end(q.method === 'HEAD' ? undefined : data);
    } catch (e) {
      if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(e.code)) return missing(r);
      r.status(503).end();
    }
  }
  router.get(/^\/api\/v1\/admin\/school-collection\/([a-z0-9-]+)\/preview$/, scope('staff'), staffApi.requireStaff, async (q, r) => {
    if (!['super', 'content', 'media'].includes(q.staff?.role)) return r.status(403).end();
    const p = catalog.get(q.params[0]);
    if (!p || q.apiState?.settings?.preview !== !hosted || !photoEnabled(q.apiState, p.slug)) return missing(r);
    return bytes(q, r, p, String(p.widths[0]));
  });
  router.get(/^\/school-photos\/([a-z0-9-]+)\/(display|[1-9][0-9]*)\.webp$/, scope('public'), async (q, r) => {
    const p = catalog.get(q.params[0]), variant = q.params[1];
    if (!p || variant !== 'display' && !p.widths.includes(Number(variant))) return missing(r);
    const site = await api.getPublicSite();
    if (site.settings.preview !== !hosted || !releasedPhotoUrls(site).has(displayUrl(p.slug))) return missing(r);
    return bytes(q, r, p, variant);
  });
  router.use('/school-photos', (_q, r) => { r.set(headers); missing(r); });
  router.use((err, q, r, next) => {
    if (r.headersSent || (!q.path.startsWith('/school-photos/') && !q.path.startsWith(privatePath + '/'))) return next(err);
    r.set(headers).status(503).end();
  });
  return router;
}
