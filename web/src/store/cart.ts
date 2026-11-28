/**
 * The merch shop's cart. Lives in the browser (localStorage) so it survives
 * a reload; it holds only which option and how many. Prices and stock are
 * always re-read from the server when the cart is shown and at checkout.
 */
import { create } from 'zustand';

export interface CartLine { variantId: string; quantity: number }

const KEY = 'cb.shop.cart';

function read(): CartLine[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((l) => l && typeof l.variantId === 'string' && Number(l.quantity) > 0).map((l) => ({ variantId: l.variantId, quantity: Math.min(99, Math.floor(Number(l.quantity))) })) : [];
  } catch { return []; }
}

function write(lines: CartLine[]) {
  try { localStorage.setItem(KEY, JSON.stringify(lines)); } catch { /* private mode: the cart lasts for this visit */ }
}

interface CartState {
  lines: CartLine[];
  add: (variantId: string, quantity?: number) => void;
  setQuantity: (variantId: string, quantity: number) => void;
  remove: (variantId: string) => void;
  clear: () => void;
}

export const useCart = create<CartState>((set, get) => {
  const commit = (lines: CartLine[]) => { write(lines); set({ lines }); };
  return {
    lines: read(),
    add: (variantId, quantity = 1) => {
      const lines = [...get().lines];
      const hit = lines.find((l) => l.variantId === variantId);
      if (hit) hit.quantity = Math.min(99, hit.quantity + quantity);
      else lines.push({ variantId, quantity: Math.min(99, quantity) });
      commit(lines);
    },
    setQuantity: (variantId, quantity) => commit(quantity < 1 ? get().lines.filter((l) => l.variantId !== variantId) : get().lines.map((l) => (l.variantId === variantId ? { ...l, quantity: Math.min(99, Math.floor(quantity)) } : l))),
    remove: (variantId) => commit(get().lines.filter((l) => l.variantId !== variantId)),
    clear: () => commit([]),
  };
});

export const cartCount = (lines: CartLine[]) => lines.reduce((n, l) => n + l.quantity, 0);
