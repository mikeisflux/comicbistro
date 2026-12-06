/**
 * The admin areas an account can be granted. Mirrors
 * server/src/lib/permissions.ts — keep the two in step.
 */
export const PERMISSIONS = [
  { key: 'pod', label: 'Distribution', description: 'Publishers and their listings, catalog cycles, comic shops, wholesale orders, production runs, purchase orders, returns and payouts.' },
  { key: 'preflight', label: 'Preflight', description: 'Production files for runs only — no prices, quantities or money.' },
  { key: 'accounting', label: 'Accounting', description: 'Money in from shops, what is owed to publishers, and each manager\'s commission and payouts.' },
  { key: 'shop', label: 'Shop', description: 'The merch shop: products, stock, shop orders and shop settings.' },
  { key: 'email', label: 'Email', description: 'The inbox, campaigns, templates and subscribers.' },
  { key: 'marketing', label: 'Marketing', description: 'Discount codes for wholesale orders.' },
  { key: 'products', label: 'Media', description: 'The media library.' },
  { key: 'settings', label: 'Settings', description: 'Brand, payments, email setup, storage, security and backups.' },
  { key: 'users', label: 'Users & access', description: 'Create and edit accounts, roles, permissions and passwords. Admins only.' },
] as const;

export type PermissionKey = (typeof PERMISSIONS)[number]['key'];
export const STAFF_GRANTABLE: PermissionKey[] = PERMISSIONS.map((p) => p.key).filter((k) => k !== 'users');

export function can(user: { role: string; permissions?: string[]; mailbox?: string | null } | null | undefined, key: PermissionKey): boolean {
  if (!user) return false;
  if (user.role === 'ADMIN') return true;
  // A mailbox of one's own opens the Email inbox; the page itself hides campaigns and lists.
  if (key === 'email' && user.role === 'STAFF' && user.mailbox) return true;
  if (user.role === 'STAFF') return key !== 'users' && (user.permissions ?? []).includes(key);
  return false;
}

/** Which permission an admin path needs (null: any staff). */
export function permissionForPath(path: string): PermissionKey | null {
  const p = path.replace(/^\/admin\/?/, '');
  if (p === '') return null;
  if (p.startsWith('media')) return 'products';
  if (p.startsWith('users')) return 'users';
  if (p.startsWith('email')) return 'email';
  if (p.startsWith('coupons')) return 'marketing';
  if (p.startsWith('shop')) return 'shop';
  if (p.startsWith('accounting')) return 'accounting';
  if (p.startsWith('settings') || p.startsWith('security')) return 'settings';
  if (p.startsWith('pod/preflight')) return 'preflight';
  if (p.startsWith('pod')) return 'pod';
  // The managers' CRM rides on Distribution access.
  if (p.startsWith('crm')) return 'pod';
  return null;
}

/** The areas that make up the rest of the admin (everything but Distribution). */
export const GENERAL_KEYS: PermissionKey[] = PERMISSIONS.map((p) => p.key).filter((k) => k !== 'pod' && k !== 'preflight');

/** A staff account whose only areas are Distribution and/or Preflight: it lives in /admin/pod and sees nothing else. */
export function podOnly(user: { role: string; permissions?: string[] } | null | undefined): boolean {
  if (!user || user.role !== 'STAFF') return false;
  const p = user.permissions ?? [];
  return p.length > 0 && p.every((k) => k === 'pod' || k === 'preflight');
}

/** May this account open this admin path? Preflight is also open to Distribution holders. */
export function canPath(user: { role: string; permissions?: string[]; mailbox?: string | null } | null | undefined, path: string): boolean {
  const needed = permissionForPath(path);
  if (!needed) {
    // /admin itself is the Distribution overview, open to every staff account.
    return true;
  }
  if (needed === 'preflight') return can(user, 'preflight') || can(user, 'pod');
  return can(user, needed);
}
