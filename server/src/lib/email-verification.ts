/**
 * Confirming an account's email address. A new account is emailed a link
 * (good for seven days) that marks the address as theirs; the account can sign
 * in meanwhile and sees a reminder until it is confirmed. Signing in from any
 * other link we emailed (a sign-in link, a password reset) confirms it too,
 * since that also proves the inbox is theirs.
 */
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { sendEmail } from './sendgrid.js';
import { baseUrl, btn, esc, storeName, wrap } from './email-html.js';

interface VerifyClaims { sub: string; kind: 'verify-email'; email: string }

export function verifyEmailToken(token: string): { userId: string; email: string } | null {
  try {
    const c = jwt.verify(token, config.jwtSecret) as Partial<VerifyClaims>;
    if (c.kind !== 'verify-email' || typeof c.sub !== 'string' || typeof c.email !== 'string') return null;
    return { userId: c.sub, email: c.email };
  } catch {
    return null;
  }
}

export async function verificationLink(user: { id: string; email: string }): Promise<string> {
  const token = jwt.sign({ sub: user.id, kind: 'verify-email', email: user.email } satisfies VerifyClaims, config.jwtSecret, { expiresIn: '7d' });
  return `${await baseUrl()}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
}

export async function sendVerificationEmail(user: { id: string; email: string; firstName?: string | null }): Promise<{ sent: boolean; link: string; error?: string }> {
  const link = await verificationLink(user);
  const name = await storeName();
  const html = wrap(`
    <h2 style="margin:0 0 .5rem">Confirm your email address</h2>
    <p>${user.firstName ? `Hi ${esc(user.firstName)}, ` : ''}thanks for creating a ${esc(name)} account. Click the button to confirm that this address is yours.</p>
    <p style="margin:1.5rem 0">${btn(link, 'Confirm my email')}</p>
    <p style="color:#666;font-size:.9rem">The link works for 7 days. If you did not create this account, ignore this email and nothing happens.</p>
  `, name);
  try {
    await sendEmail({ to: { email: user.email }, subject: `Confirm your email for ${name}`, html, text: `Confirm your email address for ${name}: ${link}\n\nThe link works for 7 days.`, tags: ['verify-email'], trackClicks: false });
    return { sent: true, link };
  } catch (e: any) {
    console.warn('[verify email] send failed:', e?.message ?? e);
    return { sent: false, link, error: e?.message ?? String(e) };
  }
}

/**
 * The activation email for an account that has never chosen a password
 * (invited by staff, or created with an order): a sign-in link, good for seven
 * days, that lands on "choose your password". Using it also confirms the address.
 */
export async function sendActivationEmail(user: { id: string; email: string; firstName?: string | null }): Promise<{ sent: boolean; link: string; error?: string }> {
  const { magicLink } = await import('./customer-accounts.js');
  const link = await magicLink(user.id, '/account', { ttl: '7d' });
  const name = await storeName();
  const html = wrap(`
    <h2 style="margin:0 0 .5rem">Activate your ${esc(name)} account</h2>
    <p>${user.firstName ? `Hi ${esc(user.firstName)}, ` : ''}an account is waiting for you at ${esc(name)}. Click the button to sign in and choose your password.</p>
    <p style="margin:1.5rem 0">${btn(link, 'Activate my account')}</p>
    <p style="color:#666;font-size:.9rem">The link works for 7 days and signs you in by itself, so do not forward this email. If you were not expecting it, ignore it and nothing happens.</p>
  `, name);
  try {
    await sendEmail({ to: { email: user.email }, subject: `Activate your ${name} account`, html, text: `Activate your ${name} account: ${link}\n\nThe link works for 7 days.`, tags: ['account-activation'], trackClicks: false });
    return { sent: true, link };
  } catch (e: any) {
    console.warn('[activation email] send failed:', e?.message ?? e);
    return { sent: false, link, error: e?.message ?? String(e) };
  }
}
