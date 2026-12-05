import { chunkLargeFile } from './chunked';
import { viewAsHeaders } from '../lib/view-as';
import { captchaActionFor, captchaToken } from '../lib/captcha';

const BASE = '/api';

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  // The public forms carry a reCAPTCHA token (lib/captcha.ts); '' when it is off.
  const action = init.method === 'POST' ? captchaActionFor(path) : null;
  const captcha = action ? await captchaToken(action) : '';
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(path.startsWith('/pod') ? viewAsHeaders() : {}),
      ...(captcha ? { 'X-Captcha-Token': captcha } : {}),
      ...(init.headers ?? {}),
    },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(res.status, body.error ?? 'Request failed', body.details ?? body);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

/** A multipart POST (files + fields); the browser sets the content type and boundary. */
async function requestForm<T>(path: string, form: FormData, onProgress?: (percent: number) => void): Promise<T> {
  // A large file goes up in parts first; the form then carries its id (see api/chunked.ts).
  try { form = await chunkLargeFile(form, onProgress); }
  catch (e) { throw new ApiError(0, e instanceof Error ? e.message : 'The upload failed.', null); }
  const res = await fetch(`${BASE}${path}`, { method: 'POST', credentials: 'include', headers: path.startsWith('/pod') ? viewAsHeaders() : {}, body: form });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new ApiError(res.status, body.error ?? 'Request failed', body.details ?? body);
  }
  return res.json();
}

export const api = {
  get: <T>(p: string) => request<T>(p),
  postForm: <T>(p: string, form: FormData, onProgress?: (percent: number) => void) => requestForm<T>(p, form, onProgress),
  post: <T>(p: string, body?: unknown) =>
    request<T>(p, { method: 'POST', body: body ? JSON.stringify(body) : undefined }),
  put: <T>(p: string, body?: unknown) =>
    request<T>(p, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(p: string, body?: unknown) =>
    request<T>(p, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),
  del: <T>(p: string) => request<T>(p, { method: 'DELETE' }),
};

export function formatMoney(cents: number): string {
  // Thousands separators: a bulk order reads $1,133.76, not $1133.76.
  const sign = cents < 0 ? '-' : '';
  return `${sign}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
