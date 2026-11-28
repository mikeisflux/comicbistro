// Renders web/public/og-image.png (1200x630), og-distribution.png and
// favicon.png from an HTML card in headless Chromium (Playwright).
//   node scripts/generate-brand-images.mjs
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
// The mascot: web/public/brand/mascot.webp (full figure) and mascot-head.png (favicon, small spots).
const uri = (file, type) => `data:${type};base64,${readFileSync(file).toString('base64')}`;
const mascot = uri('web/public/brand/mascot.webp', 'image/webp');
const head = uri('web/public/brand/mascot-head.png', 'image/png');
const logo = uri('web/public/brand/logo.webp', 'image/webp');
const card = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700&family=Inter:wght@400;600&display=swap" rel="stylesheet">
<style>
body{margin:0;width:1200px;height:630px;background:#2A170B;font-family:Inter,system-ui,sans-serif;position:relative;overflow:hidden}
.band{position:absolute;left:0;right:0;bottom:0;height:110px;background:#1A0E06;border-top:5px solid #F2B23A}
.mark{position:absolute;left:72px;top:96px;z-index:2;font-family:'Playfair Display',Georgia,serif;font-style:italic;font-weight:900;font-size:128px;line-height:1;letter-spacing:-.02em}
.w1{background:linear-gradient(180deg,#f4f4f4,#bdbdbd 60%,#7a7a7a);-webkit-background-clip:text;color:transparent}
.w2{background:linear-gradient(180deg,#ffe08a,#F2B23A 45%,#a86a0c);-webkit-background-clip:text;color:transparent;margin-left:.15em}
.tag{position:absolute;left:80px;top:270px;font-family:'Bricolage Grotesque',Inter,sans-serif;font-weight:700;font-size:36px;letter-spacing:-.01em;color:#FFFBF3}
.sub{position:absolute;left:82px;top:340px;font-size:26px;color:#C4AE8A;max-width:640px;line-height:1.4}
.url{position:absolute;left:80px;bottom:36px;font-weight:600;font-size:30px;color:#F2B23A}
.bee{position:absolute;right:28px;bottom:0;height:560px;filter:drop-shadow(0 10px 20px rgba(0,0,0,.3))}
.hex{position:absolute;width:72px;height:80px;clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%)}
</style></head><body>
<img src="${logo}" style="position:absolute;left:64px;top:56px;width:640px;z-index:2">
<div class="tag">DISTRIBUTION FOR INDEPENDENT COMICS</div>
<div class="sub">Publishers list. Comic shops order at wholesale from a quarterly catalog. We print to the count and ship. Everyone gets paid.</div>
<div class="band"></div><div class="url">comicbistro.com</div>
<img class="bee" src="${mascot}">
</body></html>`;
const fav = `<!doctype html><html><body style="margin:0;width:64px;height:64px;background:transparent"><div style="width:64px;height:64px;border-radius:50%;background:#F2B23A;display:grid;place-items:center"><img src="${head}" style="width:58px;height:58px;border-radius:50%;object-fit:cover;background:#FFFBF3"></div></body></html>`;
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })).newPage();
await p.setContent(card, { waitUntil: 'networkidle' });
await p.waitForTimeout(800);
const png = await p.screenshot({ type: 'png' });
writeFileSync('web/public/og-image.png', png); writeFileSync('web/public/og-distribution.png', png);
const f = await (await b.newContext({ viewport: { width: 64, height: 64 }, deviceScaleFactor: 1 })).newPage();
await f.setContent(fav);
writeFileSync('web/public/favicon.png', await f.screenshot({ type: 'png', omitBackground: true }));
await b.close();
console.log('wrote og-image.png, og-distribution.png, favicon.png');
