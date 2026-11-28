/**
 * Google reCAPTCHA v3 on the public forms: sign in, create account, forgot
 * password, the publisher and shop applications, and the contact form. It is
 * invisible: the browser gets a token for the action, sends it in the
 * `X-Captcha-Token` header, and we ask Google how human the visitor looked.
 *
 * Keys are Admin → Settings → Spam protection (`recaptcha.siteKey`,
 * `recaptcha.secretKey` encrypted, `recaptcha.minScore`) or RECAPTCHA_* in
 * .env. It is on only when both keys are saved AND the switch
 * (`recaptcha.enabled`) is on; the admin turns the switch on only after the
 * keys pass a live test, because a wrong site key would otherwise lock
 * everyone, staff included, out of the sign-in form. RECAPTCHA_DISABLED=1 in
 * .env forces it off if that ever happens anyway.
 * If Google cannot be reached we let the request through: a Google outage
 * must not lock people out of the site.
 */
import type { NextFunction, Request, Response } from 'express';
import { getSetting } from './settings.js';
import { recordSuspiciousActivity } from './bot-blocker.js';

const VERIFY_URL = () => process.env.RECAPTCHA_VERIFY_URL ?? 'https://www.google.com/recaptcha/api/siteverify';

export interface CaptchaConfig { siteKey: string; secretKey: string; minScore: number; enabled: boolean }

export async function getCaptchaConfig(): Promise<CaptchaConfig> {
  const [site, secret, min, on] = await Promise.all([getSetting<string>('recaptcha.siteKey'), getSetting<string>('recaptcha.secretKey'), getSetting<unknown>('recaptcha.minScore'), getSetting<unknown>('recaptcha.enabled')]);
  const forcedOff = ['1', 'true', 'yes'].includes(String(process.env.RECAPTCHA_DISABLED ?? '').toLowerCase());
  // Keys given in .env count as switched on; keys saved in the admin need the switch.
  const switchedOn = on === true || on === 'true' || (on == null && Boolean(process.env.RECAPTCHA_SITE_KEY && process.env.RECAPTCHA_SECRET_KEY));
  const siteKey = String(site || process.env.RECAPTCHA_SITE_KEY || '').trim();
  const secretKey = String(secret || process.env.RECAPTCHA_SECRET_KEY || '').trim();
  const n = Number(min);
  return { siteKey, secretKey, minScore: Number.isFinite(n) && n > 0 && n <= 1 ? n : 0.5, enabled: Boolean(siteKey && secretKey) && switchedOn && !forcedOff };
}

export interface CaptchaVerdict { reached: boolean; success: boolean; score: number | null; action: string | null; hostname: string | null; errors: string[] }

/** Ask Google about a token. `reached: false` means Google could not be asked at all. */
export async function verifyCaptchaToken(secretKey: string, token: string, ip?: string | null): Promise<CaptchaVerdict> {
  try {
    const body = new URLSearchParams({ secret: secretKey, response: token });
    if (ip) body.set('remoteip', ip);
    const r = await fetch(VERIFY_URL(), { method: 'POST', body, signal: AbortSignal.timeout(8_000) });
    const j = (await r.json()) as Record<string, unknown>;
    return {
      reached: true, success: j.success === true, score: typeof j.score === 'number' ? j.score : null, action: typeof j.action === 'string' ? j.action : null,
      hostname: typeof j.hostname === 'string' ? j.hostname : null, errors: Array.isArray(j['error-codes']) ? (j['error-codes'] as unknown[]).map(String) : [],
    };
  } catch {
    return { reached: false, success: false, score: null, action: null, hostname: null, errors: ['unreachable'] };
  }
}

const REFUSED = 'We could not confirm you are not a robot. Reload the page and try again; if it keeps happening, write to support@comicbistro.com.';

/** Guard one form. Does nothing while reCAPTCHA is not set up. */
export function requireCaptcha(action: string) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const cfg = await getCaptchaConfig();
      if (!cfg.enabled) { next(); return; }
      const token = String(req.get('x-captcha-token') ?? '').trim();
      const meta = { path: req.originalUrl, userAgent: req.get('user-agent') ?? undefined };
      if (!token) {
        void recordSuspiciousActivity(req.ip ?? '', `Form posted without reCAPTCHA (${action})`, meta);
        res.status(400).json({ error: REFUSED, code: 'captcha_missing' }); return;
      }
      const v = await verifyCaptchaToken(cfg.secretKey, token, req.ip);
      if (!v.reached) { console.warn('[recaptcha] Google unreachable; letting the request through'); next(); return; }
      // A wrong secret is our mistake, not the visitor's: do not lock the site over it.
      if (v.errors.includes('invalid-input-secret') || v.errors.includes('missing-input-secret')) { console.error('[recaptcha] the secret key is wrong; fix it in Admin → Settings → Spam protection'); next(); return; }
      const lowScore = v.score !== null && v.score < cfg.minScore;
      const wrongAction = v.action !== null && v.action !== action;
      if (!v.success || lowScore || wrongAction) {
        void recordSuspiciousActivity(req.ip ?? '', `reCAPTCHA refused (${action}${v.score !== null ? `, score ${v.score}` : ''}${v.errors.length ? `, ${v.errors.join(',')}` : ''})`, meta);
        res.status(400).json({ error: REFUSED, code: 'captcha_failed' }); return;
      }
      next();
    } catch (e) { next(e); }
  };
}
