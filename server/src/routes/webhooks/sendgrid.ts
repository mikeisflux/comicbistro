/**
 * SendGrid webhooks.
 *
 *   POST /api/webhooks/sendgrid            the Event Webhook (delivered, open, click, bounce ...)
 *   POST /api/webhooks/sendgrid/inbound    Inbound Parse (mail sent to us), with ?key=<inbound secret>
 *
 * Events are verified with SendGrid's signed-webhook public key (ECDSA over
 * the timestamp plus the raw body). Inbound Parse is not signed by SendGrid,
 * so its URL carries a secret we check instead.
 */
import { mailboxFor } from '../../lib/mailbox.js';
import { Router } from 'express';
import { createPublicKey, createVerify, timingSafeEqual } from 'node:crypto';
import multer from 'multer';
import { prisma } from '../../db.js';
import { getSendgridConfig } from '../../lib/settings.js';
import { attachInbound } from '../../lib/email-threads.js';
import { storeEmailAttachment, type StoredAttachment } from '../../lib/email-attachments.js';

const router = Router();

// Inbound Parse posts multipart/form-data; attached files arrive in it and
// are kept (see lib/email-attachments.ts) so staff can open them from the inbox.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

const EVENT_STATUS: Record<string, string> = {
  processed: 'SENT',
  delivered: 'DELIVERED',
  open: 'OPENED',
  click: 'CLICKED',
  bounce: 'BOUNCED',
  dropped: 'BOUNCED',
  spamreport: 'BOUNCED',
  unsubscribe: 'UNSUBSCRIBED',
  group_unsubscribe: 'UNSUBSCRIBED',
  deferred: 'QUEUED',
};

/** SendGrid shows the verification key as base64 DER; accept that or a full PEM. */
export function verifyEventSignature(publicKey: string, rawBody: string, signature: string, timestamp: string): boolean {
  if (!publicKey || !signature || !timestamp) return false;
  try {
    const pem = publicKey.includes('BEGIN') ? publicKey : `-----BEGIN PUBLIC KEY-----\n${publicKey.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END PUBLIC KEY-----\n`;
    return createVerify('sha256').update(timestamp + rawBody).verify(createPublicKey(pem), signature, 'base64');
  } catch {
    return false;
  }
}

const variants = (id: string) => { const bare = id.replace(/^<|>$/g, ''); return [bare, `<${bare}>`]; };

/** Event Webhook: SendGrid → Settings → Mail Settings → Event Webhook, with signature verification on. */
router.post('/', async (req, res) => {
  const cfg = await getSendgridConfig();
  if (!cfg.webhookPublicKey) return res.status(503).json({ error: 'SendGrid webhook verification key not configured' });
  const signature = String(req.headers['x-twilio-email-event-webhook-signature'] ?? '');
  const timestamp = String(req.headers['x-twilio-email-event-webhook-timestamp'] ?? '');
  if (!verifyEventSignature(cfg.webhookPublicKey, (req as any).rawBody ?? '', signature, timestamp)) {
    return res.status(401).json({ error: 'Invalid signature' });
  }

  const events = Array.isArray(req.body) ? (req.body as Record<string, unknown>[]) : [];
  for (const evt of events) {
    const status = EVENT_STATUS[String(evt.event ?? '')];
    // cb_ref is the Message-ID we stamped at send time (lib/sendgrid.ts); smtp-id is SendGrid's copy of it.
    const ref = typeof evt.cb_ref === 'string' && evt.cb_ref ? evt.cb_ref : typeof evt['smtp-id'] === 'string' ? (evt['smtp-id'] as string) : '';
    if (!status || !ref) continue;
    const patch: Record<string, unknown> = { status };
    if (evt.event === 'open') patch.openedAt = new Date();
    if (evt.event === 'click') patch.clickedAt = new Date();
    if (evt.event === 'bounce' || evt.event === 'dropped') patch.errorMessage = String(evt.reason ?? evt.event).slice(0, 500);
    // A "blocked" bounce is temporary on SendGrid's side: leave it queued rather than calling the address dead.
    if (evt.event === 'bounce' && evt.type === 'blocked') patch.status = 'QUEUED';
    if (evt.event === 'spamreport') patch.errorMessage = 'Recipient reported the message as spam';
    if (evt.event === 'deferred') patch.errorMessage = String(evt.response ?? 'Delivery deferred; SendGrid is retrying').slice(0, 500);
    await prisma.emailSend.updateMany({ where: { providerRef: { in: variants(ref) } }, data: patch }).catch((e: any) => console.warn('[sendgrid-webhook] could not record an event:', e?.message ?? e));
  }
  res.status(204).end();
});

/** One header's value out of the raw header block Inbound Parse sends (folded lines joined). */
function headerOf(raw: string, name: string): string | undefined {
  const unfolded = raw.replace(/\r?\n[ \t]+/g, ' ');
  const m = new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(unfolded);
  return m?.[1]?.trim() || undefined;
}

function sameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given); const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Inbound Parse: SendGrid → Settings → Inbound Parse → add the receiving
 * domain with this URL including ?key=<the inbound secret>. Fields we read:
 *   headers (the raw header block), from, to, subject, text, html,
 *   envelope (JSON: { to: [...], from }), attachments (a count), attachmentN (files)
 */
router.post('/inbound', upload.any(), async (req, res) => {
  const cfg = await getSendgridConfig();
  if (!cfg.inboundSecret) return res.status(503).json({ error: 'SendGrid inbound secret not configured' });
  if (!sameSecret(String(req.query.key ?? ''), cfg.inboundSecret)) return res.status(401).json({ error: 'Invalid key' });

  const f = req.body as Record<string, string>;
  const rawHeaderBlock = f.headers ?? '';
  const messageId = headerOf(rawHeaderBlock, 'Message-ID');
  const inReplyTo = headerOf(rawHeaderBlock, 'In-Reply-To');
  const references = headerOf(rawHeaderBlock, 'References');
  let envelope: { to?: string[]; from?: string } = {};
  try { envelope = JSON.parse(f.envelope ?? '{}'); } catch { /* leave empty */ }
  const from = f.from ?? envelope.from ?? '';
  // Several recipients: the one that is a personal mailbox decides whose inbox it lands in.
  const recipient = (await mailboxFor(envelope.to ?? []))?.email ?? envelope.to?.[0] ?? f.to ?? '';
  const subject = f.subject ?? '';

  // Crude name parse from "Jane Doe <jane@x.com>"
  const fromMatch = /^(.*?)\s*<(.+)>$/.exec(from);
  const fromName = fromMatch?.[1]?.replace(/^"|"$/g, '').trim() || null;
  const fromEmail = (fromMatch?.[2] ?? envelope.from ?? from).toLowerCase();

  // Bounces also come back as ordinary mail (delivery status notifications).
  const isBounce = /mailer-daemon|postmaster/i.test(fromEmail) || /undeliver|delivery status notification|failure notice|returned mail/i.test(subject);
  let bounceType: 'hard' | 'soft' | null = null;
  if (isBounce) {
    const body = `${f.text ?? ''} ${subject}`;
    if (/5\.\d\.\d|user unknown|no such user|does not exist/i.test(body)) bounceType = 'hard';
    else if (/4\.\d\.\d|temporary|mailbox full|try again later/i.test(body)) bounceType = 'soft';
  }

  // Link to the message this answers, through In-Reply-To.
  let linkedSendId: string | null = null;
  if (inReplyTo) {
    const send = await prisma.emailSend.findFirst({ where: { providerRef: { in: variants(inReplyTo) } }, select: { id: true } });
    if (send) {
      linkedSendId = send.id;
      if (isBounce) await prisma.emailSend.update({ where: { id: send.id }, data: { status: bounceType === 'hard' ? 'BOUNCED' : 'FAILED', errorMessage: subject } });
    }
  }

  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  const attachments: StoredAttachment[] = [];
  for (const x of files) {
    try {
      attachments.push(await storeEmailAttachment(x.buffer, x.originalname, x.mimetype));
    } catch (e: any) {
      console.warn('[email] could not store an attachment:', e?.message ?? e);
      attachments.push({ filename: x.originalname, contentType: x.mimetype, size: x.size });
    }
  }

  // Keep the headers as a name → value map, like the rest of the inbox expects.
  const rawHeaders: Record<string, string> = {};
  for (const line of rawHeaderBlock.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) rawHeaders[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }

  const created = await prisma.inboundEmail.create({
    data: {
      messageId: messageId ?? null,
      inReplyTo: inReplyTo ?? null,
      references: references ?? null,
      fromEmail,
      fromName,
      toEmail: recipient,
      subject,
      textBody: f.text ?? null,
      // SendGrid does not strip quoted replies for us.
      strippedText: null,
      htmlBody: f.html ?? null,
      rawHeaders: Object.keys(rawHeaders).length ? rawHeaders : undefined,
      attachments: attachments.length ? (attachments as any) : undefined,
      kind: isBounce ? 'bounce' : 'inbound',
      bounceType,
      linkedSendId,
    },
  }).catch((e: any) => {
    // Duplicate delivery: ignore.
    if (!String(e.message).includes('Unique')) throw e;
    return null;
  });
  if (created) await attachInbound(created.id).catch((e: any) => console.warn('[email] could not thread an incoming message:', e?.message ?? e));

  res.status(204).end();
});

export default router;
