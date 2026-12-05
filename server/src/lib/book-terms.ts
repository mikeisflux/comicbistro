/**
 * Trade paperbacks and hardcovers (joint venture agreement, section 6.2).
 *
 * Critical Blast is the exclusive channel for those formats, on terms the two
 * Managing Owners set in a signed schedule: what Critical Blast earns, and
 * whether the managers' distribution charge applies as well. Those two terms
 * live in the `accounting.bookSchedule` setting. Until the schedule is turned
 * on here, a trade or hardcover is charged like any other title.
 *
 * `chargeRates` is the one place that says what comes off a publisher's
 * wholesale total for a listing: every ledger posting and every commission
 * figure reads it.
 */
import { getSetting, setSetting } from './settings.js';

/** Listing formats that count as a trade paperback or hardcover. */
export const BOOK_FORMATS = ['graphic_novel', 'trade_paperback', 'hardcover'] as const;
export const isBookFormat = (format: string | null | undefined): boolean => !!format && (BOOK_FORMATS as readonly string[]).includes(format);

export interface BookSchedule {
  /** Off until the Managing Owners have signed the schedule. */
  active: boolean;
  /** What Critical Blast earns on the wholesale total of a trade or hardcover, in basis points. */
  criticalBlastBps: number;
  /** Whether the managers' distribution charge is taken on those formats too. */
  distributionCharge: boolean;
  /** Where the signed schedule is kept, its date, anything worth remembering. */
  note: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

const DEFAULT: BookSchedule = { active: false, criticalBlastBps: 0, distributionCharge: true, note: '', updatedAt: null, updatedBy: null };

export async function getBookSchedule(): Promise<BookSchedule> {
  const raw = ((await getSetting<unknown>('accounting.bookSchedule')) ?? {}) as Record<string, unknown>;
  const bps = Number(raw.criticalBlastBps);
  return {
    active: raw.active === true,
    criticalBlastBps: Number.isFinite(bps) && bps >= 0 ? Math.min(9999, Math.round(bps)) : 0,
    distributionCharge: raw.distributionCharge !== false,
    note: typeof raw.note === 'string' ? raw.note.slice(0, 500) : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : null,
  };
}

export async function setBookSchedule(s: Pick<BookSchedule, 'active' | 'criticalBlastBps' | 'distributionCharge' | 'note'>, by: string | null): Promise<BookSchedule> {
  await setSetting('accounting.bookSchedule', { active: !!s.active, criticalBlastBps: Math.max(0, Math.min(9999, Math.round(s.criticalBlastBps))), distributionCharge: !!s.distributionCharge, note: s.note.slice(0, 500), updatedAt: new Date().toISOString(), updatedBy: by });
  return getBookSchedule();
}

export interface ChargeRates {
  /** The managers' distribution charge. */
  commissionBps: number;
  /** Critical Blast's share on a trade or hardcover. */
  criticalBlastBps: number;
}

/**
 * What comes off the wholesale total of one listing.
 * `exempt` is an owners' imprint or an account exempted by an admin: nothing is charged at all.
 */
export function chargeRates(schedule: BookSchedule, args: { format: string | null | undefined; standardBps: number; exempt: boolean }): ChargeRates {
  if (args.exempt) return { commissionBps: 0, criticalBlastBps: 0 };
  if (!schedule.active || !isBookFormat(args.format)) return { commissionBps: args.standardBps, criticalBlastBps: 0 };
  return { commissionBps: schedule.distributionCharge ? args.standardBps : 0, criticalBlastBps: schedule.criticalBlastBps };
}
