/**
 * Drawing kit for the catalog PDF: the page (trim, bleed, printer's marks),
 * the palette in CMYK, the site's own typefaces embedded, and the comic-book
 * furniture the layout is built from (halftone dots, bursts, slanted bands).
 *
 * All measurements are PDF points (72 to the inch). Every page is drawn with
 * its origin at the top-left corner of the TRIM, so layout code never thinks
 * about bleed; backgrounds that run off the page are drawn out to -BLEED.
 */
import PDFDocument from 'pdfkit';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export type Doc = InstanceType<typeof PDFDocument>;
export type Cmyk = [number, number, number, number];

export const BLEED = 9;          // 0.125 in
const SLUG = 18;                 // room outside the bleed for the crop marks

export const C = {
  ink: [55, 60, 65, 95] as Cmyk,        // rich espresso black
  black: [0, 0, 0, 100] as Cmyk,        // text black: one plate, stays sharp
  honey: [0, 27, 88, 0] as Cmyk,
  amber: [8, 45, 100, 0] as Cmyk,
  red: [0, 92, 88, 0] as Cmyk,
  cream: [0, 3, 11, 2] as Cmyk,
  paper: [0, 0, 0, 0] as Cmyk,
  smoke: [0, 0, 0, 55] as Cmyk,
  line: [0, 0, 0, 18] as Cmyk,
  teal: [78, 12, 38, 0] as Cmyk,
};
/** The colors publishers' index tabs cycle through. */
export const TAB_COLORS: Cmyk[] = [C.red, C.honey, C.teal, [60, 75, 0, 0], [0, 60, 100, 0], [85, 45, 0, 0]];

export const F = { display: 'display', displayMid: 'display-mid', body: 'body', bodyMid: 'body-mid', bold: 'bold', black: 'black' } as const;

export interface PageSpec { w: number; h: number; print: boolean }
export const SIZES: Record<string, { w: number; h: number; label: string }> = {
  letter: { w: 612, h: 792, label: 'Magazine, 8.5 × 11 in' },
  comic: { w: 477, h: 738, label: 'Comic, 6.625 × 10.25 in' },
};

export function newDoc(spec: PageSpec, title: string): Doc {
  const doc = new PDFDocument({ autoFirstPage: false, bufferPages: true, margin: 0, info: { Title: title, Author: 'Comic Bistro', Creator: 'Comic Bistro catalog export' } });
  const font = (pkg: string, file: string) => require.resolve(`@fontsource/${pkg}/files/${file}`);
  doc.registerFont(F.display, font('bricolage-grotesque', 'bricolage-grotesque-latin-800-normal.woff'));
  doc.registerFont(F.displayMid, font('bricolage-grotesque', 'bricolage-grotesque-latin-700-normal.woff'));
  doc.registerFont(F.body, font('inter', 'inter-latin-400-normal.woff'));
  doc.registerFont(F.bodyMid, font('inter', 'inter-latin-500-normal.woff'));
  doc.registerFont(F.bold, font('inter', 'inter-latin-700-normal.woff'));
  doc.registerFont(F.black, font('inter', 'inter-latin-800-normal.woff'));
  return doc;
}

/** Start a page. After this the origin is the trim's top-left corner. */
export function addPage(doc: Doc, spec: PageSpec): void {
  const pad = spec.print ? BLEED + SLUG : 0;
  doc.addPage({ size: [spec.w + pad * 2, spec.h + pad * 2], margin: 0 });
  if (spec.print) {
    const H = spec.h + pad * 2;
    const dict = (doc.page as unknown as { dictionary: { data: Record<string, unknown> } }).dictionary.data;
    dict.TrimBox = [pad, pad, pad + spec.w, H - pad];
    dict.BleedBox = [pad - BLEED, pad - BLEED, pad + spec.w + BLEED, H - pad + BLEED];
  }
  doc.translate(pad, pad);
}

/** Crop marks at the four corners, drawn last so nothing covers them. */
export function cropMarks(doc: Doc, spec: PageSpec): void {
  if (!spec.print) return;
  const a = BLEED + 3, b = BLEED + SLUG - 2;
  doc.save().lineWidth(0.4).strokeColor(C.black);
  for (const [x, sx] of [[0, -1], [spec.w, 1]] as const) for (const [y, sy] of [[0, -1], [spec.h, 1]] as const) {
    doc.moveTo(x + sx * a, y).lineTo(x + sx * b, y).stroke();
    doc.moveTo(x, y + sy * a).lineTo(x, y + sy * b).stroke();
  }
  doc.restore();
}

/** Fill the whole page out to the bleed. */
export function flood(doc: Doc, spec: PageSpec, color: Cmyk): void {
  doc.rect(-BLEED, -BLEED, spec.w + BLEED * 2, spec.h + BLEED * 2).fill(color);
}

/** A field of halftone dots that fade from one corner: the oldest trick in comics printing. */
export function halftone(doc: Doc, x: number, y: number, w: number, h: number, color: Cmyk, opts: { step?: number; max?: number; from?: 'br' | 'bl' | 'tr' | 'tl' | 'b' | 'r'; opacity?: number } = {}): void {
  const step = opts.step ?? 9, max = opts.max ?? 3.6, from = opts.from ?? 'br';
  doc.save().rect(x, y, w, h).clip().fillColor(color).fillOpacity(opts.opacity ?? 1);
  for (let row = 0, py = y; py < y + h + step; py += step * 0.866, row++) {
    for (let px = x + (row % 2 ? step / 2 : 0); px < x + w + step; px += step) {
      const u = (px - x) / w, v = (py - y) / h;
      const t = from === 'br' ? (u + v) / 2 : from === 'bl' ? (1 - u + v) / 2 : from === 'tr' ? (u + 1 - v) / 2 : from === 'tl' ? (2 - u - v) / 2 : from === 'b' ? v : u;
      const r = max * Math.max(0, Math.min(1, (t - 0.25) / 0.75));
      if (r > 0.25) doc.circle(px, py, r).fill();
    }
  }
  doc.restore();
}

/** A jagged starburst, for "NEW!" and "#1" callouts. */
export function burst(doc: Doc, cx: number, cy: number, r: number, fill: Cmyk, opts: { points?: number; inner?: number; rotate?: number; stroke?: Cmyk } = {}): void {
  const n = opts.points ?? 14, inner = r * (opts.inner ?? 0.74), rot = ((opts.rotate ?? -8) * Math.PI) / 180;
  doc.save();
  for (let i = 0; i < n * 2; i++) {
    const rr = i % 2 ? inner : r, a = rot + (i * Math.PI) / n;
    const px = cx + rr * Math.cos(a), py = cy + rr * Math.sin(a);
    if (i === 0) doc.moveTo(px, py); else doc.lineTo(px, py);
  }
  doc.closePath();
  if (opts.stroke) doc.lineWidth(1.6).fillAndStroke(fill, opts.stroke); else doc.fill(fill);
  doc.restore();
}

/** Text centered on a point, shrunk to fit a width, optionally tilted. */
export function stamp(doc: Doc, text: string, cx: number, cy: number, opts: { font: string; size: number; color: Cmyk; maxWidth?: number; rotate?: number; tracking?: number }): void {
  doc.save().font(opts.font);
  let size = opts.size;
  const cs = opts.tracking ?? 0;
  while (opts.maxWidth && size > 4 && doc.fontSize(size).widthOfString(text, { characterSpacing: cs }) > opts.maxWidth) size -= 0.5;
  doc.fontSize(size);
  const w = doc.widthOfString(text, { characterSpacing: cs });
  if (opts.rotate) doc.rotate(opts.rotate, { origin: [cx, cy] });
  doc.fillColor(opts.color).text(text, cx - w / 2, cy - size * 0.6, { lineBreak: false, characterSpacing: cs });
  doc.restore();
}

/** A band whose ends lean, like a comic caption box. */
export function slantBand(doc: Doc, x: number, y: number, w: number, h: number, color: Cmyk, lean = 8): void {
  doc.save().moveTo(x + lean, y).lineTo(x + w, y).lineTo(x + w - lean, y + h).lineTo(x, y + h).closePath().fill(color).restore();
}

/** One line of text that fits a width: shrinks a little, then ends in an ellipsis. */
export function fitLine(doc: Doc, text: string, x: number, y: number, w: number, opts: { font: string; size: number; color: Cmyk; min?: number; tracking?: number; align?: 'left' | 'right' | 'center' }): void {
  doc.font(opts.font);
  let size = opts.size; const min = opts.min ?? opts.size * 0.8; const cs = opts.tracking ?? 0;
  while (size > min && doc.fontSize(size).widthOfString(text, { characterSpacing: cs }) > w) size -= 0.25;
  doc.fontSize(size).fillColor(opts.color).text(text, x, y, { width: w, height: size * 1.25, ellipsis: true, lineBreak: true, characterSpacing: cs, align: opts.align ?? 'left' });
}

/** A paragraph held to a box: whatever does not fit ends in an ellipsis. Returns the height used. */
export function para(doc: Doc, text: string, x: number, y: number, w: number, maxH: number, opts: { font: string; size: number; color: Cmyk; lineGap?: number; align?: 'left' | 'justify' | 'center' }): number {
  if (maxH < opts.size) return 0;
  doc.font(opts.font).fontSize(opts.size).fillColor(opts.color);
  const o = { width: w, lineGap: opts.lineGap ?? 1.2, align: opts.align ?? 'left' } as const;
  const lineH = doc.currentLineHeight(true) + o.lineGap;
  const lines = Math.max(1, Math.floor(maxH / lineH));
  const h = Math.min(doc.heightOfString(text, o), lines * lineH);
  doc.text(text, x, y, { ...o, height: lines * lineH + 0.5, ellipsis: true });
  return h;
}

/**
 * Keep text to what the embedded typefaces can draw. They carry Western
 * European letters and ordinary punctuation; anything else (emoji, other
 * scripts) would print as an empty box, so accents the face lacks are
 * dropped to the plain letter and the rest is removed.
 */
export function clean(s: string | null | undefined): string {
  if (!s) return '';
  let out = '';
  for (const ch of s.replace(/\r/g, '').replace(/[\u2028\u2029]/g, '\n')) {
    const cp = ch.codePointAt(0)!;
    if (cp === 10 || (cp >= 32 && cp <= 126) || (cp >= 160 && cp <= 255) || '–—‘’“”•…™€'.includes(ch)) { out += ch; continue; }
    const plain = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (plain.length === 1 && plain.charCodeAt(0) >= 32 && plain.charCodeAt(0) <= 126) out += plain;
  }
  return out.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

export const money = (cents: number): string => `$${(cents / 100).toFixed(2)}`;
export const day = (d: Date): string => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const dayShort = (d: Date): string => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).toUpperCase();
