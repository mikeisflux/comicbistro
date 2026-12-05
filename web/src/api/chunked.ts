/**
 * Sends a large file to the server in 8 MB parts.
 *
 * One long request for a big file fails on slow links and proxy timeouts and
 * cannot be resumed. Parts are small enough to finish in seconds, three go
 * at once, and each has its own deadline and retries, so a dropped
 * connection costs one part. The server keeps the parts under an id; the
 * real upload request then carries that id instead of the file
 * (`api.postForm` does this by itself for any file over the threshold).
 */
const BASE = '/api';
export const CHUNK_THRESHOLD = 6 * 1024 * 1024;
const CONCURRENCY = 3;
const PART_TIMEOUT_MS = 120_000;
const MAX_TRIES = 6;

export class UploadError extends Error {}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function sendPart(id: string, index: number, blob: Blob): Promise<void> {
  let last = 'The connection dropped.';
  for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), PART_TIMEOUT_MS);
    try {
      const res = await fetch(`${BASE}/uploads/chunked/${id}/${index}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream' }, body: blob, signal: ctl.signal });
      if (res.ok) return;
      const body = await res.json().catch(() => ({} as { error?: string }));
      last = body.error ?? `The server answered ${res.status}.`;
      // Gone or refused for good: trying again will not help.
      if (res.status === 404 || res.status === 413 || res.status === 401 || res.status === 403) throw new UploadError(last);
    } catch (e) {
      if (e instanceof UploadError) throw e;
      last = ctl.signal.aborted ? 'A part of the file took too long to send.' : 'The connection dropped.';
    } finally { clearTimeout(timer); }
    await wait(Math.min(15_000, 800 * 2 ** (attempt - 1)));
  }
  throw new UploadError(`${last} The upload stopped after several tries. Check your connection and upload the file again.`);
}

/** Uploads `file` in parts and returns the id the server keeps it under. */
export async function uploadInChunks(file: File, onProgress?: (percent: number) => void): Promise<string> {
  const start = await fetch(`${BASE}/uploads/chunked`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name, size: file.size, mime: file.type || 'application/octet-stream' }) });
  if (!start.ok) { const b = await start.json().catch(() => ({} as { error?: string })); throw new UploadError(b.error ?? 'The upload could not start. Please try again.'); }
  const { id, chunkBytes, chunks } = (await start.json()) as { id: string; chunkBytes: number; chunks: number };
  let next = 0; let done = 0;
  onProgress?.(0);
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= chunks) return;
      await sendPart(id, i, file.slice(i * chunkBytes, Math.min(file.size, (i + 1) * chunkBytes)));
      done++;
      onProgress?.(Math.round((done / chunks) * 100));
    }
  };
  try { await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chunks) }, worker)); }
  catch (e) { void fetch(`${BASE}/uploads/chunked/${id}`, { method: 'DELETE', credentials: 'include' }).catch(() => undefined); throw e; }
  return id;
}

/**
 * Makes a form safe to post: a single large file in it is uploaded in parts
 * first and replaced by its id. Small files, and forms with several files,
 * go as they are.
 */
export async function chunkLargeFile(form: FormData, onProgress?: (percent: number) => void): Promise<FormData> {
  const files = [...form.entries()].filter((e): e is [string, File] => e[1] instanceof File);
  if (files.length !== 1 || files[0]![1].size <= CHUNK_THRESHOLD) return form;
  const [field, file] = files[0]!;
  const id = await uploadInChunks(file, onProgress);
  const out = new FormData();
  for (const [k, v] of form.entries()) if (k !== field) out.append(k, v);
  out.append('chunkedUploadId', id);
  return out;
}
