// Renders web/public/og-image.png (1200x630), og-distribution.png and
// favicon.png from an HTML card in headless Chromium (Playwright).
//   node scripts/generate-brand-images.mjs
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
const card = `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Anton&family=Playfair+Display:ital,wght@1,900&family=Inter:wght@400;600&display=swap" rel="stylesheet">
<style>
body{margin:0;width:1200px;height:630px;background:#FFFBF3;font-family:Inter,system-ui,sans-serif;position:relative;overflow:hidden}
.band{position:absolute;left:0;right:0;bottom:0;height:110px;background:#2A170B;border-top:5px solid #F2B23A}
.mark{position:absolute;left:72px;top:96px;font-family:'Playfair Display',Georgia,serif;font-style:italic;font-weight:900;font-size:168px;line-height:1;letter-spacing:-.02em}
.w1{background:linear-gradient(180deg,#f4f4f4,#bdbdbd 60%,#7a7a7a);-webkit-background-clip:text;color:transparent}
.w2{background:linear-gradient(180deg,#ffe08a,#F2B23A 45%,#a86a0c);-webkit-background-clip:text;color:transparent;margin-left:.15em}
.tag{position:absolute;left:80px;top:300px;font-family:Anton,Impact,sans-serif;font-size:56px;letter-spacing:.02em;color:#1A1208}
.sub{position:absolute;left:82px;top:380px;font-size:30px;color:#6B5A45;max-width:900px;line-height:1.4}
.url{position:absolute;left:80px;bottom:36px;font-weight:600;font-size:30px;color:#F2B23A}
.hex{position:absolute;width:72px;height:80px;clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%)}
</style></head><body>
<div class="hex" style="right:140px;top:60px;background:#C8871A"></div><div class="hex" style="right:140px;top:60px;width:62px;height:70px;margin:5px;background:#FFFBF3"></div>
<div class="hex" style="right:70px;top:100px;background:#C8871A"></div><div class="hex" style="right:70px;top:100px;width:62px;height:70px;margin:5px;background:#FFFBF3"></div>
<div class="hex" style="right:105px;top:160px;background:#F2B23A"></div>
<div class="hex" style="right:210px;top:100px;background:#C8871A"></div><div class="hex" style="right:210px;top:100px;width:62px;height:70px;margin:5px;background:#FFFBF3"></div>
<div class="mark"><span class="w1">Comic</span><span class="w2">Bistro</span></div>
<div class="tag">DISTRIBUTION FOR INDEPENDENT COMICS</div>
<div class="sub">Publishers list. Comic shops order at wholesale from a monthly catalog. We print to the count and ship. Everyone gets paid.</div>
<div class="band"></div><div class="url">comicbistro.com</div>
</body></html>`;
const fav = `<!doctype html><html><body style="margin:0;width:64px;height:64px;background:transparent"><div style="width:64px;height:64px;background:#2A170B;clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%);display:grid;place-items:center"><div style="width:36px;height:40px;background:#F2B23A;clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%)"></div></div></body></html>`;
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
