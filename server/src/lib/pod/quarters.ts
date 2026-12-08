/**
 * The catalog comes out four times a year, so the cycles are the quarters:
 * Q1, Q2, Q3, Q4. This keeps the coming year of them in existence so a
 * publisher always has a catalog to pick; nobody has to remember to add one.
 *
 * For each quarter: the catalog goes out on the first day of the quarter
 * (listings are due by then), shops' final order cutoff is 30 days later, and
 * books are in stores 75 days after the catalog. Staff can change any date on
 * the cycle afterwards; a cycle that already exists is never touched.
 */
import { prisma } from '../../db.js';

const DAY = 86_400_000;
const AHEAD = 4;

export function quarterOf(d: Date): { year: number; q: number } {
  return { year: d.getUTCFullYear(), q: Math.floor(d.getUTCMonth() / 3) + 1 };
}

export function quarterCycle(year: number, q: number) {
  const catalogDate = new Date(Date.UTC(year, (q - 1) * 3, 1, 12));
  return { slug: `q${q}-${year}`, name: `Q${q} ${year}`, catalogDate, focDate: new Date(catalogDate.getTime() + 30 * DAY), inStoreDate: new Date(catalogDate.getTime() + 75 * DAY) };
}

/** Make sure the next four quarters each have a cycle. Returns how many were added. */
export async function ensureQuarterlyCycles(now = new Date()): Promise<number> {
  let { year, q } = quarterOf(now);
  let made = 0;
  for (let i = 0; i < AHEAD; i++) {
    q += 1; if (q > 4) { q = 1; year += 1; }
    const c = quarterCycle(year, q);
    const there = await prisma.catalogCycle.findFirst({ where: { OR: [{ slug: c.slug }, { name: { equals: c.name, mode: 'insensitive' } }] }, select: { id: true } });
    if (there) continue;
    await prisma.catalogCycle.create({ data: { ...c, status: 'OPEN', publisherOpen: true } });
    made++;
  }
  return made;
}
