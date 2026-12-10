// Express 5 forwards async rejections from handlers/middleware to the error
// handler natively — no express-async-errors patch needed.
import { chunkedRouter } from './lib/chunked-upload.js';
import { startManagerStatements } from './lib/manager-statements.js';
import { startPosRetries } from './lib/pod/pos-sync.js';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import path from 'node:path';
import { podFileAccess, podFileInline, uploadPathIsPlain } from './lib/pod/file-access.js';

import { config } from './config.js';
import { attachSession } from './middleware/auth.js';
import { errorHandler, notFound } from './middleware/error.js';
import { captureError, watchProcess } from './lib/sentinel.js';
import { botGuard, startBotBlocker } from './lib/bot-blocker.js';
import { ensureQuarterlyCycles } from './lib/pod/quarters.js';
import { requireCaptcha } from './lib/recaptcha.js';
import { startCampaignScheduler } from './lib/email-send.js';

import authRoutes from './routes/auth.js';
import configRoutes from './routes/config.js';
import previewRoutes from './routes/previews.js';
import orderRoutes from './routes/orders.js';
import fileCheckRoutes from './routes/file-check.js';
import adminRoutes from './routes/admin/index.js';
import newsletterRoutes from './routes/newsletter.js';
import accountRoutes from './routes/account.js';
import contactRoutes from './routes/contact.js';
import sendgridWebhookRoutes from './routes/webhooks/sendgrid.js';
import divinityWebhookRoutes from './routes/webhooks/divinity.js';
import shopRoutes from './routes/shop.js';
import easypostWebhookRoutes from './routes/webhooks/easypost.js';
import fileRoutes from './routes/files.js';
import { retailerApi } from './routes/pod.js';
import podRoutes from './routes/pod.js';
import podDirectoryRoutes from './routes/pod-directory.js';
import { attachAllGuestOrders } from './lib/customer-accounts.js';
import { backfillEmailThreads } from './lib/email-threads.js';

watchProcess();
const app = express();

// Trust X-Forwarded-For if behind a reverse proxy
app.set('trust proxy', 1);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(
  cors({
    origin: config.webOrigins,
    credentials: true,
  }),
);
app.use(cookieParser());
// JSON body limit stays modest — large files flow through multer (multipart),
// not JSON. If you truly need a 2 GB JSON payload, bump this too.
// Capture the raw body string so the API-key middleware can verify HMAC
// signatures byte-for-byte (JSON re-serialization isn't stable enough).
app.use(
  express.json({
    limit: '25mb',
    verify: (req, _res, buf) => {
      (req as any).rawBody = buf.toString('utf8');
    },
  }),
);
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use(attachSession);

// Bot blocker (lib/bot-blocker.ts): refuses blocked addresses, blocks scanners
// on sight and addresses that flood the API. nginx sends scanner paths here.
app.use(botGuard);
startBotBlocker();

app.use(rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false }));

app.get('/api/health', (_req, res) => res.json({ ok: true, now: new Date().toISOString() }));

// Credentials are tried at most 20 times a minute per address. The
// "who am I" read every page makes (several times a load) is not a
// credential attempt: counting it locked customers out of their own
// sign-in links after a few pages, so it stays on the general limit only.
const authLimiter = rateLimit({ windowMs: 60_000, limit: 20 });
// reCAPTCHA on the public forms (lib/recaptcha.ts); a no-op until keys are saved in Admin → Settings.
app.post('/api/auth/login', requireCaptcha('login'));
// Nobody opens more than a handful of accounts from one address in an hour.
app.post('/api/auth/register', rateLimit({ windowMs: 60 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many sign-ups from this connection. Try again in an hour.' } }), requireCaptcha('register'));
app.post('/api/auth/forgot-password', requireCaptcha('forgot_password'));
app.post('/api/pod/apply/publisher', requireCaptcha('apply_publisher'));
app.post('/api/pod/apply/retailer', requireCaptcha('apply_retailer'));
app.post('/api/contact', requireCaptcha('contact'));
app.post('/api/pod/request-info', requireCaptcha('request_info'));
app.use('/api/auth', (req, res, next) => (req.method === 'GET' && req.path === '/me' ? next() : authLimiter(req, res, next)), authRoutes);
app.use('/api/config', configRoutes);
app.use('/api/previews', previewRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/shop', shopRoutes);
app.use('/api/newsletter', newsletterRoutes);
app.use('/api/account', accountRoutes);
app.use('/api/contact', contactRoutes);
// The public File Checker: a PDF is read and deleted, never stored (routes/file-check.ts).
app.use('/api/uploads/chunked', chunkedRouter);
app.use('/api/file-check', fileCheckRoutes);
// Stable, never-expiring URLs for stored files (signs R2 links on demand).
app.use('/api/files', fileRoutes);
app.use('/api/webhooks/sendgrid', sendgridWebhookRoutes);
app.use('/api/webhooks/easypost', easypostWebhookRoutes);
app.use('/api/webhooks/divinity', divinityWebhookRoutes);
// Sentinel: browsers report their own crashes here (see web/src/lib/sentinel.ts).
const reportLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false });
app.post('/api/errors', reportLimiter, (req, res) => {
  const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' ? v : null);
  const kind = text(b.kind);
  if (text(b.message)) void captureError({
    source: 'browser', kind: kind === 'crash' || kind === 'rejection' || kind === 'api' ? kind : 'error', message: text(b.message)!, stack: text(b.stack), url: text(b.url),
    method: text(b.method), status: typeof b.status === 'number' ? b.status : null, release: text(b.release), userEmail: req.session?.email ?? null, userAgent: req.get('user-agent') ?? null,
  });
  res.status(204).end();
});
app.use('/api/pod/directory', podDirectoryRoutes);
app.use('/api/pod', podRoutes);
app.use('/api/admin', adminRoutes);

// A comic shop's POS integration: the retailer portal's API under a stable
// path, authenticated with the shop's integration key (routes/pod.ts).
app.use(
  '/api/v1/retail',
  rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: (req: any) => req.retailer?.id ?? ipKeyGenerator(req.ip ?? '') }),
  retailerApi,
);


// Nothing under /uploads may be addressed with a trick path. The gates below
// are prefix gates, so a path that only resolves to /uploads/pod once decoded
// or normalized (`/uploads/customer/..%2Fpod/x`, `/uploads//pod/x`) is
// refused outright instead of being resolved after the gate has passed.
app.use('/uploads', (req, res, next) => {
  if (!uploadPathIsPlain(req.path)) return res.status(404).json({ error: 'Not found' });
  next();
});

// Distribution files: who may open what lives in lib/pod/file-access.ts,
// shared with /api/files so the two never disagree. Anything that is not a
// PDF or an image is handed over as a download, never shown inline.
app.use('/uploads/pod', async (req, res, next) => {
  const filename = path.basename(req.path);
  const { prisma: db } = await import('./db.js');
  const { runAcrossWorlds } = await import('./lib/demo-context.js');
  const media = await runAcrossWorlds(() => db.mediaFile.findUnique({ where: { filename }, select: { tags: true, partnerId: true, mimeType: true, demo: true } }));
  if (!media) return res.status(404).json({ error: 'Not found' });
  if (!podFileInline(media.mimeType)) res.locals.attachment = true;
  const verdict = await podFileAccess(media, req.session);
  if (verdict === 'public' || verdict === 'allow') {
    if (verdict === 'allow') res.setHeader('Cache-Control', 'private, no-store');
    return next();
  }
  if (verdict === 'sign-in') return res.status(403).json({ error: 'Sign in to open this file' });
  return res.status(403).json({ error: 'This file is not yours to open' });
});

// Every uploaded file is stored under a randomized key, so downloads would
// save as that gibberish. Look the file up by storage key and attach its
// ORIGINAL filename via Content-Disposition — `inline` keeps browser previews
// working while "Save" (including from the PDF viewer) writes e.g.
// "cover-art.pdf". Files without a MediaFile row fall through unchanged.
app.use('/uploads', async (req, res, next) => {
  try {
    const filename = path.basename(req.path);
    if (filename) {
      const { prisma: db } = await import('./db.js');
      const media = await db.mediaFile.findUnique({
        where: { filename },
        select: { originalName: true },
      });
      if (media?.originalName) {
        // ASCII-safe fallback + RFC 5987 UTF-8 name for everything else.
        const fallback = media.originalName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, "'");
        const encoded = encodeURIComponent(media.originalName)
          .replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
        const kind = 'download' in req.query || res.locals.attachment ? 'attachment' : 'inline';
        res.setHeader('Content-Disposition', `${kind}; filename="${fallback}"; filename*=UTF-8''${encoded}`);
      }
    }
  } catch {
    // Never let a lookup failure break file serving.
  }
  next();
});

// Public: serve uploaded email attachments (behind auth check in routes)
app.use('/uploads', express.static(path.resolve(process.env.UPLOADS_DIR ?? './uploads')));

// A tracked file whose bytes are gone answers with something staff can act on
// rather than a bare "Not found" that looks like a broken link.
app.use('/uploads', async (req, res, next) => {
  try {
    const filename = path.basename(req.path);
    const { prisma: db } = await import('./db.js');
    const media = await db.mediaFile.findUnique({
      where: { filename },
      select: { originalName: true, size: true, createdAt: true },
    });
    if (media) {
      return res.status(410).json({
        error:
          `"${media.originalName}" is no longer stored on the server. The file record remains ` +
          `(uploaded ${media.createdAt.toISOString().slice(0, 10)}, ${Math.round(media.size / 1048576)} MB) ` +
          `but its contents were removed. Ask the customer to re-upload this file.`,
        originalName: media.originalName,
        gone: true,
      });
    }
  } catch {
    /* fall through to the generic 404 */
  }
  next();
});


app.use(notFound);
app.use(errorHandler);

// Poll for scheduled email campaigns every minute.
startCampaignScheduler(60_000);
// Close each month for the managers' commission and remind the owners when it is due.
startManagerStatements();
startPosRetries();


const server = app.listen(config.port, () => {
  // eslint-disable-next-line no-console
  console.log(`[comicbistro] listening on http://localhost:${config.port}`);
  // Orders placed as a guest before accounts were created at checkout get an
  // account now, so every customer's dashboard is complete. Idempotent.
  void attachAllGuestOrders()
    .then((r) => { if (r.orders) console.log(`[accounts] attached ${r.orders} guest order(s) to ${r.accounts} new account(s)`); })
    .catch((e: any) => console.warn('[accounts] guest order attach failed:', e?.message ?? e));
  // The catalog cycles are the quarters; keep the coming year of them in place. Checked at start and twice a day.
  const quarters = () => void ensureQuarterlyCycles().then((n) => { if (n) console.log(`[catalog] added ${n} quarterly cycle(s)`); }).catch((e: any) => console.warn('[catalog] quarterly cycles failed:', e?.message ?? e));
  quarters(); setInterval(quarters, 12 * 60 * 60_000).unref();
  // Messages stored before the inbox had conversations are grouped into them once. Idempotent.
  void backfillEmailThreads()
    .then((n) => { if (n) console.log(`[email] grouped ${n} stored message(s) into conversations`); })
    .catch((e: any) => console.warn('[email] thread backfill failed:', e?.message ?? e));
});

// Node drops any request that takes longer than 5 minutes end to end
// (server.requestTimeout) — for a multi-GB artwork or proof upload that meant
// the socket died mid-stream with no response, and the browser sat on
// "Sending…" until it gave up. nginx in front already waits an hour per read
// (deploy/nginx.conf); allow the API the same order of time.
server.requestTimeout = 4 * 60 * 60 * 1000;
// Keep idle keep-alive sockets open longer than nginx's upstream keepalive
// (60s) so nginx never reuses a socket Node has just closed (random 502s).
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
