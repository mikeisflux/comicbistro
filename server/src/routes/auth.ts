import { robotNames } from '../lib/signup-guard.js';
import { recordSuspiciousActivity } from '../lib/bot-blocker.js';
import { Router, type Request, type Response } from 'express';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../db.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { startSession } from '../lib/session-cookie.js';
import { config } from '../config.js';
import { HttpError } from '../middleware/error.js';
import { requireAuth } from '../middleware/auth.js';
import { attachOrdersToUser, verifyMagicToken } from '../lib/customer-accounts.js';
import { sendSetPasswordEmail } from '../lib/password-reset.js';
import { sendVerificationEmail, verifyEmailToken } from '../lib/email-verification.js';
import { effectivePermissions } from '../lib/permissions.js';

const router = Router();

/** Note a sign-in on the account: when, from where, and in its activity. */
async function recordLogin(req: Request, userId: string, how: 'password' | 'link'): Promise<void> {
  const ip = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || req.ip || null;
  await prisma.user.update({ where: { id: userId }, data: { lastLoginAt: new Date(), lastLoginIp: ip } }).catch(() => undefined);
  await prisma.userEvent.create({ data: { userId, action: 'login', details: { how }, ip } }).catch(() => undefined);
}

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(200),
  // The form sends a blank name as "": treat that as not given instead of refusing the sign-up.
  firstName: z.string().trim().max(100).optional().transform((v) => v || undefined),
  lastName: z.string().trim().max(100).optional().transform((v) => v || undefined),
});


router.post('/register', async (req: Request, res: Response) => {
  const data = registerSchema.parse(req.body);
  if (robotNames(data.firstName, data.lastName)) {
    void recordSuspiciousActivity(req.ip ?? '', 'Sign-up with a random-letter name', { path: req.originalUrl, userAgent: req.get('user-agent') ?? undefined });
    throw new HttpError(400, 'We could not create that account. If you are a person, write to support@comicbistro.com.');
  }
  const email = data.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    // Never hand a session to whoever types an email that already has an
    // account (every past guest order created one). The address itself gets
    // a set-password link; the browser just learns to check the inbox.
    await sendSetPasswordEmail(existing, 'claim');
    return res.json({ claim: true });
  }

  const user = await prisma.user.create({
    data: {
      email,
      passwordHash: await hashPassword(data.password),
      passwordSetAt: new Date(),
      firstName: data.firstName,
      lastName: data.lastName,
    },
  });
  await attachOrdersToUser(user.id, email);
  // Ask the new account to confirm its address; it can sign in meanwhile.
  const mail = await sendVerificationEmail(user);

  startSession(res, user);
  res.json({ user: { id: user.id, email: user.email, role: user.role, hasPassword: true, emailVerified: false }, verificationSent: mail.sent });
});

/**
 * Sign in from a link in one of our emails (proofs ready, files needed) and
 * land on the page it was about. This is how customers whose account was
 * created at checkout get in before they choose a password.
 */
router.get('/magic', async (req: Request, res: Response) => {
  const parsed = verifyMagicToken(String(req.query.token ?? ''));
  const user = parsed ? await prisma.user.findUnique({ where: { id: parsed.userId } }) : null;
  if (!parsed || !user) {
    return res.redirect('/login?expired=1&redirect=' + encodeURIComponent('/account/proofs'));
  }
  if (!user.active) return res.redirect('/login?disabled=1');
  await attachOrdersToUser(user.id, user.email);
  await recordLogin(req, user.id, 'link');
  if (!user.emailVerifiedAt) await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } }).catch(() => undefined);
  startSession(res, user);
  // An account that has never had a password finishes setting itself up
  // (name + password) before it sees anything; then it lands where the
  // email pointed.
  if (user.passwordSetAt === null) return res.redirect(`/account/setup?next=${encodeURIComponent(parsed.to)}`);
  res.redirect(parsed.to);
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/login', async (req: Request, res: Response) => {
  const { email, password } = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (!user) throw new HttpError(401, 'Invalid credentials');
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) throw new HttpError(401, 'Invalid credentials');
  if (!user.active) throw new HttpError(403, 'This account has been disabled. Contact us if you think that is a mistake.');
  await attachOrdersToUser(user.id, user.email);
  await recordLogin(req, user.id, 'password');

  startSession(res, user);
  res.json({ user: { id: user.id, email: user.email, role: user.role, firstName: user.firstName, lastName: user.lastName, hasPassword: user.passwordSetAt !== null, emailVerified: user.emailVerifiedAt !== null, permissions: effectivePermissions(user) } });
});

/** The link in the confirmation email. Marks the address confirmed and sends the person on. */
router.get('/verify-email', async (req: Request, res: Response) => {
  const parsed = verifyEmailToken(String(req.query.token ?? ''));
  const user = parsed ? await prisma.user.findUnique({ where: { id: parsed.userId } }) : null;
  // The link is for one address: if the account's email changed since, it no longer counts.
  if (!parsed || !user || user.email.toLowerCase() !== parsed.email.toLowerCase()) return res.redirect('/login?verify=expired');
  if (!user.emailVerifiedAt) {
    await prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    await prisma.userEvent.create({ data: { userId: user.id, action: 'email_verified' } }).catch(() => undefined);
  }
  res.redirect(req.session?.sub === user.id ? '/account?verified=1' : `/login?verified=1&email=${encodeURIComponent(user.email)}`);
});

/** Send the confirmation email again to the signed-in account. */
router.post('/resend-verification', requireAuth, async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({ where: { id: req.session!.sub } });
  if (!user) throw new HttpError(401, 'Not authenticated');
  if (user.emailVerifiedAt) return res.json({ ok: true, alreadyVerified: true });
  const mail = await sendVerificationEmail(user);
  if (!mail.sent) throw new HttpError(502, 'We could not send the email just now. Please try again in a few minutes.');
  res.json({ ok: true });
});

router.post('/logout', (_req: Request, res: Response) => {
  res.clearCookie(config.sessionCookie, { path: '/' });
  res.json({ ok: true });
});

// Forgot password — always returns 200 even if the email isn't on file,
// to avoid leaking which addresses have accounts.
const forgotSchema = z.object({ email: z.string().email() });
router.post('/forgot-password', async (req: Request, res: Response) => {
  const { email } = forgotSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  // An account that never had a password (created at checkout) gets the
  // "finish setting up" wording; the link is the same.
  if (user) await sendSetPasswordEmail(user, user.passwordSetAt === null ? 'claim' : 'reset');
  res.json({ ok: true });
});

const resetSchema = z.object({
  token: z.string().min(32),
  password: z.string().min(8).max(200),
});
router.post('/reset-password', async (req: Request, res: Response) => {
  const { token, password } = resetSchema.parse(req.body);
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const reset = await prisma.passwordReset.findUnique({
    where: { tokenHash },
    include: { user: true },
  });
  if (!reset || reset.usedAt || reset.expiresAt < new Date()) {
    throw new HttpError(400, 'This reset link is invalid or has expired. Request a new one.');
  }
  await prisma.$transaction([
    prisma.user.update({
      where: { id: reset.userId },
      // The reset link came from the inbox, so the address is confirmed too.
      data: { passwordHash: await hashPassword(password), passwordSetAt: new Date(), sessionVersion: { increment: 1 }, emailVerifiedAt: reset.user.emailVerifiedAt ?? new Date() },
    }),
    prisma.userEvent.create({ data: { userId: reset.userId, action: 'password_reset_used' } }),
    prisma.passwordReset.update({
      where: { id: reset.id },
      data: { usedAt: new Date() },
    }),
    // Invalidate any other outstanding tokens for this user.
    prisma.passwordReset.updateMany({
      where: { userId: reset.userId, usedAt: null, NOT: { id: reset.id } },
      data: { usedAt: new Date() },
    }),
  ]);
  res.json({ ok: true });
});

router.get('/me', requireAuth, async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({
    where: { id: req.session!.sub },
    select: {
      id: true, email: true, role: true, firstName: true, lastName: true, phone: true, passwordSetAt: true, emailVerifiedAt: true, permissions: true, active: true, mailbox: true,
      partnerId: true, retailerId: true, partner: { select: { name: true, status: true } }, retailer: { select: { name: true, status: true } },
    },
  });
  if (!user || !user.active) return res.status(401).json({ error: 'Not authenticated' });
  const { passwordSetAt, emailVerifiedAt, permissions, active, partner, retailer, ...rest } = user;
  void active;
  res.json({ user: { ...rest, hasPassword: passwordSetAt !== null, emailVerified: emailVerifiedAt !== null, permissions: effectivePermissions({ role: user.role, permissions }), partner: partner ? { name: partner.name, status: partner.status } : null, retailer: retailer ? { name: retailer.name, status: retailer.status } : null } });
});

export default router;
