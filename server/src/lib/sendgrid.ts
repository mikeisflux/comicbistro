import { inDemo } from './demo-context.js';
import { randomBytes } from 'node:crypto';
import { getSendgridConfig } from './settings.js';
import { HttpError } from '../middleware/error.js';

export interface SendEmailInput {
  to: { email: string; name?: string };
  subject: string;
  html: string;
  text?: string;
  attachments?: { filename: string; contentBase64: string; contentType: string }[];
  /** Per-send metadata, sent as SendGrid custom args and echoed on every
   *  event for the message, so opens, clicks and bounces can be tied back to
   *  campaigns and subscribers. */
  params?: Record<string, string>;
  headers?: Record<string, string>;
  tags?: string[];
  /**
   * Rewrite links through SendGrid's click-tracking domain. Defaults to true
   * for campaigns. Set false on transactional mail whose links MUST work:
   * tracking rewrites `https://comicbistro.com/order/<number>` to the
   * tracking domain, and if that domain's certificate is not valid the
   * browser blocks the customer before they ever reach the page.
   */
  trackClicks?: boolean;
  /** Send as this address instead of the company one (a staff member's own mailbox). Replies go back to it. */
  from?: { email: string; name?: string };
}

export interface SendEmailResult {
  /** The Message-ID we stamp on the message, in angle brackets. It is stored
   *  on EmailSend and on the thread: a reply names it in In-Reply-To, and the
   *  event webhook echoes it back as the `cb_ref` custom arg. */
  providerRef?: string;
}

const API = () => (process.env.SENDGRID_API_URL ?? 'https://api.sendgrid.com').replace(/\/$/, '');

/** Headers SendGrid sets itself and refuses in a request. */
const RESERVED = new Set(['x-sg-id', 'x-sg-eid', 'received', 'dkim-signature', 'content-type', 'content-transfer-encoding', 'to', 'from', 'subject', 'reply-to', 'cc', 'bcc']);

/**
 * Sends transactional and campaign email through SendGrid's v3 Mail Send API.
 *   POST https://api.sendgrid.com/v3/mail/send
 *
 * SendGrid does open and click tracking on its side and posts event
 * callbacks to /api/webhooks/sendgrid (routes/webhooks/sendgrid.ts).
 */
export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  // The demo sandbox never writes to anyone: the screen says it sent, nothing leaves.
  if (inDemo()) return { providerRef: `demo_${Date.now()}` };
  const cfg = await getSendgridConfig();
  if (!cfg.apiKey) throw new HttpError(400, 'SendGrid API key is not configured. Set it in Admin → Settings → Email.');
  if (!cfg.fromEmail) throw new HttpError(400, 'The "from" email address is not configured. Set it in Admin → Settings → Email.');

  // Our own Message-ID: known before the send, so a reply can be matched to
  // it and events can be matched through the custom arg below.
  const domain = cfg.fromEmail.split('@')[1] || 'comicbistro.com';
  const messageId = `<cb.${Date.now().toString(36)}.${randomBytes(9).toString('hex')}@${domain}>`;

  if (cfg.testMode) {
    console.info('[sendgrid:test-mode] would send to', input.to.email, 'subject:', input.subject);
    return { providerRef: `test_${Date.now()}` };
  }

  const headers: Record<string, string> = { 'Message-ID': messageId };
  for (const [k, v] of Object.entries(input.headers ?? {})) if (!RESERVED.has(k.toLowerCase())) headers[k] = v;

  // Custom args must be strings; they come back flat on every event.
  const customArgs: Record<string, string> = { cb_ref: messageId };
  for (const [k, v] of Object.entries(input.params ?? {})) customArgs[k] = String(v);

  const body: Record<string, unknown> = {
    personalizations: [{ to: [input.to.name ? { email: input.to.email, name: input.to.name } : { email: input.to.email }], custom_args: customArgs }],
    from: input.from ? (input.from.name ? { email: input.from.email, name: input.from.name } : { email: input.from.email }) : cfg.fromName ? { email: cfg.fromEmail, name: cfg.fromName } : { email: cfg.fromEmail },
    subject: input.subject,
    // text/plain has to come first when both are sent.
    content: [...(input.text ? [{ type: 'text/plain', value: input.text }] : []), { type: 'text/html', value: input.html }],
    headers,
    tracking_settings: {
      // Open tracking is a harmless pixel. Click tracking rewrites every
      // link, so it is opt-out per send (see trackClicks).
      open_tracking: { enable: true },
      click_tracking: { enable: input.trackClicks !== false, enable_text: false },
    },
  };
  if (input.from) body.reply_to = { email: input.from.email };
  else if (cfg.replyTo) body.reply_to = { email: cfg.replyTo };
  // Categories are SendGrid's tags: at most ten, each unique and under 255 characters.
  const categories = [...new Set((input.tags ?? []).map((t) => t.slice(0, 255)))].slice(0, 10);
  if (categories.length) body.categories = categories;
  if (input.attachments?.length) {
    body.attachments = input.attachments.map((a) => ({ content: a.contentBase64, filename: a.filename, type: a.contentType, disposition: 'attachment' }));
  }

  let res: Response;
  try {
    res = await fetch(`${API()}/v3/mail/send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e: any) {
    throw new HttpError(502, `SendGrid could not be reached: ${e?.message ?? e}`);
  }

  if (!res.ok) {
    const raw = (await res.text().catch(() => '')).slice(0, 600);
    // SendGrid answers { errors: [{ message, field, help }] }.
    let detail = raw;
    try { detail = ((JSON.parse(raw).errors ?? []) as { message?: string; field?: string }[]).map((e) => (e.field ? `${e.message} (${e.field})` : e.message)).filter(Boolean).join('; ') || raw; } catch { /* not JSON */ }
    if (res.status === 401) {
      throw new HttpError(502, `SendGrid rejected the API key (HTTP 401). Re-paste the key in Admin → Settings → Email with no spaces around it, and check it has the "Mail Send" permission. SendGrid said: ${detail || '(empty)'}`);
    }
    if (res.status === 403) {
      throw new HttpError(502, `SendGrid refused the send (HTTP 403). This usually means the "from" address ${cfg.fromEmail} is not a verified sender or its domain is not authenticated in SendGrid. SendGrid said: ${detail || '(empty)'}`);
    }
    throw new HttpError(502, `SendGrid error ${res.status}: ${detail || '(empty)'}`);
  }

  return { providerRef: messageId };
}
