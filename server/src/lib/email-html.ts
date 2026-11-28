/**
 * The pieces every email is built from: the brand name, the public base
 * URL, escaping, the button and the wrapper.
 */
import { getSetting } from './settings.js';

export async function storeName(): Promise<string> {
  return (await getSetting<string>('store.name')) ?? 'Comic Bistro';
}

// Where the mascot in the sign-off loads from: the base URL as last read
// (every email reads it for its links before it is wrapped).
let lastBase = 'https://comicbistro.com';

export async function baseUrl(): Promise<string> {
  const u = (await getSetting<string>('store.publicUrl')) || process.env.PUBLIC_URL || 'https://comicbistro.com';
  lastBase = u.replace(/\/$/, '');
  return lastBase;
}

export function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] ?? c));
}

export const btn = (href: string, label: string) =>
  `<p style="margin:1.5rem 0"><a href="${href}" style="background:#C8871A;color:#1A1208;padding:.75rem 1.3rem;border-radius:6px;text-decoration:none;font-weight:700;display:inline-block">${label}</a></p>`;

export const wrap = (inner: string, name: string) =>
  `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:auto;color:#1a1a1a;line-height:1.5"><div style="background:#2A170B;border-bottom:3px solid #F2B23A;border-radius:8px 8px 0 0;padding:14px 18px;margin-bottom:18px"><img src="${lastBase}/brand/logo-small.png" width="210" alt="Comic Bistro" style="display:block;height:auto;border:0"></div>${inner}<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:2rem"><tr><td style="padding-right:10px"><img src="${lastBase}/brand/mascot-head.png" width="44" height="44" alt="" style="display:block;border-radius:50%;border:2px solid #F2B23A"></td><td style="color:#666;font-size:.9rem">— ${esc(name)}</td></tr></table></div>`;
