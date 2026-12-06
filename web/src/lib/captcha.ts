/**
 * Google reCAPTCHA v3, browser side. The site key comes from
 * /api/config/captcha (blank = off). The script loads the first time a
 * protected form is submitted, never on page load, and a token is fetched
 * per action. Any failure returns '' and the server decides what to do: a
 * blocked script must not make a form impossible to send by itself.
 */
type G = { ready: (fn: () => void) => void; execute: (key: string, o: { action: string }) => Promise<string> };

let siteKey: Promise<string> | null = null;
let script: Promise<G | null> | null = null;

/** The API paths that carry a token, and the action name each one reports. */
const ACTIONS: [RegExp, string][] = [
  [/^\/auth\/login$/, 'login'],
  [/^\/auth\/register$/, 'register'],
  [/^\/auth\/forgot-password$/, 'forgot_password'],
  [/^\/pod\/apply\/publisher$/, 'apply_publisher'],
  [/^\/pod\/apply\/retailer$/, 'apply_retailer'],
  [/^\/contact$/, 'contact'],
  [/^\/pod\/request-info$/, 'request_info'],
];

export function captchaActionFor(path: string): string | null {
  return ACTIONS.find(([re]) => re.test(path.split('?')[0]!))?.[1] ?? null;
}

function key(): Promise<string> {
  siteKey ??= fetch('/api/config/captcha', { credentials: 'include' }).then((r) => (r.ok ? r.json() : { siteKey: '' })).then((j: { siteKey?: string }) => j.siteKey ?? '').catch(() => '');
  return siteKey;
}

function load(k: string): Promise<G | null> {
  script ??= new Promise<G | null>((resolve) => {
    const s = document.createElement('script');
    s.src = `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(k)}`;
    s.async = true;
    s.onload = () => { const g = (window as unknown as { grecaptcha?: G }).grecaptcha; if (g) g.ready(() => resolve(g)); else resolve(null); };
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
    window.setTimeout(() => resolve(null), 10_000);
  });
  return script;
}

/** A token for this action, or '' when reCAPTCHA is off or could not run. `withKey` tests a key that is not saved yet. */
export async function captchaToken(action: string, withKey?: string): Promise<string> {
  try {
    const k = withKey ?? (await key());
    if (!k) return '';
    const g = await load(k);
    if (!g) return '';
    return await Promise.race([g.execute(k, { action }), new Promise<string>((r) => window.setTimeout(() => r(''), 8_000))]);
  } catch { return ''; }
}

/** After the keys change in the admin, forget what was cached. */
export function resetCaptcha(): void { siteKey = null; }
