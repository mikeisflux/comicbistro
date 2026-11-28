import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db.js';
import { HttpError } from '../../middleware/error.js';
import { isR2Enabled, r2Test } from '../../lib/r2.js';
import { testDivinity, testEasypost, testRecaptcha, testSendgrid } from '../../lib/connection-tests.js';
import {
  deleteSetting,
  invalidateSettingsCache,
  listAllSettings,
  setSetting,
  SECRET_KEYS,
} from '../../lib/settings.js';

const router = Router();

// ---- Test the saved keys: email, card payments, shipping (lib/connection-tests.ts) ----
router.post('/test/:service', async (req, res) => {
  const body = z.object({ sendTo: z.string().trim().email().optional(), token: z.string().max(4000).optional() }).parse(req.body ?? {});
  const service = String(req.params.service);
  const result = service === 'email' ? await testSendgrid({ sendTo: body.sendTo ?? null })
    : service === 'payments' ? await testDivinity()
    : service === 'shipping' ? await testEasypost()
    : service === 'captcha' ? await testRecaptcha({ token: body.token ?? null, host: req.hostname })
    : null;
  if (!result) throw new HttpError(404, 'Nothing to test by that name');
  // Always 200: a failed check is a result to show, not a request that failed.
  res.json(result);
});

// ---- R2 object storage ----
router.post('/r2/test', async (_req, res) => {
  const result = await r2Test();
  // `error` is the field the admin client reads on a non-2xx; without it the
  // real reason gets swallowed and shown as a generic "Request failed".
  res.status(result.ok ? 200 : 400).json({ ...result, error: result.ok ? undefined : result.message });
});

/** How many files live on R2 vs. local disk (the status line under Test connection). */
router.get('/r2/status', async (_req, res) => {
  const [local, remote] = await Promise.all([
    prisma.mediaFile.count({
      where: { url: { startsWith: '/uploads/' }, NOT: { tags: { has: 'missing-file' } } },
    }),
    prisma.mediaFile.count({ where: { url: { startsWith: 'http' } } }),
  ]);
  res.json({ enabled: await isR2Enabled(), local, remote });
});

// Our print costs and margins (costs.*) are for the owner login only — staff
// accounts share the rest of /admin but never see or change these, and no
// public route reads the settings table at all.
const ownerOnlyKey = (key: string) => key.startsWith('costs.');
const isOwner = (req: { session?: { role?: string } }) => req.session?.role === 'ADMIN';

router.get('/', async (req, res) => {
  const settings = await listAllSettings();
  if (!isOwner(req)) for (const k of Object.keys(settings)) if (ownerOnlyKey(k)) delete settings[k];
  res.json({ settings, secretKeys: [...SECRET_KEYS] });
});

const writeSchema = z.object({ key: z.string().min(1), value: z.any() });

router.put('/', async (req, res) => {
  const { key, value } = writeSchema.parse(req.body);
  if (ownerOnlyKey(key) && !isOwner(req)) throw new HttpError(403, 'Owner access required');
  // Ignore writes that try to mask (••••) a secret — those are the mask values
  // from list responses, not real credential updates.
  if (SECRET_KEYS.has(key) && typeof value === 'string' && /^[•]+/.test(value)) {
    return res.json({ ok: true, skipped: true });
  }
  await setSetting(key, value);
  res.json({ ok: true });
});

// Bulk update
const bulkSchema = z.object({ entries: z.array(z.object({ key: z.string(), value: z.any() })) });
router.put('/bulk', async (req, res) => {
  const { entries } = bulkSchema.parse(req.body);
  if (!isOwner(req) && entries.some((e) => ownerOnlyKey(e.key))) throw new HttpError(403, 'Owner access required');
  for (const e of entries) {
    if (SECRET_KEYS.has(e.key) && typeof e.value === 'string' && /^[•]+/.test(e.value)) continue;
    await setSetting(e.key, e.value);
  }
  res.json({ ok: true });
});

router.delete('/:key', async (req, res) => {
  await deleteSetting(req.params.key);
  res.json({ ok: true });
});

router.post('/refresh', async (_req, res) => {
  invalidateSettingsCache();
  res.json({ ok: true });
});


export default router;
