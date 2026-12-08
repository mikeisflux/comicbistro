/**
 * The pages around the listings: the front cover (your uploaded art, or one
 * the export designs from the books inside), how to order, the contents, the
 * order form at the back, and the back cover.
 */
import { BLEED, C, F, TAB_COLORS, addPage, burst, clean, cropMarks, day, fitLine, flood, halftone, money, para, slantBand, stamp, type Doc } from './kit.js';
import { drawCover, footer, fullName, rightHand, type Ctx, type Title } from './listings.js';

export interface Tier { name: string; minCents: number; discountBps: number }

function masthead(doc: Doc, x: number, y: number, w: number, onDark = true): void {
  fitLine(doc, 'COMIC BISTRO', x, y, w, { font: F.display, size: 46, min: 24, color: onDark ? C.honey : C.black, tracking: -0.5 });
  const by = y + 50;
  doc.font(F.black).fontSize(9.5);
  const bw = doc.widthOfString('THE ORDER CATALOG', { characterSpacing: 3 }) + 26;
  slantBand(doc, x, by, bw, 18, C.red, 6);
  doc.fillColor(C.paper).text('THE ORDER CATALOG', x + 13, by + 4.6, { lineBreak: false, characterSpacing: 3 });
}

/** Page 1. With uploaded art the art is the cover; the masthead and dates go over it unless asked not to. */
export function frontCover(c: Ctx, art: Buffer | null, plainArt: boolean, titles: Title[], publishers: number): void {
  const { doc, spec, m, cycle } = c;
  addPage(doc, spec); c.pageNo++;
  const W = spec.w, H = spec.h;
  let placed = false;
  if (art) {
    try { doc.save().rect(-BLEED, -BLEED, W + BLEED * 2, H + BLEED * 2).clip().image(art, -BLEED, -BLEED, { cover: [W + BLEED * 2, H + BLEED * 2], align: 'center', valign: 'center' }).restore(); placed = true; } catch { doc.restore(); }
  }
  if (placed && plainArt) { cropMarks(doc, spec); return; }
  if (placed) {
    doc.rect(-BLEED, -BLEED, W + BLEED * 2, 104 + BLEED).fill(C.ink);
    halftone(doc, W - 240, -BLEED, 240 + BLEED, 104 + BLEED, C.red, { step: 7, max: 2.8, from: 'r' });
    masthead(doc, m, 20, W - m * 2 - 150);
    doc.rect(-BLEED, H - 46, W + BLEED * 2, 46 + BLEED).fill(C.ink);
  } else {
    flood(doc, spec, C.ink);
    halftone(doc, -BLEED, H * 0.3, W + BLEED * 2, H * 0.7 + BLEED, C.red, { step: 11, max: 4.6, from: 'br', opacity: 0.9 });
    halftone(doc, -BLEED, -BLEED, W * 0.6, H * 0.4, C.amber, { step: 9, max: 3.2, from: 'tl', opacity: 0.35 });
    masthead(doc, m, 34, W - m * 2 - 130);
    // a fan of the books inside
    const picks = titles.filter((t) => t.pic).slice(0, 5);
    const cw = W * 0.34, ch = cw * 1.54, cx = W / 2, cy = H * 0.5;
    const fan = picks.length ? picks : titles.slice(0, 3);
    fan.forEach((t, i) => {
      const k = i - (fan.length - 1) / 2;
      doc.save().rotate(k * 9, { origin: [cx, cy + ch * 0.9] });
      drawCover(doc, t, cx - cw / 2 + k * cw * 0.42, cy - ch / 2 + Math.abs(k) * 10, cw, ch, C.black, 6);
      doc.restore();
    });
    // the issue name, big, the way a magazine dates itself
    doc.rect(-BLEED, H - 196, W * 0.72 + BLEED, 104).fill(C.honey);
    fitLine(doc, clean(cycle.name).toUpperCase(), m, H - 188, W * 0.72 - m - 14, { font: F.display, size: 82, min: 30, color: C.black, tracking: -1.5 });
    doc.rect(-BLEED, H - 46, W + BLEED * 2, 46 + BLEED).fill(C.black);
  }
  burst(doc, W - m - 52, placed ? 54 : 78, 56, C.honey, { stroke: C.black, points: 16, rotate: -6 });
  stamp(doc, String(titles.length), W - m - 52, placed ? 44 : 68, { font: F.display, size: 30, color: C.black, rotate: -8, maxWidth: 80 });
  stamp(doc, titles.length === 1 ? 'BOOK' : 'BOOKS', W - m - 50, placed ? 66 : 90, { font: F.black, size: 8.5, color: C.black, rotate: -8, tracking: 1.4 });
  stamp(doc, `${publishers} ${publishers === 1 ? 'PUBLISHER' : 'PUBLISHERS'}`, W - m - 49, placed ? 77 : 101, { font: F.black, size: 5.8, color: C.red, rotate: -8, tracking: 0.8, maxWidth: 84 });
  if (placed) fitLine(doc, clean(cycle.name).toUpperCase(), m, H - 37, W * 0.4, { font: F.display, size: 22, min: 12, color: C.honey });
  fitLine(doc, `FINAL ORDERS DUE ${day(cycle.focDate).toUpperCase()}   ·   IN STORES ${day(cycle.inStoreDate).toUpperCase()}`, placed ? W * 0.42 : m, H - 29, placed ? W * 0.58 - m : W - m * 2, { font: F.black, size: 8, min: 5, color: C.paper, tracking: 1.2, align: placed ? 'right' : 'left' });
  cropMarks(doc, spec);
}

function heading(c: Ctx, kicker: string, title: string, y: number): number {
  const { doc, spec, m } = c;
  doc.font(F.black).fontSize(7.5).fillColor(C.red).text(kicker, m, y, { characterSpacing: 2.4, lineBreak: false });
  fitLine(doc, title, m, y + 12, spec.w - m * 2, { font: F.display, size: 44, min: 26, color: C.black, tracking: -0.8 });
  doc.rect(m, y + 64, 70, 5).fill(C.honey);
  return y + 86;
}

/** Page 2: the dates that matter, how ordering works, and what the discounts are. */
export function howToOrder(c: Ctx, tiers: Tier[]): void {
  const { doc, spec, m, cycle } = c; const w = spec.w - m * 2;
  addPage(doc, spec); c.pageNo++;
  flood(doc, spec, C.cream);
  halftone(doc, -BLEED, spec.h * 0.55, spec.w + BLEED * 2, spec.h * 0.45 + BLEED, C.honey, { step: 10, max: 3.6, from: 'bl', opacity: 0.5 });
  let y = heading(c, 'START HERE', 'HOW TO ORDER', 46);
  const dates: [string, Date, typeof C.red][] = [['CATALOG OUT', cycle.catalogDate, C.black], ['FINAL ORDERS DUE', cycle.focDate, C.red], ['IN STORES', cycle.inStoreDate, C.teal]];
  const bw = (w - 20) / 3;
  dates.forEach(([label, d, color], i) => {
    const x = m + i * (bw + 10);
    doc.rect(x + 4, y + 4, bw, 68).fill(C.black);
    doc.rect(x, y, bw, 68).fill(color);
    doc.font(F.black).fontSize(7).fillColor(color === C.black ? C.honey : C.paper).text(label, x + 11, y + 11, { characterSpacing: 1.6, lineBreak: false });
    fitLine(doc, d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).toUpperCase(), x + 11, y + 23, bw - 22, { font: F.display, size: 27, min: 16, color: C.paper });
    doc.font(F.bold).fontSize(8).fillColor(C.paper).text(String(d.getUTCFullYear()), x + 11, y + 52, { lineBreak: false });
  });
  y += 96;
  const steps: [string, string][] = [
    ['Find your books', 'Every book in this catalog has an ORDER CODE in a black box. That code is all you need: it never changes, and each cover of an issue has its own.'],
    ['Place your order', 'Sign in at comicbistro.com and open the wholesale catalog. Type quantities next to the codes, or fill in the order form at the back of this catalog and upload it. There is no minimum order.'],
    ['Change it until the cutoff', `Your order stays open until ${day(cycle.focDate)}. Add to it, cut it or cancel it any time before then. After the cutoff the books are printed to your count.`],
    ['Get your box', `We print, pack and ship one box, one invoice. Books are due in stores ${day(cycle.inStoreDate)}. Damaged or missing copies are claimed from the order in your account.`],
  ];
  const colW = (w - 22) / 2;
  steps.forEach(([t, body], i) => {
    const x = m + (i % 2) * (colW + 22), sy = y + Math.floor(i / 2) * 104;
    burst(doc, x + 19, sy + 19, 21, C.red, { stroke: C.black, points: 11, rotate: i * 13 });
    stamp(doc, String(i + 1), x + 19, sy + 17.5, { font: F.display, size: 19, color: C.paper });
    fitLine(doc, t.toUpperCase(), x + 48, sy + 3, colW - 50, { font: F.display, size: 15, min: 9, color: C.black });
    para(doc, body, x + 48, sy + 23, colW - 50, 76, { font: F.body, size: 8.8, color: C.black, lineGap: 2 });
  });
  y += 220;
  if (tiers.length) {
    doc.font(F.black).fontSize(7.5).fillColor(C.red).text('YOUR DISCOUNT', m, y, { characterSpacing: 2.4, lineBreak: false });
    doc.font(F.display).fontSize(20).fillColor(C.black).text('THE BIGGER THE ORDER, THE BIGGER THE DISCOUNT', m, y + 11, { width: w, lineBreak: false });
    y += 42;
    const tw = (w - (tiers.length - 1) * 10) / tiers.length;
    tiers.forEach((t, i) => {
      const x = m + i * (tw + 10);
      doc.rect(x, y, tw, 74).fill(C.paper); doc.lineWidth(1.4).strokeColor(C.black).rect(x, y, tw, 74).stroke();
      doc.rect(x, y, tw, 17).fill(C.black);
      fitLine(doc, clean(t.name).toUpperCase(), x + 8, y + 5, tw - 16, { font: F.black, size: 7, color: C.honey, tracking: 1.4 });
      const pct = `${Math.round(t.discountBps / 100)}%`;
      const pw = doc.font(F.display).fontSize(30).widthOfString(pct);
      doc.fillColor(C.red).text(pct, x + 8, y + 22, { lineBreak: false });
      doc.font(F.black).fontSize(7).fillColor(C.black).text('OFF COVER', x + 8 + pw + 5, y + 40, { lineBreak: false, characterSpacing: 1 });
      doc.font(F.bodyMid).fontSize(7.2).fillColor(C.smoke).text(t.minCents ? `Orders from ${money(t.minCents)} at cover price` : 'Every order, from the first copy', x + 8, y + 58, { width: tw - 16, lineBreak: false });
    });
    y += 92;
  }
  // how to read a listing
  doc.font(F.black).fontSize(7.5).fillColor(C.red).text('READING A LISTING', m, y, { characterSpacing: 2.4, lineBreak: false });
  const key: [string, string][] = [['(W) (A) (CA)', 'Writer, artist, cover artist'], ['FC  ·  B&W', 'Full color or black and white inside'], ['PGS', 'Page count'], ['NEW #1', 'First issue of a series'], ['VARIANT', 'Another cover of the same issue, ordered on its own code'], ['INCENTIVE 1:10', 'Earned: one copy for every ten of the qualifying cover']];
  const kw = (w - 16) / 2;
  key.forEach(([k, v], i) => {
    const x = m + (i % 2) * (kw + 16), ky = y + 14 + Math.floor(i / 2) * 15;
    doc.font(F.black).fontSize(7).fillColor(C.black).text(k, x, ky, { width: 78, lineBreak: false, characterSpacing: 0.5 });
    doc.font(F.body).fontSize(7.6).fillColor(C.black).text(v, x + 82, ky - 0.4, { width: kw - 84, lineBreak: false });
  });
  footer(c, 'NO MINIMUM ORDER  ·  ONE BOX  ·  ONE INVOICE');
  cropMarks(doc, spec);
}

/** Page 3 is held empty until the listings are laid out, then filled with the page numbers. */
export function contentsPage(c: Ctx): number {
  addPage(c.doc, c.spec); c.pageNo++;
  return c.pageNo;
}
export function fillContents(c: Ctx, pageIndex: number, pageNo: number, entries: { publisher: string; count: number; page: number; lead?: Title }[], extras: { label: string; page: number }[]): void {
  const { doc, spec, m } = c; const w = spec.w - m * 2;
  doc.switchToPage(pageIndex);
  const keep = c.pageNo; c.pageNo = pageNo;
  halftone(doc, spec.w * 0.5, -BLEED, spec.w * 0.5 + BLEED, 190, C.honey, { step: 9, max: 3.4, from: 'tr', opacity: 0.6 });
  let y = heading(c, 'INSIDE THIS CATALOG', 'CONTENTS', 46);
  const all = [...entries.map((e) => ({ label: clean(e.publisher).toUpperCase(), sub: `${e.count} ${e.count === 1 ? 'title' : 'titles'}`, page: e.page })), ...extras.map((e) => ({ label: e.label, sub: '', page: e.page }))];
  const room = spec.h - c.bottom - y; const cols = all.length * 22 > room ? 2 : 1;
  const perCol = Math.ceil(all.length / cols); const rowH = Math.max(11, Math.min(24, room / perCol));
  const colW = (w - (cols - 1) * 24) / cols; const size = Math.min(13, rowH * 0.58);
  all.forEach((e, i) => {
    const col = Math.floor(i / perCol), x = m + col * (colW + 24), ry = y + (i % perCol) * rowH;
    const tab = TAB_COLORS[i % TAB_COLORS.length]!;
    doc.rect(x, ry + 1, 5, rowH - 5).fill(i < entries.length ? tab : C.black);
    doc.font(F.display).fontSize(size);
    const pw = 30; const lw = Math.min(doc.widthOfString(e.label), colW - pw - 80);
    fitLine(doc, e.label, x + 12, ry + (rowH - size) / 2 - 2, colW - pw - 80, { font: F.display, size, min: size * 0.7, color: C.black });
    if (e.sub) doc.font(F.bodyMid).fontSize(Math.min(7.5, size * 0.62)).fillColor(C.smoke).text(e.sub, x + 12 + lw + 8, ry + rowH / 2 - 5, { lineBreak: false });
    doc.save().lineWidth(0.6).strokeColor(C.line).dash(1, { space: 2.5 }).moveTo(x + 12 + lw + (e.sub ? 52 : 8), ry + rowH / 2 + 1).lineTo(x + colW - pw - 4, ry + rowH / 2 + 1).stroke().restore();
    doc.rect(x + colW - pw, ry + 1, pw, rowH - 5).fill(C.black);
    doc.font(F.black).fontSize(Math.min(9, size * 0.75)).fillColor(C.honey).text(String(e.page), x + colW - pw, ry + (rowH - 5) / 2 - 3.2, { width: pw, align: 'center', lineBreak: false });
  });
  // with room to spare, the lead book of each publisher, and where to find it
  const used = y + perCol * rowH + 26; const leads = entries.filter((e) => e.lead).slice(0, 10);
  if (leads.length && spec.h - c.bottom - used > 190) {
    doc.font(F.black).fontSize(7.5).fillColor(C.red).text('LEADING THIS CATALOG', m, used, { characterSpacing: 2.4, lineBreak: false });
    const per = leads.length <= 5 ? leads.length : Math.ceil(leads.length / 2); const rows = Math.ceil(leads.length / per); const g = 14;
    const availH = (spec.h - c.bottom - used - 22) / rows - 30;
    const cw = Math.min((w - g * (per - 1)) / per, availH / 1.54, 150); const ch = cw * 1.54;
    leads.forEach((e, i) => {
      const x = m + (i % per) * (cw + g), cy = used + 18 + Math.floor(i / per) * (ch + 34);
      drawCover(doc, e.lead!, x, cy, cw, ch, TAB_COLORS[i % TAB_COLORS.length]!, 4);
      fitLine(doc, clean(fullName(e.lead!)).toUpperCase(), x, cy + ch + 8, cw, { font: F.display, size: 9, min: 6, color: C.black });
      doc.font(F.black).fontSize(6.2).fillColor(C.smoke).text(`PAGE ${e.page}`, x, cy + ch + 19.5, { characterSpacing: 1.2, lineBreak: false });
    });
  }
  footer(c, `${entries.reduce((s, e) => s + e.count, 0)} BOOKS  ·  ${entries.length} PUBLISHERS`);
  cropMarks(doc, spec);
  c.pageNo = keep;
}

/** The order form: every code in the catalog with a box for the quantity. Returns its first page. */
export function orderForm(c: Ctx, titles: Title[]): number {
  const { doc, spec, m, cycle } = c; const w = spec.w - m * 2; const rowH = 15.5;
  const cols = { qty: 34, code: 92, price: 46 }; const pubW = spec.w > 500 ? 120 : 84;
  const titleW = w - cols.qty - cols.code - cols.price - pubW;
  let first = 0; let y = 0; let open = false;
  const head = () => {
    if (open) { footer(c, `ORDER FORM  ·  ${clean(cycle.name).toUpperCase()}  ·  DUE ${day(cycle.focDate).toUpperCase()}`); cropMarks(doc, spec); }
    addPage(doc, spec); c.pageNo++; open = true;
    if (!first) {
      first = c.pageNo;
      y = heading(c, `DUE ${day(cycle.focDate).toUpperCase()}`, 'ORDER FORM', 40);
      const fw = (w - 20) / 3;
      ['SHOP', 'ACCOUNT EMAIL', 'DATE'].forEach((l, i) => {
        const x = m + i * (fw + 10);
        doc.font(F.black).fontSize(6).fillColor(C.smoke).text(l, x, y, { characterSpacing: 1.4, lineBreak: false });
        doc.lineWidth(0.8).strokeColor(C.black).moveTo(x, y + 26).lineTo(x + fw, y + 26).stroke();
      });
      y += 40;
      para(doc, 'Write the number of copies in the QTY box, then enter the same numbers in the wholesale catalog at comicbistro.com, or upload this form there. Your order can be changed until the cutoff.', m, y, w, 24, { font: F.body, size: 7.8, color: C.black, lineGap: 1.4 });
      y += 28;
    } else y = 40;
    doc.rect(m, y, w, 16).fill(C.black);
    let x = m;
    for (const [label, cw, align] of [['QTY', cols.qty, 'center'], ['ORDER CODE', cols.code, 'left'], ['TITLE', titleW, 'left'], ['PUBLISHER', pubW, 'left'], ['COVER', cols.price, 'right']] as const) {
      doc.font(F.black).fontSize(6.2).fillColor(C.honey).text(label, x + 5, y + 5.2, { width: cw - 10, align, characterSpacing: 1.2, lineBreak: false });
      x += cw;
    }
    y += 16;
  };
  head();
  let lastPub = '';
  titles.forEach((t, i) => {
    if (y + rowH > spec.h - c.bottom) head();
    if (i % 2 === 0) doc.rect(m, y, w, rowH).fill(C.cream);
    doc.lineWidth(0.9).strokeColor(C.black).rect(m + 4, y + 2.2, cols.qty - 8, rowH - 4.4).fillAndStroke(C.paper, C.black);
    let x = m + cols.qty;
    doc.font(F.black).fontSize(7.2).fillColor(C.black).text(t.code, x + 5, y + 4.4, { width: cols.code - 8, lineBreak: false, characterSpacing: 0.3 });
    x += cols.code;
    const name = clean(`${fullName(t)}${t.cover && !/^main/i.test(t.cover) ? `  ·  ${t.cover}` : ''}`);
    doc.font(t.variant ? F.body : F.bold).fontSize(7.2).fillColor(C.black).text(name, x + 5, y + 4.4, { width: titleW - 10, height: 9, ellipsis: true });
    x += titleW;
    doc.font(F.body).fontSize(6.6).fillColor(t.publisher === lastPub ? C.smoke : C.black).text(clean(t.publisher), x + 5, y + 4.8, { width: pubW - 10, height: 8, ellipsis: true });
    x += pubW; lastPub = t.publisher;
    doc.font(F.bold).fontSize(7.2).fillColor(C.black).text(money(t.msrpCents), x + 5, y + 4.4, { width: cols.price - 10, align: 'right', lineBreak: false });
    y += rowH;
  });
  footer(c, `ORDER FORM  ·  ${clean(cycle.name).toUpperCase()}  ·  DUE ${day(cycle.focDate).toUpperCase()}`);
  cropMarks(doc, spec);
  return first;
}

/** A page that keeps the count to a multiple of four for saddle stitching: lined, for a shop's own notes. */
export function notesPage(c: Ctx): void {
  const { doc, spec, m } = c;
  addPage(doc, spec); c.pageNo++;
  let y = heading(c, 'YOUR SHOP', 'NOTES', 46) + 6;
  doc.lineWidth(0.5).strokeColor(C.line);
  for (; y < spec.h - c.bottom; y += 22) doc.moveTo(m, y).lineTo(spec.w - m, y).stroke();
  halftone(doc, spec.w * 0.4, spec.h * 0.6, spec.w * 0.6 + BLEED, spec.h * 0.4 + BLEED, C.honey, { step: 10, max: 3.4, from: 'br', opacity: 0.4 });
  footer(c, 'PULL LIST REQUESTS  ·  REORDERS  ·  STANDING ORDERS');
  cropMarks(doc, spec);
}

export function backCover(c: Ctx, mascot: Buffer | null): void {
  const { doc, spec, m, cycle } = c; const W = spec.w, H = spec.h;
  addPage(doc, spec); c.pageNo++;
  flood(doc, spec, C.ink);
  halftone(doc, -BLEED, -BLEED, W + BLEED * 2, H * 0.6, C.red, { step: 11, max: 4.4, from: 'tl', opacity: 0.85 });
  halftone(doc, -BLEED, H * 0.55, W + BLEED * 2, H * 0.45 + BLEED, C.amber, { step: 9, max: 3, from: 'br', opacity: 0.45 });
  doc.rect(-BLEED, H * 0.3, W + BLEED * 2, 150).fill(C.honey);
  fitLine(doc, 'NOT ORDERING FROM US YET?', m, H * 0.3 + 22, W - m * 2, { font: F.black, size: 10, color: C.red, tracking: 2.6 });
  fitLine(doc, 'OPEN A WHOLESALE ACCOUNT', m, H * 0.3 + 40, W - m * 2 - (mascot ? 118 : 0), { font: F.display, size: 40, min: 20, color: C.black, tracking: -0.8 });
  para(doc, 'Independent comics, printed to the count you order. Discounts from the first copy, no minimum order, one box and one invoice.', m, H * 0.3 + 94, W * 0.62, 44, { font: F.bodyMid, size: 10.5, color: C.black, lineGap: 2.4 });
  if (mascot) { try { doc.image(mascot, W - m - 112, H * 0.3 - 52, { fit: [124, 124] }); } catch { /* the page stands without it */ } }
  const by = H * 0.3 + 190;
  slantBand(doc, m, by, Math.min(W - m * 2, 330), 40, C.red, 10);
  fitLine(doc, 'COMICBISTRO.COM/APPLY', m + 20, by + 10, Math.min(W - m * 2, 330) - 40, { font: F.display, size: 21, min: 12, color: C.paper, tracking: 0.6 });
  doc.font(F.bold).fontSize(9).fillColor(C.paper).text('Questions about an order?  support@comicbistro.com', m, by + 58, { lineBreak: false });
  fitLine(doc, 'COMIC BISTRO', m, H - 118, W - m * 2, { font: F.display, size: 34, min: 20, color: C.honey });
  doc.font(F.black).fontSize(7.5).fillColor(C.paper).text(`${clean(cycle.name).toUpperCase()}   ·   FINAL ORDERS DUE ${day(cycle.focDate).toUpperCase()}   ·   IN STORES ${day(cycle.inStoreDate).toUpperCase()}`, m, H - 74, { width: W - m * 2, characterSpacing: 1.3, lineBreak: false });
  cropMarks(doc, spec);
}

export { rightHand };
