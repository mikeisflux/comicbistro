/**
 * Base seed: the first admin account and the brand settings. Safe to run
 * again; it never overwrites an existing account's password.
 *
 *   ADMIN_EMAIL / ADMIN_PASSWORD   the owner's account (default admin@comicbistro.com / changeme)
 *
 * The Distribution admin and program defaults are seeded by seed-pod.ts.
 */
import 'dotenv/config';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../server/src/generated/prisma/client.js';
import bcrypt from 'bcryptjs';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

async function main() {
  const adminEmail = (process.env.ADMIN_EMAIL ?? 'admin@comicbistro.com').toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD ?? 'changeme';
  await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: { email: adminEmail, passwordHash: await bcrypt.hash(adminPassword, 12), firstName: 'Admin', lastName: 'User', role: 'ADMIN' },
  });
  console.log(`Admin user ready: ${adminEmail} (password set from ADMIN_PASSWORD env var)`);

  const defaults: Record<string, unknown> = {
    'store.name': 'Comic Bistro',
    'store.publicUrl': process.env.PUBLIC_URL ?? 'https://comicbistro.com',
    'store.email': 'hello@comicbistro.com',
    'store.currency': 'USD',
    'store.country': 'US',
    'contact.inboundEmail': 'hello@comicbistro.com',
  };
  for (const [key, value] of Object.entries(defaults)) {
    const existing = await prisma.setting.findUnique({ where: { key } });
    if (!existing) await prisma.setting.create({ data: { key, value: value as never } });
  }
  console.log('Brand settings in place.');
}

main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
