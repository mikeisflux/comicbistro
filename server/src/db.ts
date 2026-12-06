import 'dotenv/config';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';
import { isProd } from './config.js';
import { currentWorld, DEMO_MODELS, DEMO_VIA } from './lib/demo-context.js';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);

const base = new PrismaClient({
  adapter,
  log: isProd ? ['warn', 'error'] : ['query', 'warn', 'error'],
});

// ---------------------------------------------------------------------------
// The demo sandbox (lib/demo-context.ts). Every query on a table that carries
// the `demo` flag is narrowed to the world the request is in, and everything
// created inside the sandbox is flagged, nested creates included.
// ---------------------------------------------------------------------------

type Field = { name: string; kind: string; type: string };
const dataModel = (base as unknown as { _runtimeDataModel: { models: Record<string, { fields: Field[] }> } })._runtimeDataModel;
/** model → relation field → the model on the other side. */
const relations = new Map<string, Map<string, string>>();
for (const [model, def] of Object.entries(dataModel?.models ?? {})) {
  relations.set(model, new Map(def.fields.filter((f) => f.kind === 'object').map((f) => [f.name, f.type])));
}
for (const m of DEMO_MODELS) if (!relations.has(m)) throw new Error(`The demo sandbox names a table that does not exist: ${m}`);
// Every chain must really lead from the table to a flagged one, or its rows would leak between worlds.
for (const [m, chain] of Object.entries(DEMO_VIA)) {
  let at: string | undefined = m;
  for (const step of chain.split('.')) at = at ? relations.get(at)?.get(step) : undefined;
  if (!at || !DEMO_MODELS.has(at)) throw new Error(`The demo sandbox cannot follow ${m}.${chain} to a flagged table.`);
}
/** { a: { b: { demo } } } for the chain "a.b". */
const viaFilter = (chain: string, demo: boolean): Record<string, unknown> => chain.split('.').reduceRight<Record<string, unknown>>((inner, step) => ({ [step]: inner }), { demo });
if (!relations.size) throw new Error('The database client did not expose its data model; the demo sandbox cannot be kept apart.');

const SCOPED = new Set(['findMany', 'findFirst', 'findFirstOrThrow', 'findUnique', 'findUniqueOrThrow', 'count', 'aggregate', 'groupBy', 'update', 'updateMany', 'updateManyAndReturn', 'delete', 'deleteMany', 'upsert']);
const asList = <T>(v: T | T[] | undefined | null): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** Flag a create payload, and every row created under it, as belonging to the sandbox. */
function flagCreate(model: string, data: unknown): void {
  for (const row of asList(data as Record<string, any>)) {
    if (!row || typeof row !== 'object') continue;
    if (DEMO_MODELS.has(model)) row.demo = true;
    flagNested(model, row);
  }
}
/** Walk the relation fields of a create or update payload for rows created under it. */
function flagNested(model: string, row: Record<string, any>): void {
  const rel = relations.get(model);
  if (!rel) return;
  for (const [key, value] of Object.entries(row)) {
    const child = rel.get(key);
    if (!child || !value || typeof value !== 'object') continue;
    flagCreate(child, value.create);
    flagCreate(child, value.createMany?.data);
    for (const c of asList<any>(value.connectOrCreate)) flagCreate(child, c?.create);
    for (const u of asList<any>(value.upsert)) { flagCreate(child, u?.create); if (u?.update) flagNested(child, u.update); }
    for (const u of asList<any>(value.update)) { const d = u?.data ?? u; if (d && typeof d === 'object') flagNested(child, d); }
  }
}

const scoped = base.$extends({
  name: 'demo-sandbox',
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        const world = currentWorld();
        if (world === 'all') return query(args);
        const demo = world === 'demo';
        const a = (args ?? {}) as Record<string, any>;
        if (SCOPED.has(operation)) {
          if (DEMO_MODELS.has(model)) a.where = { ...(a.where ?? {}), demo };
          else if (DEMO_VIA[model]) a.where = { ...(a.where ?? {}), AND: [...asList(a.where?.AND), viaFilter(DEMO_VIA[model]!, demo)] };
          // A payout account is a publisher's or a manager's; only a demo publisher's is in the sandbox.
          else if (model === 'PayoutAccount') a.where = { ...(a.where ?? {}), AND: [...asList(a.where?.AND), demo ? { partner: { demo: true } } : { OR: [{ partnerId: null }, { partner: { demo: false } }] }] };
        }
        if (demo) {
          if (operation === 'create' || operation === 'createMany' || operation === 'createManyAndReturn') flagCreate(model, a.data);
          else if (operation === 'upsert') { flagCreate(model, a.create); if (a.update) flagNested(model, a.update); }
          else if (operation === 'update' || operation === 'updateMany' || operation === 'updateManyAndReturn') { if (a.data) flagNested(model, a.data); }
        }
        return query(a);
      },
    },
  },
});

// The extension changes behavior, not shapes, so the rest of the code keeps the plain client's types.
export const prisma = scoped as unknown as PrismaClient;
