/**
 * Renders the app icon PNGs from assets/icon-source/*.svg (needs Playwright's Chromium; the PNGs are committed, so
 * you only need this when you change the artwork). Run: node scripts/generate-icons.cjs
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const src = path.join(__dirname, '..', 'assets', 'icon-source');
const out = path.join(__dirname, '..', 'assets');
const svg = (n) => fs.readFileSync(path.join(src, n), 'utf8');
const page = (inner, size) => `<!doctype html><html><body style="margin:0;background:transparent"><div style="position:relative;width:${size}px;height:${size}px">${inner}</div></body></html>`;
const layer = (name, size, z) => `<img src="file://${path.join(src, name)}" style="position:absolute;inset:0;width:${size}px;height:${size}px;z-index:${z}"/>`;

(async () => {
  const browser = await chromium.launch();
  const render = async (file, html, size, transparent) => {
    const ctx = await browser.newContext({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const p = await ctx.newPage();
    const tmp = path.join(src, `.render-${Date.now()}.html`);
    fs.writeFileSync(tmp, html);
    await p.goto('file://' + tmp);
    await p.waitForTimeout(500); // let the font load
    await p.screenshot({ path: path.join(out, file), omitBackground: transparent });
    fs.unlinkSync(tmp);
    await ctx.close();
    console.log('wrote', file);
  };
  await render('android-icon-foreground.png', page(layer('foreground.svg', 1024, 1), 1024), 1024, true);
  await render('android-icon-background.png', page(layer('background.svg', 1024, 1), 1024), 1024, false);
  await render('android-icon-monochrome.png', page(layer('monochrome.svg', 1024, 1), 1024), 1024, true);
  await render('icon.png', page(layer('background.svg', 1024, 1) + layer('foreground.svg', 1024, 2), 1024), 1024, false);
  await render('splash-icon.png', page(layer('foreground.svg', 1024, 1), 1024), 1024, true);
  await render('notification-icon.png', page(layer('notification.svg', 96, 1), 96), 96, true);
  await render('favicon.png', page(layer('background.svg', 128, 1) + layer('foreground.svg', 128, 2), 128), 128, false);
  await browser.close();
})();
