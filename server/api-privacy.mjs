import { z } from 'zod';
import { fail, token, digest } from './api-store.mjs';
import { audit, checkRev, idSchema, parse, roleGate, txt } from './api-content.mjs';
const DAY = 86400000,
  base = '/admin/privacy-requests';
const defaults = {
  admissions: 180,
  contact: 90
};
const all = s => Object.values(s.privacyCases || {});
const office = q => roleGate(q.staff, 'super', 'admission');
const retention = s => s.settings.retentionDays || defaults;
const policy = s => ({
  days: retention(s),
  rev: s.settings.retentionRev || 1
});
const stamp = n => new Date(n).toISOString();
function findRecord(s, c) {
  const box = s.inbox[c.kind];
  return c.recordId && Object.hasOwn(box, c.recordId) ? box[c.recordId] : null;
}
function dueAt(s, row) {
  if (!row || row.status !== 'archived' || !row.archivedAt) return null;
  const days = retention(s)[row.kind];
  if (!Number.isInteger(days) || days < 1 || days > 3650) return null;
  const start = Date.parse(row.archivedAt);
  return Number.isFinite(start) ? start + days * DAY : null;
}
function dto(s, c) {
  const row = findRecord(s, c),
    due = dueAt(s, row);
  return {
    ...c,
    hold: !!row?.legalHold,
    ...(due !== null ? {
      purgeAt: stamp(due)
    } : {})
  };
}
export function registerPrivacy(router, {
  read,
  mutate,
  fresh,
  opt
}) {
  router.get(base, async (q, r) => {
    office(q);
    const {
      page
    } = parse(z.object({
      page: z.coerce.number().int().min(1).max(100000).default(1)
    }).strict(), q.query);
    r.json(await read(q, s => {
      const items = all(s).filter(c => q.staff.role === 'super' || c.requestedBy === q.staff.uid).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
      return {
        items: items.slice((page - 1) * 100, page * 100).map(c => dto(s, c)),
        total: items.length,
        page
      };
    }));
  });
  router.get(base + '/policy', async (q, r) => r.json(await read(q, s => {
    roleGate(q.staff, 'super');
    return policy(s);
  })));
  router.patch(base + '/policy', async (q, r) => {
    const b = parse(z.object({
      expectedRev: z.number().int().positive(),
      admissions: z.number().int().min(1).max(3650),
      contact: z.number().int().min(1).max(3650),
      reason: txt(200, 1)
    }).strict(), q.body);
    r.json(await mutate(q, (s, n) => {
      roleGate(q.staff, 'super');
      fresh(q, n);
      checkRev(s.settings.retentionRev || 1, b.expectedRev);
      s.settings.retentionDays = {
        admissions: b.admissions,
        contact: b.contact
      };
      s.settings.retentionRev = b.expectedRev + 1;
      audit(s, q.staff, 'privacy.policy', 'retention', n, {
        policyRev: s.settings.retentionRev
      });
      return policy(s);
    }));
  });
  router.post(base, async (q, r) => {
    const b = parse(z.object({
      kind: z.enum(['admissions', 'contact']),
      recordId: idSchema,
      reason: txt(200, 1)
    }).strict(), q.body);
    r.status(201).json(await mutate(q, (s, n) => {
      office(q);
      if (!findRecord(s, b)) fail(404, 'NOT_FOUND', 'Office record not found.');
      if (all(s).some(c => c.kind === b.kind && c.recordId === b.recordId && ['requested', 'approved'].includes(c.status))) fail(409, 'CASE_OPEN', 'A privacy request is already open for this record.');
      const c = {
        id: token(16),
        ...b,
        requestedBy: q.staff.uid,
        openedAt: stamp(n),
        updatedAt: stamp(n),
        status: 'requested',
        rev: 1
      };
      (s.privacyCases ??= {})[c.id] = c;
      audit(s, q.staff, 'privacy.request', c.id, n);
      return {
        item: dto(s, c)
      };
    }));
  });
  router.post(base + '/:id/resolve', async (q, r) => {
    const b = parse(z.object({
      expectedRev: z.number().int().positive(),
      action: z.enum(['hold', 'release-hold', 'approve', 'deny']),
      reason: txt(200, 1)
    }).strict(), q.body);
    r.json(await mutate(q, (s, n) => {
      roleGate(q.staff, 'super');
      fresh(q, n);
      const c = s.privacyCases && Object.hasOwn(s.privacyCases, q.params.id) && s.privacyCases[q.params.id];
      if (!c) fail(404, 'NOT_FOUND', 'Case not found.');
      checkRev(c.rev, b.expectedRev);
      const row = findRecord(s, c);
      if (!row || c.status === 'purged') fail(409, 'CASE_CLOSED', 'This case is closed.');
      if (b.action === 'hold' || b.action === 'release-hold') {
        const on = b.action === 'hold';
        if (!!row.legalHold === on) fail(409, 'NO_CHANGE', 'Hold state has already changed.');
        row.legalHold = on;
        row.rev++;
      } else if (b.action === 'approve') {
        if (c.status !== 'requested' || row.status !== 'archived' || !row.archivedAt) fail(409, 'ARCHIVE_REQUIRED', 'Archive the office record before approving erasure.');
        c.status = 'approved';
        c.approvedArchiveAt = row.archivedAt;
        c.approvedGeneration = row.archiveGeneration || 0;
      } else {
        if (!['requested', 'approved'].includes(c.status)) fail(409, 'CASE_CLOSED', 'This case is closed.');
        c.status = 'denied';
      }
      c.rev++;
      c.updatedAt = stamp(n);
      c.resolvedBy = q.staff.uid;
      c.lastReason = b.reason;
      audit(s, q.staff, 'privacy.' + b.action, c.id, n);
      return {
        item: dto(s, c)
      };
    }));
  });
  router.post(base + '/purge', async (q, r) => {
    parse(z.object({
      reason: txt(200, 1)
    }).strict(), q.body);
    r.json(await mutate(q, (s, n) => {
      roleGate(q.staff, 'super');
      fresh(q, n);
      if (opt.production && !s.settings.retentionDays) fail(503, 'POLICY_REQUIRED', 'A super administrator must confirm the retention policy first.');
      let purged = 0,
        held = 0,
        remaining = 0;
      const ordered = all(s).filter(c => c.status === 'approved').sort((a, b) => a.openedAt.localeCompare(b.openedAt) || a.id.localeCompare(b.id));
      for (const c of ordered) {
        const row = findRecord(s, c),
          due = dueAt(s, row);
        if (due === null || due > n || row.archivedAt !== c.approvedArchiveAt || (row.archiveGeneration || 0) !== c.approvedGeneration) continue;
        if (row.legalHold) {
          held++;
          continue;
        }
        if (purged >= 25) {
          remaining++;
          continue;
        }
        // Commit the cascade with the tombstone. Old approval is never reused after
        // a reopen/archive cycle. The digest supports restore reconciliation without PII.
        const recordDigest = digest(s.digestKey, `${c.kind}:${row.id}`);
        delete s.inbox[c.kind][row.id];
        for (const [key, receipt] of Object.entries(s.receipts)) if (receipt.reference === row.reference) {
          delete s.limits[receipt.bodyKey];
          delete s.receipts[key];
        }
        for (const linked of all(s)) if (linked.kind === c.kind && linked.recordId === row.id) {
          for (const k of ['recordId', 'reason', 'lastReason', 'approvedArchiveAt', 'approvedGeneration']) delete linked[k];
          Object.assign(linked, {
            status: 'purged',
            recordDigest,
            purgedAt: stamp(n),
            updatedAt: stamp(n),
            rev: linked.rev + 1
          });
        }
        audit(s, q.staff, 'privacy.purged', c.id, n);
        purged++;
      }
      audit(s, q.staff, 'privacy.purge-batch', 'privacy', n, {
        rowCount: purged,
        held,
        remaining
      });
      return {
        purged,
        held,
        remaining
      };
    }));
  });
}
