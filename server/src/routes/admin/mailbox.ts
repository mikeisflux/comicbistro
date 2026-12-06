/**
 * /api/admin/mailbox: a manager's own email address.
 *   GET  /          { mailbox, proposed, needed }   needed = a manager who has not approved an address yet
 *   POST /approve   takes the proposed address (first initial and last name at our domain)
 * An admin can set or change anyone's address under Users & access.
 */
import { Router } from 'express';
import { prisma } from '../../db.js';
import { HttpError } from '../../middleware/error.js';
import { suggestMailbox } from '../../lib/mailbox.js';
import { getSendgridConfig } from '../../lib/settings.js';

const router = Router();

async function state(userId: string) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, mailbox: true, isManager: true, firstName: true, lastName: true, email: true } });
  if (!u) throw new HttpError(404, 'Account not found');
  const proposed = u.mailbox ? null : await suggestMailbox(u);
  // Without a last name the address cannot be made the house way; an admin sets it by hand.
  return { u, mailbox: u.mailbox, proposed, needed: u.isManager && !u.mailbox && !!proposed, shared: (await getSendgridConfig()).fromEmail || null };
}

router.get('/', async (req, res) => { const { u: _u, ...rest } = await state(req.session!.sub); res.json(rest); });

router.post('/approve', async (req, res) => {
  const s = await state(req.session!.sub);
  if (s.mailbox) { res.json({ mailbox: s.mailbox }); return; }
  if (!s.u.isManager) throw new HttpError(403, 'Mailboxes are set up for managers. Ask an admin for one.');
  if (!s.proposed) throw new HttpError(400, 'An address could not be worked out for you. Ask an admin to set one under Users & access.');
  await prisma.user.update({ where: { id: s.u.id }, data: { mailbox: s.proposed } });
  await prisma.userEvent.create({ data: { userId: s.u.id, actorEmail: req.session?.email ?? null, action: 'mailbox_approved', details: { mailbox: s.proposed } } }).catch(() => undefined);
  res.json({ mailbox: s.proposed });
});

export default router;
