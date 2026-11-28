import { randomInt } from 'node:crypto';

/** An order number (wholesale and shop alike): CB-<time>-<4 digits>. */
export function newOrderNumber(): string {
  return `CB-${Date.now().toString(36).toUpperCase()}-${randomInt(1000, 9999)}`;
}
