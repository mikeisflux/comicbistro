/**
 * "Test connection" for the keys staff paste into Admin → Settings: email
 * (SendGrid), card payments (Divinity) and shipping (EasyPost). Each test
 * makes a real, harmless call with the saved key and reports, step by step,
 * what worked and what to fix. Nothing here charges a card or buys a label;
 * the email test sends one message, and only when asked to.
 *
 * A check is `ok`, `warn` (works, but something is worth fixing) or `fail`.
 * The result is `ok` only when no check failed.
 */
import { getSendgridConfig, getSetting } from './settings.js';
import { readDivinityConfig } from './payments/divinity/client.js';
import { sendEmail } from './sendgrid.js';
import { wrap, storeName } from './email-html.js';
import { getCaptchaConfig, verifyCaptchaToken } from './recaptcha.js';

export interface Check { label: string; status: 'ok' | 'warn' | 'fail'; detail: string }
export interface TestResult { ok: boolean; summary: string; checks: Check[] }

const finish = (checks: Check[], good: string): TestResult => {
  const failed = checks.filter((c) => c.status === 'fail');
  const warned = checks.filter((c) => c.status === 'warn');
  return { ok: failed.length === 0, checks, summary: failed.length ? failed[0]!.detail : warned.length ? `${good} ${warned.length} thing${warned.length === 1 ? '' : 's'} to look at below.` : good };
};

async function call(url: string, init: RequestInit): Promise<{ status: number; body: any; text: string; error?: string }> {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    const text = await r.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { status: r.status, body, text };
  } catch (e: any) {
    return { status: 0, body: null, text: '', error: e?.name === 'TimeoutError' ? 'timed out after 15 seconds' : (e?.cause?.code ?? e?.message ?? 'network error') };
  }
}

// ---------------------------------------------------------------------------
// Email: SendGrid
// ---------------------------------------------------------------------------

const SENDGRID = () => (process.env.SENDGRID_API_URL ?? 'https://api.sendgrid.com').replace(/\/$/, '');

export async function testSendgrid(opts: { sendTo?: string | null } = {}): Promise<TestResult> {
  const cfg = await getSendgridConfig();
  const checks: Check[] = [];
  if (!cfg.apiKey) return finish([{ label: 'API key', status: 'fail', detail: 'No SendGrid API key is saved. Paste it above and save, then test again.' }], '');
  const headers = { Authorization: `Bearer ${cfg.apiKey}` };

  const scopes = await call(`${SENDGRID()}/v3/scopes`, { headers });
  if (scopes.status === 0) return finish([{ label: 'API key', status: 'fail', detail: `SendGrid could not be reached (${scopes.error}). This is a network problem on the server, not the key.` }], '');
  if (scopes.status === 401 || scopes.status === 403) return finish([{ label: 'API key', status: 'fail', detail: 'SendGrid rejected the API key. It is wrong, deleted or revoked: create a new key in SendGrid (Settings → API Keys) and paste it here.' }], '');
  if (scopes.status >= 400) return finish([{ label: 'API key', status: 'fail', detail: `SendGrid answered ${scopes.status}: ${scopes.text.slice(0, 160)}` }], '');
  const list: string[] = Array.isArray(scopes.body?.scopes) ? scopes.body.scopes : [];
  checks.push({ label: 'API key', status: 'ok', detail: 'SendGrid accepted the key.' });
  checks.push(list.includes('mail.send')
    ? { label: 'Permission to send', status: 'ok', detail: 'The key is allowed to send mail.' }
    : { label: 'Permission to send', status: 'fail', detail: 'The key is valid but is not allowed to send mail. In SendGrid, edit the key and give it "Mail Send" access (or Full Access).' });

  // The from address must belong to a domain or sender SendGrid has verified, or every send is refused.
  if (!cfg.fromEmail) {
    checks.push({ label: 'From address', status: 'fail', detail: 'No "From email" is saved. Set it above (for example support@comicbistro.com).' });
  } else {
    const domain = cfg.fromEmail.split('@')[1]?.toLowerCase() ?? '';
    const [domains, senders] = await Promise.all([
      call(`${SENDGRID()}/v3/whitelabel/domains?limit=100`, { headers }),
      call(`${SENDGRID()}/v3/verified_senders?limit=100`, { headers }),
    ]);
    const domainOk = Array.isArray(domains.body) && domains.body.some((d: any) => d?.valid && typeof d.domain === 'string' && (domain === d.domain.toLowerCase() || domain.endsWith(`.${d.domain.toLowerCase()}`)));
    const senderOk = Array.isArray(senders.body?.results) && senders.body.results.some((s: any) => s?.verified && String(s.from_email ?? '').toLowerCase() === cfg.fromEmail.toLowerCase());
    if (domainOk) checks.push({ label: 'From address', status: 'ok', detail: `${cfg.fromEmail}: the domain ${domain} is authenticated in SendGrid.` });
    else if (senderOk) checks.push({ label: 'From address', status: 'warn', detail: `${cfg.fromEmail} is a verified single sender, so mail will send. Authenticating the whole domain in SendGrid gets better inbox placement.` });
    else if (domains.status === 200 || senders.status === 200) checks.push({ label: 'From address', status: 'fail', detail: `${cfg.fromEmail} is not verified in SendGrid, so sends will be refused. Authenticate ${domain || 'the domain'} under SendGrid → Settings → Sender Authentication.` });
    else checks.push({ label: 'From address', status: 'warn', detail: `Could not check whether ${cfg.fromEmail} is verified (this key cannot read sender settings). Send a test email to be sure.` });
  }

  checks.push(cfg.webhookPublicKey
    ? { label: 'Delivery tracking', status: 'ok', detail: 'The Event Webhook verification key is saved. Whether SendGrid is posting events can only be seen after a real send.' }
    : { label: 'Delivery tracking', status: 'warn', detail: 'No Event Webhook verification key is saved, so delivered, opened and bounced are not recorded. Mail still sends.' });
  checks.push(cfg.inboundSecret
    ? { label: 'Incoming mail', status: 'ok', detail: 'The inbound secret is saved. Send an email to your receiving address to confirm it lands in the inbox.' }
    : { label: 'Incoming mail', status: 'warn', detail: 'No inbound secret is saved, so replies cannot arrive in the admin inbox. Sending is not affected.' });
  if (cfg.testMode) checks.push({ label: 'Test mode', status: 'warn', detail: 'Test mode is ON: the site logs emails instead of sending them. Turn it off above to send for real.' });

  if (opts.sendTo && !checks.some((c) => c.status === 'fail')) {
    if (cfg.testMode) {
      checks.push({ label: 'Test email', status: 'warn', detail: 'Not sent: test mode is on.' });
    } else {
      try {
        const name = await storeName();
        await sendEmail({ to: { email: opts.sendTo }, subject: `Test email from ${name}`, html: wrap(`<h2 style="margin:0 0 .5rem">It works</h2><p>This is a test from ${name}'s admin settings. If you are reading it, the site can send email.</p><p style="color:#666;font-size:.9rem">Sent ${new Date().toUTCString()}</p>`, name), tags: ['settings-test'], trackClicks: false });
        checks.push({ label: 'Test email', status: 'ok', detail: `SendGrid accepted a test email to ${opts.sendTo}. Check that inbox (and spam) in the next minute.` });
      } catch (e: any) {
        checks.push({ label: 'Test email', status: 'fail', detail: `SendGrid refused the test email: ${e?.message ?? e}` });
      }
    }
  }
  return finish(checks, opts.sendTo ? 'Email is working.' : 'The email key is valid.');
}

// ---------------------------------------------------------------------------
// Card payments: Divinity
// ---------------------------------------------------------------------------

export async function testDivinity(): Promise<TestResult> {
  const cfg = await readDivinityConfig();
  const checks: Check[] = [];
  if (!cfg.apiKey) checks.push({ label: 'API key', status: 'fail', detail: 'No Divinity API key is saved. Paste it above and save, then test again.' });
  if (!cfg.partnerId) checks.push({ label: 'Partner ID', status: 'fail', detail: 'No Partner ID is saved. Divinity needs it with every request.' });
  if (checks.length) return finish(checks, '');

  // Ask for a checkout session that cannot exist. Nothing is created or charged:
  // a "no such session" answer means the key and partner id were let through;
  // an authorization answer means they were not.
  const probe = `cb_settings_test_${Date.now()}`;
  const r = await call(`${cfg.baseUrl}?action=get-checkout-session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json', 'X-Partner-ID': cfg.partnerId },
    body: JSON.stringify({ sessionId: probe }),
  });
  const said = (typeof r.body?.error === 'string' ? r.body.error : typeof r.body?.message === 'string' ? r.body.message : typeof r.body?.error?.message === 'string' ? r.body.error.message : r.text).slice(0, 200);
  const authWords = /unauthori|forbidden|invalid (api )?key|api key|partner|credential|not allowed|permission|signature|token/i;
  const missingWords = /not found|no such|unknown session|does not exist|invalid session|session/i;

  if (r.status === 0) {
    checks.push({ label: 'Connection', status: 'fail', detail: `Divinity could not be reached at ${cfg.baseUrl} (${r.error}). Check the API URL, or try again in a minute.` });
  } else if ([502, 503, 504].includes(r.status) || /^\s*<(!doctype|html)/i.test(r.text)) {
    checks.push({ label: 'Connection', status: 'fail', detail: `Divinity's service is not answering right now (HTTP ${r.status}). This is on their side; the key was not checked. Try again shortly.` });
  } else if (r.status === 401 || r.status === 403 || (r.status >= 400 && authWords.test(said) && !/session/i.test(said))) {
    checks.push({ label: 'Connection', status: 'ok', detail: `Reached Divinity at ${cfg.baseUrl}.` });
    checks.push({ label: 'API key and Partner ID', status: 'fail', detail: `Divinity rejected the credentials${said ? `: "${said}"` : ''}. Check that the API key and Partner ID are the pair Divinity issued for Comic Bistro, with no missing characters.` });
  } else if (r.status === 404 && !r.body) {
    checks.push({ label: 'Connection', status: 'fail', detail: `Nothing answers at ${cfg.baseUrl} (HTTP 404). The API URL looks wrong; clear it to use the default.` });
  } else if (r.status === 404 || r.status === 400 || r.status === 422 || (r.status === 200 && r.body?.success === false) || missingWords.test(said)) {
    checks.push({ label: 'Connection', status: 'ok', detail: `Reached Divinity at ${cfg.baseUrl}.` });
    checks.push({ label: 'API key and Partner ID', status: 'ok', detail: `Divinity let the request through and answered about a made-up checkout session${said ? ` ("${said}")` : ''}, which it only does for credentials it accepts. Nothing was created or charged.` });
  } else if (r.status >= 200 && r.status < 300) {
    checks.push({ label: 'Connection', status: 'ok', detail: `Reached Divinity at ${cfg.baseUrl}.` });
    checks.push({ label: 'API key and Partner ID', status: 'ok', detail: 'Divinity accepted the request. Nothing was created or charged.' });
  } else {
    checks.push({ label: 'Connection', status: 'ok', detail: `Reached Divinity at ${cfg.baseUrl}.` });
    checks.push({ label: 'API key and Partner ID', status: 'warn', detail: `Divinity gave an answer this test does not recognize (HTTP ${r.status}${said ? `: "${said}"` : ''}). Pay a small real order to be sure.` });
  }

  checks.push(cfg.webhookSecret
    ? { label: 'Webhook secret', status: 'ok', detail: 'Saved. It can only be proven by a real payment: after one, the order should flip to paid within seconds even if the customer closes the page.' }
    : { label: 'Webhook secret', status: 'warn', detail: 'Not saved. Payments still work while the customer stays on the page, but a payment finished after they leave is not recorded until staff check. Add it and register the webhook URL with Divinity.' });
  return finish(checks, 'Card payments are connected.');
}

// ---------------------------------------------------------------------------
// Spam protection: Google reCAPTCHA
// ---------------------------------------------------------------------------

/** `token` is a real one the admin's browser just got with the saved site key; without it only the secret can be checked. */
export async function testRecaptcha(opts: { token?: string | null; host?: string | null } = {}): Promise<TestResult> {
  const cfg = await getCaptchaConfig();
  const checks: Check[] = [];
  if (!cfg.siteKey) checks.push({ label: 'Site key', status: 'fail', detail: 'No site key is saved. Paste the site key from the reCAPTCHA admin console and save.' });
  if (!cfg.secretKey) checks.push({ label: 'Secret key', status: 'fail', detail: 'No secret key is saved. Paste the secret key from the reCAPTCHA admin console and save.' });
  if (checks.length) return finish(checks, '');
  const v = await verifyCaptchaToken(cfg.secretKey, opts.token || 'settings-test-token');
  if (!v.reached) return finish([{ label: 'Connection', status: 'fail', detail: 'Google could not be reached from the server. While that lasts, forms are let through unchecked.' }], '');
  if (v.errors.includes('invalid-input-secret') || v.errors.includes('missing-input-secret')) {
    checks.push({ label: 'Secret key', status: 'fail', detail: 'Google rejected the secret key. Copy it again from the reCAPTCHA admin console (it is the second key, not the site key).' });
    return finish(checks, '');
  }
  checks.push({ label: 'Secret key', status: 'ok', detail: 'Google accepted the secret key.' });
  if (!opts.token) {
    checks.push({ label: 'Site key', status: 'warn', detail: 'Your browser could not get a token with the site key, so it was not checked. Either the site key is wrong, it is not a v3 key, or this domain is not on the key\'s list in the reCAPTCHA console.' });
  } else if (v.success) {
    checks.push({ label: 'Site key', status: 'ok', detail: `The site key and secret key match${v.hostname ? ` and the key allows ${v.hostname}` : ''}.` });
    if (v.score === null) checks.push({ label: 'Key type', status: 'fail', detail: 'These are reCAPTCHA v2 keys. This site uses v3 (invisible, score based): create a v3 key in the reCAPTCHA console.' });
    else checks.push(v.score >= cfg.minScore
      ? { label: 'Score', status: 'ok', detail: `Google scored this visit ${v.score.toFixed(1)} out of 1.0; the site lets through ${cfg.minScore} and above.` }
      : { label: 'Score', status: 'warn', detail: `Google scored this visit ${v.score.toFixed(1)}, below your minimum of ${cfg.minScore}. A real person scoring this low would be turned away: consider lowering the minimum.` });
    if (v.hostname && opts.host && v.hostname !== opts.host && !opts.host.endsWith(`.${v.hostname}`)) checks.push({ label: 'Domain', status: 'warn', detail: `The token was issued for ${v.hostname}, but you are on ${opts.host}. Add this domain to the key in the reCAPTCHA console.` });
  } else {
    checks.push({ label: 'Site key', status: 'fail', detail: `Google would not accept a token from this site key with this secret key (${v.errors.join(', ') || 'no reason given'}). The two keys are probably from different reCAPTCHA sites.` });
  }
  return finish(checks, 'Spam protection is working.');
}

// ---------------------------------------------------------------------------
// Shipping: EasyPost
// ---------------------------------------------------------------------------

const EASYPOST = () => (process.env.EASYPOST_API_URL ?? 'https://api.easypost.com').replace(/\/$/, '');

export async function testEasypost(): Promise<TestResult> {
  const key = String((await getSetting<string>('easypost.apiKey')) || process.env.EASYPOST_API_KEY || '').trim();
  if (!key) return finish([{ label: 'API key', status: 'fail', detail: 'No EasyPost API key is saved. Paste it above and save, then test again.' }], '');
  const r = await call(`${EASYPOST()}/v2/addresses?page_size=1`, { headers: { Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}` } });
  const checks: Check[] = [];
  if (r.status === 0) checks.push({ label: 'API key', status: 'fail', detail: `EasyPost could not be reached (${r.error}).` });
  else if (r.status === 401 || r.status === 403) checks.push({ label: 'API key', status: 'fail', detail: 'EasyPost rejected the API key. Copy it again from EasyPost → Account Settings → API Keys.' });
  else if (r.status >= 400) checks.push({ label: 'API key', status: 'fail', detail: `EasyPost answered ${r.status}: ${(r.body?.error?.message ?? r.text).slice(0, 160)}` });
  else {
    checks.push({ label: 'API key', status: 'ok', detail: 'EasyPost accepted the key.' });
    checks.push(key.startsWith('EZTK')
      ? { label: 'Mode', status: 'warn', detail: 'This is a TEST key: rates are real but labels are practice labels that cannot be mailed. Switch to the production key (EZAK…) before shipping.' }
      : { label: 'Mode', status: 'ok', detail: 'Production key: labels bought here are real and are charged to your EasyPost account.' });
  }
  return finish(checks, 'Shipping is connected.');
}
