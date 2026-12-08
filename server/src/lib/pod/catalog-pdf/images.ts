/**
 * Pictures for the catalog PDF. The PDF engine takes JPEG and PNG; covers are
 * also uploaded as WebP, so those are decoded and re-encoded as JPEG here
 * (pure JavaScript and WebAssembly: nothing to compile on the server).
 * Anything that cannot be read comes back as null and the page draws a
 * titled placeholder instead: one bad file never stops an export.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { UPLOADS_DIR, isRemoteUrl, refreshUrl } from '../../storage.js';

const require = createRequire(import.meta.url);
type Decoder = (data: ArrayBuffer) => Promise<{ data: Uint8ClampedArray; width: number; height: number }>;
let webp: Promise<Decoder> | null = null;

function webpDecoder(): Promise<Decoder> {
  webp ??= (async () => {
    const mod = (await import('@jsquash/webp/decode.js')) as unknown as { init: (m: unknown) => Promise<unknown>; default: Decoder };
    const wasm = (globalThis as unknown as { WebAssembly: { compile: (b: Buffer) => Promise<unknown> } }).WebAssembly;
    await mod.init(await wasm.compile(await fs.readFile(require.resolve('@jsquash/webp/codec/dec/webp_dec.wasm'))));
    return mod.default;
  })();
  return webp;
}

async function bytesOf(url: string): Promise<Buffer | null> {
  if (isRemoteUrl(url)) {
    const r = await fetch(await refreshUrl(url), { signal: AbortSignal.timeout(30_000) });
    return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
  }
  const clean = decodeURIComponent(url.split('?')[0]!);
  if (!clean.startsWith('/uploads/')) return null;
  const file = path.resolve(UPLOADS_DIR, clean.slice('/uploads/'.length));
  if (!file.startsWith(path.resolve(UPLOADS_DIR))) return null;
  return fs.readFile(file);
}

const isJpeg = (b: Buffer) => b[0] === 0xff && b[1] === 0xd8;
const isPng = (b: Buffer) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
const isWebp = (b: Buffer) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
/** The PDF engine cannot read interlaced PNG. */
const interlacedPng = (b: Buffer) => isPng(b) && b[28] === 1;

/** A picture the PDF engine can place, or null when it cannot be had. */
export async function loadPicture(url: string | null | undefined): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const raw = await bytesOf(url);
    if (!raw || raw.length < 32) return null;
    if (isJpeg(raw)) return raw;
    if (isPng(raw)) return interlacedPng(raw) ? null : raw;
    if (isWebp(raw)) {
      const img = await (await webpDecoder())(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
      // Flatten any transparency onto white, as paper would show it.
      const px = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
      for (let i = 0; i < px.length; i += 4) { const a = px[i + 3]!; if (a < 255) { px[i] = (px[i]! * a + 255 * (255 - a)) / 255; px[i + 1] = (px[i + 1]! * a + 255 * (255 - a)) / 255; px[i + 2] = (px[i + 2]! * a + 255 * (255 - a)) / 255; px[i + 3] = 255; } }
      const jpeg = require('jpeg-js') as { encode: (i: { data: Buffer; width: number; height: number }, q: number) => { data: Buffer } };
      return jpeg.encode({ data: px, width: img.width, height: img.height }, 90).data;
    }
    return null;
  } catch { return null; }
}
