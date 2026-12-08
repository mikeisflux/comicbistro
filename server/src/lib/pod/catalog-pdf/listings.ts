/**
 * The catalog's listing pages: a banner for each publisher, a spotlight for
 * its lead book, and dense order cards for the rest, the way a distributor's
 * monthly order book reads. Every card carries what a shop needs to order:
 * the order code, the cover price, the credits and the specs.
 */
import { ean13Modules, normalizeBarcode } from '../barcodes.js';
import { BLEED, C, F, TAB_COLORS, addPage, burst, clean, cropMarks, dayShort, fitLine, halftone, money, para, slantBand, stamp, type Cmyk, type Doc, type PageSpec } from './kit.js';

export interface Title {
  id: string; code: string; title: string; issue: string | null; cover: string | null; variant: boolean;
  publisher: string; publisherId: string; format: string; pages: number | null; color: string | null; rating: string | null;
  synopsis: string; description: string; writer: string | null; artist: string | null; coverArtist: string | null;
  msrpCents: number; upc: string | null; incentive: string | null; pic: Buffer | null;
}
export interface Cycle { name: string; catalogDate: Date; focDate: Date; inStoreDate: Date }
export interface Ctx { doc: Doc; spec: PageSpec; cycle: Cycle; m: number; top: number; bottom: number; pageNo: number; compact: boolean }

const FORMAT_SHORT: Record<string, string> = { comic: 'COMIC', trade: 'TPB', hardcover: 'HC', magazine: 'MAG', digest: 'DIGEST', graphic_novel: 'GN', one_shot: 'ONE-SHOT' };
const isOne = (t: Title) => /^0*1$/.test((t.issue ?? '').trim());
export const fullName = (t: Title) => `${t.title}${t.issue ? ` #${t.issue}` : ''}`;

/** "(W) Writer (A) Artist (CA) Cover artist", the shorthand every order book uses. */
function credits(t: Title): string {
  return [t.writer && `(W) ${t.writer}`, t.artist && `(A) ${t.artist}`, t.coverArtist && `(CA) ${t.coverArtist}`].filter(Boolean).join('  ');
}
function specs(t: Title): string {
  return [FORMAT_SHORT[t.format] ?? t.format.toUpperCase(), t.pages ? `${t.pages} PGS` : null, t.color === 'bw' ? 'B&W' : 'FC', t.rating ? t.rating.toUpperCase() : null].filter(Boolean).join('  ·  ');
}

/** A cover in a frame, with the offset block behind it that makes it sit off the page. */
export function drawCover(doc: Doc, t: { pic: Buffer | null; title: string }, x: number, y: number, w: number, h: number, shadow: Cmyk | null = C.honey, off = 3): void {
  if (shadow) doc.rect(x + off, y + off, w, h).fill(shadow);
  let drawn = false;
  if (t.pic) {
    try { doc.save().rect(x, y, w, h).clip().image(t.pic, x, y, { cover: [w, h], align: 'center', valign: 'center' }).restore(); drawn = true; } catch { doc.restore(); }
  }
  if (!drawn) {
    doc.rect(x, y, w, h).fill(C.ink);
    halftone(doc, x, y, w, h, C.red, { step: 7, max: 2.6, from: 'br' });
    para(doc, clean(t.title).toUpperCase(), x + 6, y + 8, w - 12, h - 16, { font: F.display, size: Math.max(7, w / 9), color: C.honey, lineGap: 0 });
  }
  doc.lineWidth(0.8).strokeColor(C.black).rect(x, y, w, h).stroke();
}

function tags(t: Title): { text: string; color: Cmyk; ink: Cmyk }[] {
  const out: { text: string; color: Cmyk; ink: Cmyk }[] = [];
  if (isOne(t) && !t.variant) out.push({ text: 'NEW #1', color: C.red, ink: C.paper });
  if (t.variant) out.push({ text: 'VARIANT', color: C.teal, ink: C.paper });
  if (t.incentive) out.push({ text: `INCENTIVE ${t.incentive}`, color: C.honey, ink: C.black });
  if (t.rating && /mature|adult|18/i.test(t.rating)) out.push({ text: 'MATURE', color: C.black, ink: C.paper });
  return out;
}
function drawTags(doc: Doc, t: Title, x: number, y: number, maxW: number): number {
  let cx = x;
  for (const g of tags(t)) {
    doc.font(F.black).fontSize(5.6);
    const w = doc.widthOfString(g.text, { characterSpacing: 0.5 }) + 8;
    if (cx + w > x + maxW) break;
    slantBand(doc, cx, y, w, 9.5, g.color, 2.5);
    doc.fillColor(g.ink).text(g.text, cx + 4, y + 2.1, { lineBreak: false, characterSpacing: 0.5 });
    cx += w + 3;
  }
  return cx > x ? 13 : 0;
}

/** The black box a shop reads the order code from. */
function codeBox(doc: Doc, code: string, x: number, y: number, h: number, size: number): number {
  doc.font(F.black).fontSize(size);
  const w = doc.widthOfString(code, { characterSpacing: 0.6 }) + h * 0.9;
  doc.rect(x, y, w, h).fill(C.black);
  doc.fillColor(C.honey).text(code, x + h * 0.45, y + (h - size) / 2 - size * 0.12, { lineBreak: false, characterSpacing: 0.6 });
  return w;
}

function barcode(doc: Doc, upc: string | null, x: number, y: number, h: number): number {
  if (!upc) return 0;
  let code: string;
  try { code = normalizeBarcode(upc).code; } catch { return 0; }
  const bits = ean13Modules(code); const mw = 0.82; const w = (bits.length + 14) * mw;
  doc.rect(x, y, w, h + 9).fill(C.paper);
  doc.fillColor(C.black);
  for (let i = 0; i < bits.length; i++) if (bits[i] === '1') doc.rect(x + (7 + i) * mw, y + 2, mw, h - 2).fill();
  doc.font(F.bodyMid).fontSize(5.5).fillColor(C.black).text(code, x, y + h + 1.5, { width: w, align: 'center', lineBreak: false });
  return w;
}

// ---------------------------------------------------------------------------
// Page furniture
// ---------------------------------------------------------------------------

export const rightHand = (pageNo: number) => pageNo % 2 === 1;

/** Start a listings page: the running head, the publisher's index tab on the outer edge, and the folio. */
export function listingPage(c: Ctx, publisher: string, tab: number): void {
  const { doc, spec, m } = c;
  addPage(doc, spec); c.pageNo++;
  const right = rightHand(c.pageNo);
  doc.rect(-BLEED, -BLEED, spec.w + BLEED * 2, 30 + BLEED).fill(C.ink);
  halftone(doc, right ? spec.w - 150 : -BLEED, -BLEED, 150 + BLEED, 30 + BLEED, C.red, { step: 6, max: 2.2, from: right ? 'r' : 'tl', opacity: 0.9 });
  fitLine(doc, clean(publisher).toUpperCase(), right ? m : m + 110, 10, spec.w - m * 2 - 110, { font: F.display, size: 11, color: C.honey, tracking: 1.2, align: right ? 'left' : 'right' });
  doc.font(F.black).fontSize(7).fillColor(C.paper).text(clean(c.cycle.name).toUpperCase(), right ? spec.w - m - 100 : m, 12, { width: 100, align: right ? 'right' : 'left', characterSpacing: 1.4, lineBreak: false });
  // index tab: each publisher sits a notch lower on the outer edge, so a thumb finds it
  const th = 62, ty = 52 + (tab % 9) * (th + 6), tw = 15, tx = right ? spec.w - tw : 0;
  const color = TAB_COLORS[tab % TAB_COLORS.length]!;
  doc.rect(right ? tx : -BLEED, ty, tw + BLEED, th).fill(color);
  doc.save().rotate(right ? 90 : -90, { origin: [tx + tw / 2, ty + th / 2] });
  fitLine(doc, clean(publisher).toUpperCase(), tx + tw / 2 - th / 2 + 4, ty + th / 2 - 3.4, th - 8, { font: F.black, size: 6, min: 4, color: color === C.honey ? C.black : C.paper, tracking: 0.6, align: 'center' });
  doc.restore();
  footer(c, `ORDER BY ${dayShort(c.cycle.focDate)}  ·  IN STORES ${dayShort(c.cycle.inStoreDate)}`);
}

export function footer(c: Ctx, text: string): void {
  const { doc, spec, m } = c; const right = rightHand(c.pageNo); const y = spec.h - 30;
  doc.lineWidth(0.6).strokeColor(C.black).moveTo(m, y).lineTo(spec.w - m, y).stroke();
  doc.rect(right ? spec.w - m - 26 : m, y, 26, 16).fill(C.black);
  doc.font(F.black).fontSize(8.5).fillColor(C.honey).text(String(c.pageNo), right ? spec.w - m - 26 : m, y + 4, { width: 26, align: 'center', lineBreak: false });
  doc.font(F.black).fontSize(6).fillColor(C.smoke).text(text, m + 34, y + 5.5, { width: spec.w - m * 2 - 68, align: right ? 'right' : 'left', characterSpacing: 1, lineBreak: false });
  doc.font(F.black).fontSize(6).fillColor(C.smoke).text('COMICBISTRO.COM', right ? m : spec.w - m - 120, y + 5.5, { width: 120, align: right ? 'left' : 'right', characterSpacing: 1, lineBreak: false });
}

const BANNER_H = 54;
function banner(c: Ctx, y: number, publisher: string, count: number, tab: number): void {
  const { doc, spec, m } = c; const w = spec.w - m * 2; const color = TAB_COLORS[tab % TAB_COLORS.length]!;
  doc.rect(m + 4, y + 4, w, BANNER_H).fill(color);
  doc.rect(m, y, w, BANNER_H).fill(C.black);
  halftone(doc, m + w - 190, y, 190, BANNER_H, color, { step: 6.5, max: 2.6, from: 'r' });
  fitLine(doc, clean(publisher).toUpperCase(), m + 14, y + 12, w - 150, { font: F.display, size: 27, min: 13, color: C.honey, tracking: 0.3 });
  const label = `${count} ${count === 1 ? 'TITLE' : 'TITLES'}`;
  doc.font(F.black).fontSize(8);
  const lw = doc.widthOfString(label, { characterSpacing: 1.2 }) + 16;
  slantBand(doc, m + w - lw - 12, y + BANNER_H / 2 - 9, lw, 18, C.paper, 5);
  doc.fillColor(C.black).text(label, m + w - lw - 4, y + BANNER_H / 2 - 4, { lineBreak: false, characterSpacing: 1.2 });
}

function spotlight(c: Ctx, y: number, h: number, t: Title): void {
  const { doc, spec, m } = c; const w = spec.w - m * 2;
  doc.rect(m, y, w, h).fill(C.cream);
  halftone(doc, m + w * 0.45, y, w * 0.55, h, C.honey, { step: 8, max: 3, from: 'br', opacity: 0.55 });
  const ch = h - 22, cw = ch / 1.54, cx = m + 12, cy = y + 11;
  drawCover(doc, t, cx, cy, cw, ch, C.red, 5);
  const one = isOne(t) && !t.variant;
  burst(doc, cx + 4, cy + 6, 27, one ? C.red : C.honey, { stroke: C.black, points: 13 });
  stamp(doc, one ? '#1' : 'HOT', cx + 4, cy + (one ? 5 : 2.5), { font: F.display, size: one ? 20 : 12, color: one ? C.paper : C.black, rotate: -10 });
  if (!one) stamp(doc, 'PICK', cx + 4, cy + 13, { font: F.display, size: 12, color: C.black, rotate: -10 });

  const tx = cx + cw + 22, tw = m + w - tx - 14; let ty = y + 13;
  doc.font(F.black).fontSize(7);
  const sw = doc.widthOfString('SPOTLIGHT', { characterSpacing: 1.6 }) + 18;
  slantBand(doc, tx - 2, ty, sw, 14, C.red, 4);
  doc.fillColor(C.paper).text('SPOTLIGHT', tx + 7, ty + 3.6, { lineBreak: false, characterSpacing: 1.6 });
  ty += 20;
  const size = spec.w > 500 ? 26 : 21;
  ty += para(doc, clean(fullName(t)).toUpperCase(), tx, ty, tw, size * 2.15, { font: F.display, size, color: C.black, lineGap: -2 }) + 3;
  if (t.cover) { fitLine(doc, clean(t.cover).toUpperCase(), tx, ty, tw, { font: F.black, size: 8, color: C.red, tracking: 1 }); ty += 12; }
  const tg = drawTags(doc, t, tx, ty, tw); ty += tg;
  const cr = credits(t);
  if (cr) { ty += para(doc, clean(cr), tx, ty, tw, 22, { font: F.bold, size: 7.8, color: C.black }) + 4; }
  const bottomH = 38; const bodyBottom = y + h - 13 - bottomH - 14;
  const body = clean([t.synopsis, t.description && t.description !== t.synopsis ? t.description : ''].filter(Boolean).join('\n\n'));
  if (body) para(doc, body, tx, ty, tw, bodyBottom - ty, { font: F.body, size: 9, color: C.black, lineGap: 1.8 });
  doc.font(F.black).fontSize(6.6).fillColor(C.smoke).text(specs(t), tx, bodyBottom + 3, { width: tw, lineBreak: false, characterSpacing: 0.9 });
  // order strip
  const by = y + h - 13 - bottomH + 4;
  doc.font(F.black).fontSize(5.6).fillColor(C.smoke).text('ORDER CODE', tx, by, { lineBreak: false, characterSpacing: 1.2 });
  const cwid = codeBox(doc, t.code, tx, by + 8, 22, 13);
  doc.font(F.black).fontSize(5.6).fillColor(C.smoke).text('COVER PRICE', tx + cwid + 14, by, { lineBreak: false, characterSpacing: 1.2 });
  doc.font(F.display).fontSize(20).fillColor(C.red).text(money(t.msrpCents), tx + cwid + 14, by + 7, { lineBreak: false });
  const bw = (95 + 14) * 0.82;
  if (tw > cwid + 90 + bw) barcode(doc, t.upc, tx + tw - bw, by - 2, 24);
}

function card(c: Ctx, x: number, y: number, w: number, h: number, t: Title): void {
  const { doc } = c;
  const ch = h - 14, cw = ch / 1.54;
  drawCover(doc, t, x, y + 2, cw, ch, t.variant ? C.teal : C.honey, 3);
  const tx = x + cw + 11, tw = x + w - tx; let ty = y + 1;
  ty += drawTags(doc, t, tx, ty, tw);
  ty += para(doc, clean(fullName(t)).toUpperCase(), tx, ty, tw, 27, { font: F.display, size: 11.5, color: C.black, lineGap: -1.2 }) + 2;
  if (t.cover) { fitLine(doc, clean(t.cover).toUpperCase(), tx, ty, tw, { font: F.black, size: 6.2, color: C.red, tracking: 0.8 }); ty += 9.5; }
  const cr = credits(t);
  if (cr) ty += para(doc, clean(cr), tx, ty, tw, 17, { font: F.bold, size: 6.3, color: C.black, lineGap: 0.6 }) + 2.5;
  const stripY = y + h - 12 - 17; const specY = stripY - 10.5;
  const body = clean(t.synopsis && t.description && t.description.trim() !== t.synopsis.trim() ? `${t.synopsis}\n${t.description}` : t.synopsis || t.description);
  if (body) para(doc, body, tx, ty, tw, specY - ty - 2, { font: F.body, size: 7.1, color: C.black, lineGap: 1 });
  doc.font(F.black).fontSize(5.4).fillColor(C.smoke).text(specs(t) + (t.upc ? `  ·  UPC ${clean(t.upc)}` : ''), tx, specY, { width: tw, height: 7, ellipsis: true, characterSpacing: 0.6 });
  const used = codeBox(doc, t.code, tx, stripY, 15, 8.2);
  doc.font(F.display).fontSize(11.5).fillColor(C.red).text(money(t.msrpCents), tx + used + 6, stripY + 2.2, { width: tw - used - 6, align: 'right', lineBreak: false });
  doc.lineWidth(0.4).strokeColor(C.line).moveTo(x, y + h - 5).lineTo(x + w, y + h - 5).stroke();
}

/** Lay out every publisher's section. Returns the page each publisher starts on. */
export function listingPages(c: Ctx, groups: { publisher: string; titles: Title[] }[]): Map<string, number> {
  const { doc, spec, m } = c; const starts = new Map<string, number>();
  const gap = 12, colGap = 16, colW = (spec.w - m * 2 - colGap) / 2;
  const cardH = spec.w > 500 ? 148 : 132, spotH = spec.w > 500 ? 262 : 232;
  const limit = spec.h - c.bottom;
  let y = limit + 1; let open = false;
  const page = (pub: string, tab: number) => { if (open) cropMarks(doc, spec); listingPage(c, pub, tab); open = true; y = c.top; };
  groups.forEach((g, tab) => {
    const lead = c.compact ? null : g.titles[0]!;
    const rest = lead ? g.titles.slice(1) : g.titles;
    // a banner never sits alone at the foot of a page
    const need = BANNER_H + gap + (lead ? spotH : cardH);
    if (y + need > limit) page(g.publisher, tab);
    starts.set(g.publisher, c.pageNo);
    banner(c, y, g.publisher, g.titles.length, tab); y += BANNER_H + gap + 2;
    if (lead) { spotlight(c, y, spotH, lead); y += spotH + gap; }
    let h = 0;
    for (let i = 0; i < rest.length; i += 2) {
      if (y + cardH > limit) { page(g.publisher, tab); h = 0; }
      if (!h) {
        // rows that run to the foot of the page are stretched to end on it, not short of it
        const fit = Math.floor((limit - y + 4) / (cardH + 4)); const left = Math.ceil((rest.length - i) / 2);
        h = left >= fit ? Math.min(cardH * 1.3, (limit - y + 4) / fit - 4) : cardH;
      }
      card(c, m, y, colW, h, rest[i]!);
      if (rest[i + 1]) card(c, m + colW + colGap, y, colW, h, rest[i + 1]!);
      y += h + 4;
    }
    y += 10;
  });
  if (open) cropMarks(doc, spec);
  return starts;
}
