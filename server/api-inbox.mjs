import { z } from 'zod';
import { digest, token, fail } from './api-store.mjs';
import { txt, parse, roleGate, checkRev, audit, privacyNoticeVersion } from './api-content.mjs';
const kinds = z.enum(['admissions', 'contact']),
  DAY = 86400000;
const statuses = {
  admissions: ['new', 'in_review', 'contacted', 'admission_confirmed', 'closed', 'archived'],
  contact: ['new', 'in_progress', 'resolved', 'archived']
};
const email = txt(254, 1).pipe(z.string().email()).transform(v => v.toLowerCase());
const phone = txt(32, 1).transform(v => v.replace(/[\s().-]/g, '')).pipe(z.string().regex(/^\+[1-9]\d{6,14}$/));
// Normalize before hashing retries, enforcing contact limits and storing the enquiry.
const indianMobile = txt(32, 1)
  .transform(v => v.replace(/(\d)[\p{Zs}-]+(?=\d)/gu, '$1'))
  .pipe(z.string().regex(/^(?:\+91|0091|0)?[6-9]\d{9}$/))
  .transform(v => '+91' + v.slice(-10));
const base = {
  name: txt(100, 1),
  email: email.optional(),
  phone: phone.optional(),
  consent: z.literal(true),
  consentVersion: txt(100, 1)
};
const forms = {
  contact: z.object({
    ...base,
    subject: txt(120, 1),
    message: txt(2000, 1)
  }).strict().refine(b => b.phone || b.email, {
    path: ['email']
  }),
  admissions: z.object({
    ...base,
    phone: indianMobile,
    classCode: txt(90, 1),
    message: txt(1500).optional()
  }).strict()
};
const throttle = () => ({
  error: {
    status: 429,
    code: 'TRY_LATER',
    message: 'Please wait before trying again.'
  }
});
const kindOf = q => parse(kinds, q.params.kind);
const visible = record => {
  const {
    priorStatus,
    ...item
  } = record;
  return item;
};
// Queue responses contain workflow metadata only. Open the private detail for family data.
const summary = ({ id, kind, reference, receivedAt, status, read, rev }) =>
  ({ id, kind, reference, receivedAt, status, read, rev });
const sort = (a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.id.localeCompare(a.id);
function find(s, kind, id) {
  if (!Object.hasOwn(s.inbox[kind], id)) fail(404, 'NOT_FOUND', 'Record not found.');
  return s.inbox[kind][id];
}
function filter(items, f) {
  const wanted = f.q?.trim().toLowerCase();
  const mobile = wanted && indianMobile.safeParse(wanted);
  const matches = i => !wanted || [i.reference, i.email, i.phone].some(v => v?.toLowerCase() === wanted)
    || (i.kind === 'admissions' && mobile?.success && i.phone === mobile.data);
  return items.filter(i => (!f.status || i.status === f.status) && (!f.classCode || f.classCode === i.classCode) && (f.read === undefined || i.read === f.read) && (!f.from || i.receivedAt.slice(0, 10) >= f.from) && (!f.to || i.receivedAt.slice(0, 10) <= f.to) && matches(i));
}
const filterSchema = z.object({
  status: txt(32).optional(),
  classCode: txt(90).optional(),
  read: z.union([z.boolean(), z.enum(['true', 'false']).transform(v => v === 'true')]).optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  q: txt(254).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25)
}).strict();
function csvCell(v) {
  let s = String(v ?? '').normalize('NFC');
  if (/^[\s\p{Cf}\p{Cc}]*[=+\-@＝＋－＠]/u.test(s) || /^[\t\n\r]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
export function registerOffice(router, {
  opt,
  txn,
  clock,
  store,
  read,
  mutate,
  fresh
}, part) {
  if (part === 'public') {
    router.post('/forms/:kind', async (q, r) => {
      const kind = kindOf(q);
      if (!q.is('application/json')) fail(415, 'JSON_REQUIRED', 'Send a JSON form.');
      if (opt.requireAppCheck) {
        if (typeof opt.verifyAppCheck !== 'function') fail(503, 'NOT_READY', 'Form verification is not configured.');
        const t = q.get('x-firebase-appcheck');
        if (!t || t.length > 8192) fail(403, 'APP_CHECK', 'Form verification is required.');
        let ok = false;
        try {
          ok = !!(await opt.verifyAppCheck(t));
        } catch {}
        if (!ok) fail(403, 'APP_CHECK', 'Form verification failed.');
      }
      const key = q.get('Idempotency-Key'),
        b = {
          ...q.body
        };
      if (kind === 'admissions' && Object.hasOwn(b, 'guardianName') && !Object.hasOwn(b, 'name')) {
        b.name = b.guardianName;
        delete b.guardianName;
      }
      const valid = forms[kind].safeParse(b);
      const reference = (kind === 'admissions' ? 'ADM-' : 'MSG-') + token(12);
      const networkAddress = opt.authMode === 'password' || !opt.production ? opt.networkAddress(q) : null;
      const scope = digestKey => {
        const make = (prefix, val) => digest(digestKey, `${prefix}:${kind}:${val}`);
        const rk = typeof key === 'string' && /^[a-zA-Z0-9_-]{22,128}$/.test(key) ? make('receipt', key) : null;
        const bodyKey = valid.success ? make('body', JSON.stringify(valid.data)) : null;
        const contactKey = valid.success ? make('contact', valid.data.phone || valid.data.email) : null;
        const networkKey = networkAddress ? digest(digestKey, `network:${kind}:${networkAddress}`) : null;
        return { rk, bodyKey, contactKey, networkKey };
      };
      const submit = (s, n) => {
        if (!s.digestKey) fail(503, 'NOT_READY', 'Intake is not configured.');
        for (const m of [s.receipts, s.limits]) for (const [k, v] of Object.entries(m)) if (v.until <= n) delete m[k];
        const { rk, bodyKey, contactKey, networkKey } = scope(s.digestKey);
        if (Object.keys(s.receipts).length >= 8192 || Object.keys(s.limits).length >= 8192) return throttle();
        const old = rk && s.receipts[rk];
        if (old && valid.success && old.bodyKey === bodyKey) return {
          reference: old.reference,
          status: 200
        };
        function count(id, max, ms) {
          const v = s.limits[id] || {
            n: 0,
            until: n + ms
          };
          if (v.n >= max) return false;
          v.n++;
          s.limits[id] = v;
          return true;
        }
        // Opaque HMAC network windows are durable across both hosted projects.
        // No raw IP addresses are written to the database. Legacy Hosting keeps
        // its App Check proxy behavior; password mode always applies this limit.
        if (networkKey && !count(networkKey, 5, 600000)) return throttle();
        if (old) return {
          error: {
            status: 409,
            code: 'IDEMPOTENCY_CONFLICT',
            message: 'The submission key was already used for different information.'
          }
        };
        if (!rk) return {
          error: {
            status: 422,
            code: 'INVALID_KEY',
            message: 'Supply a unique submission key.'
          }
        };
        if (!valid.success) {
          const fieldErrors = {};
          for (const i of valid.error.issues) {
            const field = i.path.join('.') || 'form';
            fieldErrors[field] = kind === 'admissions' && field === 'phone'
              ? 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.' : 'Check this field.';
          }
          return {
            error: {
              status: 422,
              code: 'INVALID_INPUT',
              message: 'Check the supplied fields.',
              fieldErrors
            }
          };
        }
        const f = valid.data;
        if (kind === 'admissions' && s.settings.admissionState !== 'open') return {
          error: {
            status: 409,
            code: 'INTAKE_CLOSED',
            message: 'Admissions intake is not open.'
          }
        };
        const noticeVersion = privacyNoticeVersion(s, n);
        if (!noticeVersion || f.consentVersion !== noticeVersion) return {
          error: {
            status: 409,
            code: 'NOTICE_CHANGED',
            message: 'Refresh the privacy notice before submitting.'
          }
        };
        if (kind === 'admissions' && !s.settings.classes.includes(f.classCode)) return {
          error: {
            status: 422,
            code: 'INVALID_CLASS',
            message: 'Choose a current enquiry topic.',
            fieldErrors: {
              classCode: 'Choose a current enquiry topic.'
            }
          }
        };
        if (s.limits[bodyKey]) return throttle();
        if (!count(contactKey, 3, 3600000) || !count('school-intake', opt.hourlyFormLimit || 200, 3600000)) return throttle();
        const id = reference;
        if (Object.hasOwn(s.inbox[kind], id)) fail(503, 'TRY_AGAIN', 'Please retry with the same submission key.');
        const receivedAt = new Date(n).toISOString();
        s.inbox[kind][id] = {
          id,
          kind,
          reference,
          ...f,
          receivedAt,
          consentAt: receivedAt,
          read: false,
          status: 'new',
          notes: [],
          rev: 1
        };
        s.receipts[rk] = {
          reference,
          bodyKey,
          until: n + DAY
        };
        s.limits[bodyKey] = {
          n: 1,
          until: n + 600000
        };
        return {
          reference,
          status: 201
        };
      };
      const result = opt.production && store?.submitIntake
        ? await store.submitIntake({ kind, reference, scope }, s => submit(s, clock()))
        : await txn(submit);
      if (result.error) {
        const {
          status,
          code,
          message,
          ...rest
        } = result.error;
        fail(status, code, message, rest);
      }
      r.status(result.status).json({
        reference: result.reference
      });
    });
    return;
  }
  const office = q => roleGate(q.staff, 'super', 'admission');
  const list = async (q, r) => {
    office(q);
    const kind = kindOf(q);
    const f = parse(filterSchema, q.method === 'GET' ? q.query : q.body);
    if (q.method === 'GET' && f.q) fail(422, 'PRIVATE_SEARCH', 'Send search text in a private query body.');
    r.json(await read(q, s => {
      const rows = filter(Object.values(s.inbox[kind]), f).sort(sort),
        start = (f.page - 1) * f.limit;
      return {
        items: rows.slice(start, start + f.limit).map(summary),
        page: f.page,
        total: rows.length
      };
    }));
  };
  router.get('/admin/inbox/:kind', list);
  router.post('/admin/inbox/:kind/query', list);
  router.get('/admin/inbox/:kind/:id', async (q, r) => {
    office(q);
    r.json(await read(q, s => ({
      item: visible(find(s, kindOf(q), q.params.id))
    })));
  });
  router.patch('/admin/inbox/:kind/:id', async (q, r) => {
    const b = parse(z.object({
      expectedRev: z.number().int().positive(),
      status: txt(30, 1).optional(),
      read: z.boolean().optional(),
      note: txt(1500, 1).optional()
    }).strict(), q.body);
    r.json(await mutate(q, (s, n) => {
      office(q);
      const kind = kindOf(q),
        i = find(s, kind, q.params.id);
      checkRev(i.rev, b.expectedRev);
      if (!('status' in b || 'read' in b || 'note' in b)) fail(422, 'NO_CHANGE', 'Choose an update.');
      if (b.status) {
        const wasArchived = i.status === 'archived';
        if (b.status === 'restore') {
          if (i.status !== 'archived') fail(409, 'NOT_ARCHIVED', 'This record is not archived.');
          i.status = i.priorStatus || 'new';
          delete i.priorStatus;
        } else {
          if (!statuses[kind].includes(b.status)) fail(422, 'INVALID_STATUS', 'Choose an available status.');
          if (b.status === 'archived' && i.status !== 'archived') i.priorStatus = i.status;
          i.status = b.status;
        }
        if (!wasArchived && i.status === 'archived') {
          i.archivedAt = new Date(n).toISOString();
          i.archiveGeneration = (i.archiveGeneration || 0) + 1;
        } else if (wasArchived && i.status !== 'archived') {
          delete i.archivedAt;
          delete i.priorStatus;
          for (const c of Object.values(s.privacyCases || {})) {
            if (c.kind === kind && c.recordId === i.id && c.status === 'approved') {
              c.status = 'requested';
              delete c.approvedArchiveAt;
              delete c.approvedGeneration;
              c.rev++;
              c.updatedAt = new Date(n).toISOString();
              audit(s, q.staff, 'privacy.approval-reset', c.id, n);
            }
          }
        }
      }
      if (b.read !== undefined) {
        i.read = b.read;
        if (i.read && !i.firstReadAt) i.firstReadAt = new Date(n).toISOString();
      }
      if (b.note) {
        if (i.notes.length >= 250) fail(409, 'NOTE_LIMIT', 'This record has reached its note limit.');
        i.notes.push({
          text: b.note,
          at: new Date(n).toISOString(),
          author: q.staff.name
        });
      }
      i.rev++;
      audit(s, q.staff, 'inbox.update', i.id, n);
      return {
        item: visible(i)
      };
    }));
  });
  router.post('/admin/admissions/export', async (q, r) => {
    roleGate(q.staff, 'super');
    const b = parse(z.object({
      reason: txt(200, 1),
      from: z.string().date().optional(),
      to: z.string().date().optional(),
      status: z.enum(statuses.admissions).optional(),
      classCode: txt(90).optional()
    }).strict(), q.body);
    const csv = await mutate(q, (s, n) => {
      roleGate(q.staff, 'super');
      fresh(q, n);
      const to = b.to || new Date(n).toISOString().slice(0, 10),
        from = b.from || new Date(Date.parse(to) - 29 * DAY).toISOString().slice(0, 10);
      const span = (Date.parse(to) - Date.parse(from)) / DAY + 1;
      if (span < 1 || span > 90) fail(422, 'EXPORT_RANGE', 'Choose a date range of at most 90 days.');
      const rows = filter(Object.values(s.inbox.admissions), {
        ...b,
        from,
        to
      }).sort(sort);
      if (rows.length > 500) fail(422, 'EXPORT_LIMIT', 'Narrow the filters to at most 500 records.');
      audit(s, q.staff, 'admissions.export', 'admissions', n, {
        reason: b.reason,
        rowCount: rows.length
      });
      return [['Reference', 'Received (UTC)', 'Guardian', 'Phone', 'Email', 'Class', 'Status'], ...rows.map(i => [i.reference, i.receivedAt, i.name, i.phone, i.email, i.classCode, i.status])].map(cells => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';
    });
    r.attachment('admissions.csv').type('text/csv; charset=utf-8').send(csv);
  });
}
