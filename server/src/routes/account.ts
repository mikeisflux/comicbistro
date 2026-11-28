import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError } from '../middleware/error.js';
import { hashPassword, verifyPassword } from '../lib/password.js';

const router = Router();

// Profile

const profileSchema = z.object({
  firstName: z.string().min(1).max(100).optional(),
  lastName: z.string().min(1).max(100).optional(),
  phone: z.string().max(32).optional(),
});

router.put('/profile', requireAuth, async (req, res) => {
  const data = profileSchema.parse(req.body);
  const user = await prisma.user.update({
    where: { id: req.session!.sub },
    data: {
      firstName: data.firstName ?? null,
      lastName: data.lastName ?? null,
      phone: data.phone ?? null,
    },
    select: { id: true, email: true, role: true, firstName: true, lastName: true, phone: true },
  });
  res.json({ user });
});

// Password change

const pwSchema = z.object({
  // Optional: an account created at checkout has no password yet, and its
  // owner (signed in through an emailed link) is choosing the first one.
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8).max(200),
});

router.post('/password', requireAuth, async (req, res) => {
  const { currentPassword, newPassword } = pwSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.session!.sub } });
  if (!user) throw new HttpError(404, 'User not found');
  if (user.passwordSetAt !== null) {
    if (!currentPassword) throw new HttpError(400, 'Enter your current password');
    const ok = await verifyPassword(currentPassword, user.passwordHash);
    if (!ok) throw new HttpError(400, 'Current password is incorrect');
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(newPassword), passwordSetAt: new Date() },
  });
  res.json({ ok: true });
});

const setupSchema = z.object({
  password: z.string().min(8).max(200),
  firstName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
});

router.post('/setup', requireAuth, async (req, res) => {
  const data = setupSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.session!.sub } });
  if (!user) throw new HttpError(404, 'User not found');
  if (user.passwordSetAt !== null) throw new HttpError(409, 'This account already has a password — change it under Password.');
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await hashPassword(data.password),
      passwordSetAt: new Date(),
      firstName: data.firstName?.trim() || user.firstName,
      lastName: data.lastName?.trim() || user.lastName,
    },
    select: { id: true, email: true, role: true, firstName: true, lastName: true, phone: true },
  });
  res.json({ user: { ...updated, hasPassword: true } });
});

export default router;
