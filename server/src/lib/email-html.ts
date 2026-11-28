/**
 * The pieces every email is built from: the brand name, the public base
 * URL, escaping, the button and the wrapper.
 */
import { getSetting } from './settings.js';

export async function storeName(): Promise<string> {
  return (await getSetting<string>('store.name')) ?? 'Comic Bistro';
}

export async function baseUrl(): Promise<string> {
  const u = (await getSetting<string>('store.publicUrl')) || process.env.PUBLIC_URL || 'https://comicbistro.com';
  return u.replace(/\/$/, '');
}

export function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] ?? c));
}

export const btn = (href: string, label: string) =>
  `<p style="margin:1.5rem 0"><a href="${href}" style="background:#C8871A;color:#1A1208;padding:.75rem 1.3rem;border-radius:6px;text-decoration:none;font-weight:700;display:inline-block">${label}</a></p>`;

export const wrap = (inner: string, name: string) =>
  `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:auto;color:#1a1a1a;line-height:1.5">${inner}<p style="margin-top:2rem;color:#666;font-size:.9rem">— ${esc(name)}</p></div>`;
