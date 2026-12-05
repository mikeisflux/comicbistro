/**
 * Agent API for ComicBistro.
 *
 * Exposes the platform's own data to an authenticated agent (the NAS MCP
 * server / Claude) as a small set of read tools, a read-only run_sql escape
 * hatch, and a few guarded writes. Shape mirrors the IndieCrowdfund / ImpositionPDF
 * Agent API so one generic MCP connector can register every site the same way:
 *   GET  /api/agent/v1            -> identity + scopes
 *   GET  /api/agent/v1/tools      -> catalog (JSON Schema per tool)
 *   POST /api/agent/v1/tools/:name -> run a tool (body = args)
 *
 * Auth is a single key/secret pair from the server's own env (AGENT_API_KEY /
 * AGENT_API_SECRET), sent as X-API-Key + X-API-Secret headers (or
 * Authorization: Bearer key:secret) and compared timing-safely. Set
 * AGENT_API_WRITE=false for a read-only key.
 */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { prisma } from '../db.js';
import { HttpError } from '../middleware/error.js';

const AGENT_VERSION = '1.0';
const DAY = 86_400_000;

// ── Auth ─────────────────────────────────────────────────────────────────────

interface AgentAuth { scopes: string[]; keyName: string }

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function authenticate(req: Request): AgentAuth {
  const envKey = process.env.AGENT_API_KEY || '';
  const envSecret = process.env.AGENT_API_SECRET || '';
  if (!envKey || !envSecret) throw new HttpError(503, 'Agent API is not configured (AGENT_API_KEY / AGENT_API_SECRET unset).');
  let key = (req.header('x-api-key') || '').trim();
  let secret = (req.header('x-api-secret') || '').trim();
  if (!key || !secret) {
    const m = /^Bearer\s+([^:]+):(.+)$/i.exec(req.header('authorization') || '');
    if (m) { key = m[1]; secret = m[2]; }
  }
  if (!key || !secret || !safeEq(key, envKey) || !safeEq(secret, envSecret)) {
    throw new HttpError(401, 'Provide X-API-Key and X-API-Secret headers, or Authorization: Bearer <key>:<secret>.');
  }
  const writeOn = (process.env.AGENT_API_WRITE ?? 'true').toLowerCase() !== 'false';
  return { scopes: writeOn ? ['agent:read', 'agent:write'] : ['agent:read'], keyName: process.env.AGENT_API_KEY_NAME || 'agent key' };
}

// ── Tool framework ───────────────────────────────────────────────────────────

type Args = Record<string, unknown>;
interface Tool {
  name: string;
  description: string;
  scope: 'agent:read' | 'agent:write';
  mutating: boolean;
  inputSchema: Record<string, unknown>;
  run: (args: Args) => Promise<unknown>;
}

const str = (a: Args, k: string): string | undefined => (typeof a[k] === 'string' ? (a[k] as string) : undefined);
const int = (a: Args, k: string, d: number): number => (Number.isFinite(Number(a[k])) ? Math.trunc(Number(a[k])) : d);
function requireConfirm(a: Args): void {
  if (a.confirm !== true) throw new HttpError(409, 'This action changes data. Re-call with confirm: true after the user approves the exact change.');
}
function userWhere(a: Args): { id: string } | { email: string } {
  const email = str(a, 'email');
  if (email) return { email: email.toLowerCase() };
  const id = str(a, 'id');
  if (id) return { id };
  throw new HttpError(400, 'Provide email or id.');
}

const READONLY_SQL = /^\s*(select|with|explain)\b/i;
const FORBIDDEN_SQL = /\b(insert|update|delete|drop|alter|create|replace|truncate|grant|revoke|copy|vacuum|comment|call|do)\b/i;

// ── Tools ────────────────────────────────────────────────────────────────────

const TOOLS: Tool[] = [
  {
    name: 'overview',
    description: 'Platform snapshot: users, publishers, retailers, listings, orders, paid revenue, and new activity in the last 30 days.',
    scope: 'agent:read', mutating: false,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: async () => {
      const since = new Date(Date.now() - 30 * DAY);
      const [users, publishers, retailers, listings, publishedListings, orders, paidAgg, newUsers, newOrders] = await Promise.all([
        prisma.user.count(),
        prisma.partner.count(),
        prisma.retailer.count(),
        prisma.listing.count(),
        prisma.listing.count({ where: { status: 'PUBLISHED' } }),
        prisma.order.count(),
        prisma.order.aggregate({ _sum: { totalCents: true }, _count: true, where: { paymentStatus: 'PAID' } }),
        prisma.user.count({ where: { createdAt: { gte: since } } }),
        prisma.order.count({ where: { createdAt: { gte: since } } }),
      ]);
      return {
        users, publishers, retailers, listings, publishedListings, orders,
        paidOrders: paidAgg._count,
        paidRevenueCents: paidAgg._sum.totalCents ?? 0,
        newUsers30d: newUsers,
        newOrders30d: newOrders,
      };
    },
  },
  {
    name: 'list_users',
    description: 'List accounts, newest first. Filter by role, active flag, or an email/name search.',
    scope: 'agent:read', mutating: false,
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Match on email, first or last name.' },
        role: { type: 'string', enum: ['CUSTOMER', 'STAFF', 'ADMIN'] },
        active: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        offset: { type: 'integer', minimum: 0, default: 0 },
      },
      additionalProperties: false,
    },
    run: async (a) => {
      const where: Record<string, unknown> = {};
      const s = str(a, 'search');
      if (s) where.OR = [{ email: { contains: s, mode: 'insensitive' } }, { firstName: { contains: s, mode: 'insensitive' } }, { lastName: { contains: s, mode: 'insensitive' } }];
      const role = str(a, 'role'); if (role) where.role = role;
      if (typeof a.active === 'boolean') where.active = a.active;
      const take = Math.min(200, int(a, 'limit', 50));
      const skip = Math.max(0, int(a, 'offset', 0));
      const [total, users] = await Promise.all([
        prisma.user.count({ where }),
        prisma.user.findMany({ where, orderBy: { createdAt: 'desc' }, take, skip,
          select: { id: true, email: true, firstName: true, lastName: true, role: true, active: true, partnerId: true, retailerId: true, lastLoginAt: true, createdAt: true } }),
      ]);
      return { total, users };
    },
  },
  {
    name: 'get_user',
    description: 'Full detail for one account by email or id, with its recent orders.',
    scope: 'agent:read', mutating: false,
    inputSchema: { type: 'object', properties: { email: { type: 'string' }, id: { type: 'string' } }, additionalProperties: false },
    run: async (a) => {
      const user = await prisma.user.findUnique({
        where: userWhere(a) as never,
        select: { id: true, email: true, firstName: true, lastName: true, phone: true, role: true, active: true, permissions: true, partnerId: true, retailerId: true, notes: true, lastLoginAt: true, createdAt: true, updatedAt: true },
      });
      if (!user) throw new HttpError(404, 'No user matches that email/id.');
      const orders = await prisma.order.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'desc' }, take: 20,
        select: { id: true, number: true, status: true, paymentStatus: true, totalCents: true, createdAt: true } });
      return { user, orders };
    },
  },
  {
    name: 'list_orders',
    description: 'List orders, newest first. Filter by status, payment status, source, or an email/number search.',
    scope: 'agent:read', mutating: false,
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Match on order number or customer email.' },
        status: { type: 'string', description: 'OrderStatus value.' },
        paymentStatus: { type: 'string', description: 'PaymentStatus value.' },
        source: { type: 'string', description: 'web | api | retailer | production' },
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        offset: { type: 'integer', minimum: 0, default: 0 },
      },
      additionalProperties: false,
    },
    run: async (a) => {
      const where: Record<string, unknown> = {};
      const s = str(a, 'search');
      if (s) where.OR = [{ number: { contains: s, mode: 'insensitive' } }, { email: { contains: s, mode: 'insensitive' } }];
      const status = str(a, 'status'); if (status) where.status = status;
      const ps = str(a, 'paymentStatus'); if (ps) where.paymentStatus = ps;
      const src = str(a, 'source'); if (src) where.source = src;
      const take = Math.min(200, int(a, 'limit', 50));
      const skip = Math.max(0, int(a, 'offset', 0));
      const [total, orders] = await Promise.all([
        prisma.order.count({ where }),
        prisma.order.findMany({ where, orderBy: { createdAt: 'desc' }, take, skip,
          select: { id: true, number: true, email: true, status: true, paymentStatus: true, subtotalCents: true, shippingCents: true, totalCents: true, couponCode: true, source: true, retailerId: true, createdAt: true } }),
      ]);
      return { total, orders };
    },
  },
  {
    name: 'get_order',
    description: 'Full detail for one order by number or id: line items, payments, and status history.',
    scope: 'agent:read', mutating: false,
    inputSchema: { type: 'object', properties: { number: { type: 'string' }, id: { type: 'string' } }, additionalProperties: false },
    run: async (a) => {
      const number = str(a, 'number');
      const id = str(a, 'id');
      if (!number && !id) throw new HttpError(400, 'Provide number or id.');
      const order = await prisma.order.findFirst({
        where: number ? { number } : { id: id! },
        include: {
          items: true,
          payments: { select: { id: true, provider: true, status: true, amountCents: true, createdAt: true } },
          events: { orderBy: { createdAt: 'desc' }, take: 20 },
        },
      });
      if (!order) throw new HttpError(404, 'No order matches that number/id.');
      return { order };
    },
  },
  {
    name: 'list_publishers',
    description: 'List publishers (the Partner model), optionally by status. Newest first.',
    scope: 'agent:read', mutating: false,
    inputSchema: { type: 'object', properties: { status: { type: 'string', description: 'PartnerStatus value.' }, search: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 } }, additionalProperties: false },
    run: async (a) => {
      const where: Record<string, unknown> = {};
      const status = str(a, 'status'); if (status) where.status = status;
      const s = str(a, 'search'); if (s) where.OR = [{ name: { contains: s, mode: 'insensitive' } }, { slug: { contains: s, mode: 'insensitive' } }, { contactEmail: { contains: s, mode: 'insensitive' } }];
      const take = Math.min(200, int(a, 'limit', 50));
      const publishers = await prisma.partner.findMany({ where, orderBy: { createdAt: 'desc' }, take,
        select: { id: true, slug: true, name: true, status: true, contactEmail: true, contactName: true, commissionBps: true, createdAt: true, _count: { select: { listings: true } } } });
      return { total: publishers.length, publishers };
    },
  },
  {
    name: 'list_listings',
    description: 'List catalog listings (comics), newest first. Filter by status, publisher, or a title/series search.',
    scope: 'agent:read', mutating: false,
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', description: 'ListingStatus value (DRAFT, PUBLISHED, ...).' },
        partnerId: { type: 'string', description: 'Publisher id.' },
        search: { type: 'string', description: 'Match on title, series name, or catalog key.' },
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        offset: { type: 'integer', minimum: 0, default: 0 },
      },
      additionalProperties: false,
    },
    run: async (a) => {
      const where: Record<string, unknown> = {};
      const status = str(a, 'status'); if (status) where.status = status;
      const pid = str(a, 'partnerId'); if (pid) where.partnerId = pid;
      const s = str(a, 'search');
      if (s) where.OR = [{ title: { contains: s, mode: 'insensitive' } }, { seriesName: { contains: s, mode: 'insensitive' } }, { catalogKey: { contains: s, mode: 'insensitive' } }];
      const take = Math.min(200, int(a, 'limit', 50));
      const skip = Math.max(0, int(a, 'offset', 0));
      const [total, listings] = await Promise.all([
        prisma.listing.count({ where }),
        prisma.listing.findMany({ where, orderBy: { createdAt: 'desc' }, take, skip,
          select: { id: true, catalogKey: true, title: true, seriesName: true, issueNumber: true, format: true, status: true, msrpCents: true, inventoryUnits: true, partnerId: true, publishedAt: true, createdAt: true } }),
      ]);
      return { total, listings };
    },
  },
  {
    name: 'list_retailers',
    description: 'List comic-shop retailers, optionally by status. Newest first.',
    scope: 'agent:read', mutating: false,
    inputSchema: { type: 'object', properties: { status: { type: 'string', description: 'RetailerStatus value.' }, search: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 } }, additionalProperties: false },
    run: async (a) => {
      const where: Record<string, unknown> = {};
      const status = str(a, 'status'); if (status) where.status = status;
      const s = str(a, 'search'); if (s) where.OR = [{ name: { contains: s, mode: 'insensitive' } }, { contactEmail: { contains: s, mode: 'insensitive' } }, { slug: { contains: s, mode: 'insensitive' } }];
      const take = Math.min(200, int(a, 'limit', 50));
      const retailers = await prisma.retailer.findMany({ where, orderBy: { createdAt: 'desc' }, take,
        select: { id: true, slug: true, name: true, status: true, contactEmail: true, contactName: true, taxExempt: true, creditCents: true, createdAt: true } });
      return { total: retailers.length, retailers };
    },
  },
  {
    name: 'get_settings',
    description: 'All app settings. Encrypted values are redacted (shown as "[encrypted]").',
    scope: 'agent:read', mutating: false,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: async () => {
      const rows = await prisma.setting.findMany({ orderBy: { key: 'asc' } });
      return { settings: rows.map((r) => ({ key: r.key, value: r.encrypted ? '[encrypted]' : r.value, encrypted: r.encrypted, updatedAt: r.updatedAt })) };
    },
  },
  {
    name: 'run_sql',
    description: "Run one read-only SQL query (SELECT / WITH / EXPLAIN) against the PostgreSQL database and get rows back. One statement, up to 500 rows; write keywords are refused. Prisma model tables are quoted PascalCase, e.g. SELECT * FROM \"Order\" LIMIT 5.",
    scope: 'agent:read', mutating: false,
    inputSchema: { type: 'object', properties: { sql: { type: 'string', minLength: 6, maxLength: 4000 }, maxRows: { type: 'integer', minimum: 1, maximum: 500, default: 200 } }, required: ['sql'], additionalProperties: false },
    run: async (a) => {
      const sql = (str(a, 'sql') || '').trim();
      const maxRows = Math.min(500, int(a, 'maxRows', 200));
      if (!READONLY_SQL.test(sql)) throw new HttpError(400, 'Only SELECT / WITH / EXPLAIN queries are allowed.');
      if (/;/.test(sql.replace(/;\s*$/, ''))) throw new HttpError(400, 'Only a single statement is allowed.');
      if (FORBIDDEN_SQL.test(sql)) throw new HttpError(400, 'Write keywords are not allowed.');
      let rows: unknown[];
      try { rows = (await prisma.$queryRawUnsafe(sql)) as unknown[]; }
      catch (e) { throw new HttpError(400, `Query error: ${e instanceof Error ? e.message : String(e)}`); }
      // BigInt (from COUNT(*) etc.) is not JSON-serializable — stringify it.
      const safe = JSON.parse(JSON.stringify(rows.slice(0, maxRows), (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));
      return { rowCount: rows.length, rows: safe, truncated: rows.length > maxRows };
    },
  },

  // ── Guarded writes (agent:write + confirm:true) ──────────────────────────────
  {
    name: 'set_user_active',
    description: 'Enable or disable an account. Disabling signs the account out everywhere.',
    scope: 'agent:write', mutating: true,
    inputSchema: { type: 'object', properties: { email: { type: 'string' }, id: { type: 'string' }, active: { type: 'boolean' }, confirm: { type: 'boolean', description: 'Must be true.' } }, required: ['active', 'confirm'], additionalProperties: false },
    run: async (a) => {
      requireConfirm(a);
      if (typeof a.active !== 'boolean') throw new HttpError(400, 'active must be a boolean.');
      const where = userWhere(a);
      const data: Record<string, unknown> = { active: a.active };
      if (a.active === false) data.sessionVersion = { increment: 1 }; // force sign-out everywhere
      const user = await prisma.user.update({ where: where as never, data, select: { id: true, email: true, active: true } }).catch(() => null);
      if (!user) throw new HttpError(404, 'No user matched.');
      return { user };
    },
  },
  {
    name: 'set_order_status',
    description: 'Set an order\'s fulfillment status (OrderStatus) by number or id.',
    scope: 'agent:write', mutating: true,
    inputSchema: { type: 'object', properties: { number: { type: 'string' }, id: { type: 'string' }, status: { type: 'string', description: 'OrderStatus value.' }, confirm: { type: 'boolean' } }, required: ['status', 'confirm'], additionalProperties: false },
    run: async (a) => {
      requireConfirm(a);
      const status = str(a, 'status'); if (!status) throw new HttpError(400, 'status is required.');
      const number = str(a, 'number'); const id = str(a, 'id');
      if (!number && !id) throw new HttpError(400, 'Provide number or id.');
      const existing = await prisma.order.findFirst({ where: number ? { number } : { id: id! }, select: { id: true } });
      if (!existing) throw new HttpError(404, 'No order matched.');
      const order = await prisma.order.update({ where: { id: existing.id }, data: { status: status as never }, select: { id: true, number: true, status: true } });
      return { order };
    },
  },
  {
    name: 'set_publisher_status',
    description: 'Set a publisher (Partner) status by id.',
    scope: 'agent:write', mutating: true,
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string', description: 'PartnerStatus value.' }, confirm: { type: 'boolean' } }, required: ['id', 'status', 'confirm'], additionalProperties: false },
    run: async (a) => {
      requireConfirm(a);
      const id = str(a, 'id'); const status = str(a, 'status');
      if (!id || !status) throw new HttpError(400, 'id and status are required.');
      const p = await prisma.partner.update({ where: { id }, data: { status: status as never }, select: { id: true, name: true, status: true } }).catch(() => null);
      if (!p) throw new HttpError(404, 'No publisher matched.');
      return { publisher: p };
    },
  },
  {
    name: 'set_listing_status',
    description: 'Set a catalog listing status (ListingStatus) by id.',
    scope: 'agent:write', mutating: true,
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string', description: 'ListingStatus value.' }, confirm: { type: 'boolean' } }, required: ['id', 'status', 'confirm'], additionalProperties: false },
    run: async (a) => {
      requireConfirm(a);
      const id = str(a, 'id'); const status = str(a, 'status');
      if (!id || !status) throw new HttpError(400, 'id and status are required.');
      const l = await prisma.listing.update({ where: { id }, data: { status: status as never }, select: { id: true, catalogKey: true, title: true, status: true } }).catch(() => null);
      if (!l) throw new HttpError(404, 'No listing matched.');
      return { listing: l };
    },
  },
  {
    name: 'set_setting',
    description: 'Create or update a non-encrypted app setting (key + JSON value). Refuses to overwrite an encrypted setting.',
    scope: 'agent:write', mutating: true,
    inputSchema: { type: 'object', properties: { key: { type: 'string', minLength: 1 }, value: {}, confirm: { type: 'boolean' } }, required: ['key', 'value', 'confirm'], additionalProperties: false },
    run: async (a) => {
      requireConfirm(a);
      const key = str(a, 'key'); if (!key) throw new HttpError(400, 'key is required.');
      const existing = await prisma.setting.findUnique({ where: { key }, select: { encrypted: true } });
      if (existing?.encrypted) throw new HttpError(409, 'That setting is encrypted and cannot be set through the agent API.');
      const value = a.value as never;
      const row = await prisma.setting.upsert({ where: { key }, create: { key, value, encrypted: false }, update: { value }, select: { key: true, value: true, updatedAt: true } });
      return { setting: row };
    },
  },
];

// ── Router ───────────────────────────────────────────────────────────────────

const router = Router();

// GET /api/agent/v1 — identity
router.get('/v1', (req: Request, res: Response) => {
  const auth = authenticate(req);
  res.json({ ok: true, service: 'comicbistro', version: AGENT_VERSION, key: { name: auth.keyName, scopes: auth.scopes }, tools: TOOLS.length, catalog: '/api/agent/v1/tools' });
});

// GET /api/agent/v1/tools — catalog
router.get('/v1/tools', (req: Request, res: Response) => {
  const auth = authenticate(req);
  res.json({ version: AGENT_VERSION, scopes: auth.scopes, tools: TOOLS.map((t) => ({ name: t.name, description: t.description, scope: t.scope, mutating: t.mutating, inputSchema: t.inputSchema })) });
});

// POST /api/agent/v1/tools/:name — run
router.post('/v1/tools/:name', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = authenticate(req);
    const name = String(req.params.name);
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) throw new HttpError(404, `No tool named "${name}".`);
    if (tool.scope === 'agent:write' && !auth.scopes.includes('agent:write')) throw new HttpError(403, 'This tool needs agent:write; this key is read-only.');
    const args = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? (req.body as Args) : {};
    const result = await tool.run(args);
    res.json({ ok: true, tool: name, result });
  } catch (e) {
    if (e instanceof HttpError) {
      return res.status(e.status).json({ ok: false, tool: req.params.name, error: { code: codeFor(e.status), message: e.message, details: e.details } });
    }
    next(e);
  }
});

function codeFor(status: number): string {
  switch (status) {
    case 400: return 'invalid_arguments';
    case 401: return 'unauthorized';
    case 403: return 'insufficient_scope';
    case 404: return 'not_found';
    case 409: return 'confirmation_required';
    case 503: return 'unconfigured';
    default: return 'error';
  }
}

export default router;
