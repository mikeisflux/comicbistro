/**
 * The demo sandbox. A manager can open the publisher portal and the shop
 * portal as a made-up publisher and a made-up shop, with sample titles,
 * orders, boxes and statements, without touching anything real.
 *
 * The sandbox is a second world inside the same database: every table that
 * carries business data has a `demo` flag, and the database client (db.ts)
 * reads this context on every query. Outside the sandbox a query can only
 * see and change rows with demo = false; inside it, only rows with
 * demo = true, and everything it creates is flagged. So the real catalog,
 * accounting, admin lists, hourly jobs and emails never meet a demo row, and
 * nothing done in the demo can reach a real publisher, shop or dollar.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** 'demo' = inside the sandbox; 'all' = both worlds (only for finding or wiping the sandbox itself). */
export type World = 'demo' | 'all';

const store = new AsyncLocalStorage<World>();

export const currentWorld = (): World | undefined => store.getStore();
export const inDemo = (): boolean => store.getStore() === 'demo';

/**
 * A database call is lazy: it only runs when it is awaited. So a call handed
 * back out of the context would run outside it. Awaiting it here, inside,
 * keeps it in the world it was made for.
 */
function within<T>(world: World, fn: () => T): T {
  return store.run(world, () => {
    const out = fn() as unknown;
    if (out && typeof (out as PromiseLike<unknown>).then === 'function') return new Promise((resolve, reject) => { (out as PromiseLike<unknown>).then(resolve, reject); }) as T;
    return out as T;
  });
}

/** Run `fn`, and everything it awaits, inside the sandbox. */
export function runInDemo<T>(fn: () => T): T { return within('demo', fn); }

/** Run `fn` seeing both worlds. Never serve a request this way. */
export function runAcrossWorlds<T>(fn: () => T): T { return within('all', fn); }

/**
 * Tables with no flag of their own, which belong to the world of the row they hang from.
 * Each is narrowed through that relation, so a list of every file, line or payment stays in one world.
 */
/** model → the relation (or dotted chain of relations) that leads to its flagged owner. */
export const DEMO_VIA: Record<string, string> = {
  OrderItem: 'order', Payment: 'order', OrderStatusEvent: 'order', ShipmentItem: 'shipment', ListingFile: 'listing', CatalogCycleItem: 'cycle',
  PublisherAsset: 'partner', RetailerPosConnection: 'retailer', RetailerPosSync: 'connection.retailer', RetailerWebhookDelivery: 'retailer',
};

/** Tables whose rows belong to one world or the other. Their children (lines, files, events) are only ever reached through them. */
export const DEMO_MODELS = new Set([
  'Partner', 'Retailer', 'CatalogCycle', 'Listing', 'Order', 'PurchaseOrder', 'ProductionOrder',
  'PartnerLedgerEntry', 'PayoutStatement', 'Shipment', 'RetailerReturn', 'Barcode', 'ListingFee', 'PodEvent', 'MediaFile',
]);
