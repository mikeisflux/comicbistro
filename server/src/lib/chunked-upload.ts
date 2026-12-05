/**
 * Large files arrive in pieces.
 *
 * A single request carrying a few hundred megabytes dies on slow links,
 * proxy timeouts and CDN body limits, with nothing to resume. So the browser
 * cuts any file over a few megabytes into 8 MB parts and sends each as its
 * own short request (see web/src/api/chunked.ts): every part has its own
 * deadline and retries, a few travel at once, and a dropped connection costs
 * one part, not the whole file.
 *
 * Parts wait in a staging folder under a random id. The real upload route is
 * then called with that id in place of the file, and `withChunks` puts the
 * parts together and hands the route an ordinary `req.file`, so no upload
 * route needs to know how the bytes arrived.
 */
import express, { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { UPLOADS_DIR } from './storage.js';
import path from 'node:path';
import { z } from 'zod';
import { HttpError } from '../middleware/error.js';
import { MAX_UPLOAD_BYTES } from '../config.js';

export const CHUNK_BYTES = 8 * 1024 * 1024;
/** Without an account (the application form, the file checker) a file may be this big. */
export const ANON_MAX_BYTES = 400 * 1024 * 1024;
// Beside the uploads folder, on the same disk: /tmp is often small or held in memory.
const STAGING = path.resolve(process.env.CHUNK_STAGING_DIR ?? path.join(UPLOADS_DIR, '..', 'upload-staging'));
const STALE_MS = 24 * 60 * 60 * 1000;
const ID = /^[a-f0-9]{32}$/;

interface Meta { name: string; size: number; mime: string; chunks: number; owner: string | null; createdAt: number }

await fs.mkdir(STAGING, { recursive: true }).catch(() => undefined);

const dirOf = (id: string) => path.join(STAGING, id);
async function readMeta(id: string): Promise<Meta | null> {
  if (!ID.test(id)) return null;
  try { return JSON.parse(await fs.readFile(path.join(dirOf(id), 'meta.json'), 'utf8')) as Meta; } catch { return null; }
}
async function partsOf(id: string): Promise<number[]> {
  const names = await fs.readdir(dirOf(id)).catch(() => [] as string[]);
  return names.map((n) => /^(\d+)\.part$/.exec(n)?.[1]).filter((x): x is string => !!x).map(Number).sort((a, b) => a - b);
}
export async function dropStaged(id: string): Promise<void> {
  if (ID.test(id)) await fs.rm(dirOf(id), { recursive: true, force: true }).catch(() => undefined);
}
async function sweep(): Promise<void> {
  const now = Date.now();
  for (const d of await fs.readdir(STAGING).catch(() => [] as string[])) {
    const st = await fs.stat(path.join(STAGING, d)).catch(() => null);
    if (st && now - st.mtimeMs > STALE_MS) await fs.rm(path.join(STAGING, d), { recursive: true, force: true }).catch(() => undefined);
  }
}

/** The upload belongs to whoever started it: the same account, or (signed out) nobody else knows the id. */
function mayUse(meta: Meta, req: Request): boolean {
  return meta.owner === null || meta.owner === (req.session?.sub ?? null);
}

export const chunkedRouter = Router();
const limiter = rateLimit({ windowMs: 60_000, limit: 400, standardHeaders: true, legacyHeaders: false });
chunkedRouter.use(limiter);

chunkedRouter.post('/', async (req, res) => {
  const body = z.object({ name: z.string().trim().min(1).max(300), size: z.number().int().positive(), mime: z.string().max(120).default('application/octet-stream') }).parse(req.body);
  const max = req.session ? MAX_UPLOAD_BYTES : ANON_MAX_BYTES;
  if (body.size > max) throw new HttpError(413, `That file is ${Math.round(body.size / 1024 / 1024)} MB. The most we can take here is ${Math.round(max / 1024 / 1024)} MB.`);
  void sweep();
  const id = randomBytes(16).toString('hex');
  await fs.mkdir(dirOf(id), { recursive: true });
  const meta: Meta = { name: body.name, size: body.size, mime: body.mime, chunks: Math.max(1, Math.ceil(body.size / CHUNK_BYTES)), owner: req.session?.sub ?? null, createdAt: Date.now() };
  await fs.writeFile(path.join(dirOf(id), 'meta.json'), JSON.stringify(meta));
  res.status(201).json({ id, chunkBytes: CHUNK_BYTES, chunks: meta.chunks });
});

/** Which parts have arrived, so an interrupted upload carries on instead of starting over. */
chunkedRouter.get('/:id', async (req, res) => {
  const meta = await readMeta(String(req.params.id));
  if (!meta || !mayUse(meta, req)) throw new HttpError(404, 'Upload not found. Start it again.');
  res.json({ chunks: meta.chunks, received: await partsOf(String(req.params.id)) });
});

chunkedRouter.put('/:id/:index', express.raw({ type: () => true, limit: CHUNK_BYTES + 1024 }), async (req, res) => {
  const id = String(req.params.id);
  const meta = await readMeta(id);
  if (!meta || !mayUse(meta, req)) throw new HttpError(404, 'Upload not found. Start it again.');
  const index = Number(req.params.index);
  if (!Number.isInteger(index) || index < 0 || index >= meta.chunks) throw new HttpError(400, 'No such part.');
  const body = req.body as Buffer;
  const expected = index === meta.chunks - 1 ? meta.size - CHUNK_BYTES * (meta.chunks - 1) : CHUNK_BYTES;
  if (!Buffer.isBuffer(body) || body.length !== expected) throw new HttpError(400, 'That part arrived incomplete. It will be sent again.');
  // Written under another name first: a part is either whole or absent, and sending it twice is harmless.
  const tmp = path.join(dirOf(id), `${index}.${randomBytes(4).toString('hex')}.tmp`);
  await fs.writeFile(tmp, body);
  await fs.rename(tmp, path.join(dirOf(id), `${index}.part`));
  res.json({ ok: true, index });
});

chunkedRouter.delete('/:id', async (req, res) => {
  const meta = await readMeta(String(req.params.id));
  if (meta && mayUse(meta, req)) await dropStaged(String(req.params.id));
  res.json({ ok: true });
});

/** Put the parts together at `dest`. Throws a message for the person if any part is missing. */
async function assemble(id: string, meta: Meta, dest: string): Promise<void> {
  const have = await partsOf(id);
  if (have.length !== meta.chunks) throw new HttpError(400, 'The upload did not finish: some of the file never arrived. Please upload it again.');
  const out = createWriteStream(dest);
  try {
    for (let i = 0; i < meta.chunks; i++) await pipeline(createReadStream(path.join(dirOf(id), `${i}.part`)), out, { end: false });
  } finally {
    await new Promise<void>((resolve) => out.end(() => resolve()));
  }
  const st = await fs.stat(dest);
  if (st.size !== meta.size) { await fs.unlink(dest).catch(() => undefined); throw new HttpError(400, 'The upload arrived damaged. Please upload it again.'); }
}

/**
 * Wraps a multer `single(field)` middleware so the route also accepts a file
 * that was sent in parts: the form then carries `chunkedUploadId` instead of
 * the file, and `req.file` is filled in from the staged parts exactly as
 * multer would have filled it. `maxBytes` is the route's own limit.
 */
export function withChunks(single: RequestHandler, opts: { field?: string; dir: string; filename: (originalName: string) => string; maxBytes: number }): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    single(req, res, (err?: unknown) => {
      if (err) return next(err);
      const id = typeof req.body?.chunkedUploadId === 'string' ? req.body.chunkedUploadId : '';
      if (req.file || !id) return next();
      void (async () => {
        const meta = await readMeta(id);
        if (!meta || !mayUse(meta, req)) throw new HttpError(400, 'We no longer have that upload. Please upload the file again.');
        if (meta.size > opts.maxBytes) { await dropStaged(id); throw new HttpError(413, `That file is over ${Math.round(opts.maxBytes / 1024 / 1024)} MB, the most this accepts.`); }
        await fs.mkdir(opts.dir, { recursive: true });
        const filename = opts.filename(meta.name);
        const dest = path.join(opts.dir, filename);
        await assemble(id, meta, dest);
        await dropStaged(id);
        req.file = { fieldname: opts.field ?? 'file', originalname: meta.name, encoding: '7bit', mimetype: meta.mime, size: meta.size, destination: opts.dir, filename, path: dest } as Express.Multer.File;
      })().then(() => next(), next);
    });
  };
}
