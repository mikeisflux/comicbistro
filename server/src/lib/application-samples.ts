/**
 * The comic a publisher uploads with their application, for the jury.
 *
 * It is an unpublished book sent by someone with no account, so it is kept
 * out of the public uploads folder altogether: a private directory beside
 * it, read back only through the staff route. The upload happens before the
 * form is sent (it can be large), so a file waits in `pending/` under a
 * random id until its application arrives and claims it; anything nobody
 * claims is swept after two days.
 */
import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { UPLOADS_DIR } from './storage.js';

const run = promisify(execFile);

export const SAMPLE_MAX_BYTES = 400 * 1024 * 1024;
export const SAMPLES_DIR = path.resolve(process.env.APPLICATION_SAMPLES_DIR ?? path.join(UPLOADS_DIR, '..', 'application-samples'));
export const SAMPLES_PENDING = path.join(SAMPLES_DIR, 'pending');
const ID = /^[a-f0-9]{32}$/;
const SWEEP_AFTER_MS = 48 * 60 * 60 * 1000;

export async function ensureSampleDirs(): Promise<void> {
  await fs.mkdir(SAMPLES_PENDING, { recursive: true });
}

/** Is it really a PDF, and how many pages? Throws a message for the applicant if not. */
export async function inspectSample(file: string): Promise<{ pages: number | null }> {
  const fh = await fs.open(file, 'r');
  try {
    const head = Buffer.alloc(1024);
    await fh.read(head, 0, 1024, 0);
    if (!head.toString('latin1').includes('%PDF-')) throw new Error('That file is not a PDF. Export the comic as a PDF and upload that.');
  } finally { await fh.close(); }
  try {
    const { stdout } = await run('pdfinfo', [file], { timeout: 30_000 });
    const pages = Number(/^Pages:\s+(\d+)/m.exec(stdout)?.[1]);
    return { pages: Number.isFinite(pages) && pages > 0 ? pages : null };
  } catch (e: any) {
    // pdfinfo missing on this machine: accept the file on its header alone.
    if (e?.code === 'ENOENT') return { pages: null };
    throw new Error('We could not open that PDF. It may be damaged or password-protected. Export it again without a password and upload that.');
  }
}

export const pendingPath = (id: string) => path.join(SAMPLES_PENDING, `${id}.pdf`);
export const samplePath = (applicationId: string) => path.join(SAMPLES_DIR, `${applicationId.replace(/[^a-zA-Z0-9_-]/g, '')}.pdf`);

/** Does an uploaded file with this id exist and wait to be claimed? */
export async function pendingSample(id: string): Promise<{ size: number } | null> {
  if (!ID.test(id)) return null;
  const st = await fs.stat(pendingPath(id)).catch(() => null);
  return st?.isFile() ? { size: st.size } : null;
}

/** The application has been created: the waiting file becomes its sample. */
export async function claimSample(id: string, applicationId: string): Promise<void> {
  await fs.rename(pendingPath(id), samplePath(applicationId));
}

export async function deleteSample(applicationId: string): Promise<void> {
  await fs.unlink(samplePath(applicationId)).catch(() => undefined);
}

export async function sweepPendingSamples(): Promise<void> {
  const now = Date.now();
  for (const f of await fs.readdir(SAMPLES_PENDING).catch(() => [] as string[])) {
    const p = path.join(SAMPLES_PENDING, f);
    const st = await fs.stat(p).catch(() => null);
    if (st && now - st.mtimeMs > SWEEP_AFTER_MS) await fs.unlink(p).catch(() => undefined);
  }
}

/** A file name that is safe to hand back in a download header. */
export function safeSampleName(name: string | null | undefined, fallback: string): string {
  const base = (name ?? '').replace(/[^\w .()\-]+/g, '_').replace(/^\.+/, '').slice(0, 120).trim();
  const n = base || fallback;
  return /\.pdf$/i.test(n) ? n : `${n}.pdf`;
}
