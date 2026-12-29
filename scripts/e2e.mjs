// End-to-end check of the built site: serves the repo root and walks every page in EN and AR like a visitor.
// Usage: node scripts/build.mjs && node scripts/e2e.mjs   (Playwright is preinstalled in the cloud env)
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const { PAGES } = await import(new URL('../src/pages.mjs', import.meta.url));

const root = process.cwd();
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let f = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': types[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
}).listen(0);
const base = `http://localhost:${server.address().port}`;
const url = (lang, slug) => `${lang === 'ar' ? '/ar/' : '/'}${slug ? slug + '/' : ''}`;

let pass = 0; const fails = [];
const check = (name, ok, extra = '') => { ok ? pass++ : fails.push(`${name}${extra ? ' — ' + extra : ''}`); };
const browser = await chromium.launch();

for (const lang of ['en', 'ar']) {
  for (const p of PAGES) {
    for (const [w, h] of [[1440, 900], [375, 812]]) {
      const tag = `${url(lang, p.slug)} @${w}`;
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: w < 700, hasTouch: w < 700 });
      const page = await ctx.newPage(); const errs = [];
      page.on('pageerror', (e) => errs.push(String(e)));
      page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
      page.on('response', (r) => r.status() >= 400 && errs.push(`${r.status()} ${r.url()}`));
      const resp = await page.goto(base + url(lang, p.slug), { waitUntil: 'load' });
      await page.waitForTimeout(400);
      check(`${tag} loads`, resp.status() === 200);
      const s = await page.evaluate(() => ({
        dir: document.documentElement.dir, lang: document.documentElement.lang, h1: document.querySelectorAll('h1').length,
        overflow: document.documentElement.scrollWidth - innerWidth,
        icon: document.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href'),
        notice: document.querySelector('.footer-notice')?.textContent.trim(),
        wa: [...document.querySelectorAll('a[href*="wa.me"]')].map((a) => a.getAttribute('href')),
        heroChip: !!document.querySelector('.hero-status'),
        bar: document.querySelector('#cta-bar')?.classList.contains('is-in') ?? null,
      }));
      check(`${tag} lang/dir`, s.lang === lang && s.dir === (lang === 'ar' ? 'rtl' : 'ltr'));
      check(`${tag} one h1`, s.h1 === 1, String(s.h1));
      check(`${tag} no horizontal overflow`, s.overflow <= 0, `${s.overflow}px`);
      check(`${tag} holding favicon`, s.icon === '/brand/favicon.svg');
      check(`${tag} footer notice`, lang === 'ar' ? s.notice === 'تنبيه: ميزانين في مرحلة التأسيس والتطوير، والأنظمة والحلول المعروضة في هذا الموقع قيد التطوير، ولا نقدّم حالياً أي منتجات تمويلية أو استثمارية.' : s.notice === 'Notice: Mezzanine is in its establishment and development stage, and the systems and solutions shown on this site are under development. We do not currently offer any financing or investment products.', s.notice);
      check(`${tag} WhatsApp links`, s.wa.length >= 1 && s.wa.every((h) => h.startsWith('https://wa.me/966544043103?text=')));
      check(`${tag} no hero chip`, !s.heroChip);
      if (s.bar !== null) check(`${tag} sticky bar hidden at top`, s.bar === false);

      // every internal link resolves
      const links = await page.evaluate(() => [...new Set([...document.querySelectorAll('a[href^="/"]')].map((a) => a.getAttribute('href').split('#')[0]))]);
      for (const l of links) { const r = await page.request.get(base + l); check(`${tag} link ${l}`, r.status() === 200, String(r.status())); }

      if (p.key === 'home' || p.key === 'ecosystem') {
        const chips = await page.evaluate(() => [...document.querySelectorAll('.net-item')].map((el) => ({ id: el.querySelector('.h3')?.textContent, chip: el.querySelector('.chip')?.textContent ?? null })));
        const want = lang === 'ar' ? 'في مرحلة التأسيس والتطوير' : 'In establishment and development';
        check(`${tag} chip on Finance + Investment only`, chips.length === 4 && chips[0].chip === null && chips[1].chip === want && chips[2].chip === want && chips[3].chip === null, JSON.stringify(chips));
        if (w > 900) {
          await page.locator('.net-node[data-i="1"]').scrollIntoViewIfNeeded();
          await page.locator('.net-node[data-i="1"]').click();
          await page.waitForTimeout(300);
          const shown = await page.evaluate(() => { const el = document.querySelector('.net-item.is-on'); return el && { i: el.dataset.i, chipVisible: !!el.querySelector('.chip')?.offsetWidth }; });
          check(`${tag} selecting Finance shows its panel + chip`, shown?.i === '1' && shown.chipVisible, JSON.stringify(shown));
        }
      }
      if (p.key === 'how' && w > 900) {
        await page.locator('.chain').scrollIntoViewIfNeeded(); await page.waitForTimeout(3600);
        const steps = await page.evaluate(() => [...document.querySelectorAll('.chain-step')].map((el) => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), h: Math.round(r.height), op: getComputedStyle(el).opacity }; }));
        check(`${tag} 6 steps in one row`, steps.length === 6 && new Set(steps.map((x) => x.top)).size === 1, JSON.stringify(steps.map((x) => x.top)));
        check(`${tag} steps lit after playing`, steps.every((x) => x.op === '1'));
      }
      if (p.key === 'home') {
        await page.evaluate(() => scrollTo(0, innerHeight * 1.6)); await page.waitForTimeout(500);
        check(`${tag} sticky bar appears after the hero`, await page.evaluate(() => document.querySelector('#cta-bar').classList.contains('is-in')));
        if (w < 700) {
          await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(300);
          await page.locator('#menu-btn').click(); await page.waitForTimeout(500);
          check(`${tag} mobile menu opens`, await page.evaluate(() => document.querySelector('#menu-btn').getAttribute('aria-expanded') === 'true'));
        }
      }
      // language switch goes to the same page in the other language
      if (w > 900) {
        await page.evaluate(() => scrollTo(0, 0));
        const other = lang === 'ar' ? 'en' : 'ar';
        await Promise.all([page.waitForNavigation(), page.locator(`[data-lang-switch="${other}"]`).first().click()]);
        check(`${tag} language switch`, new URL(page.url()).pathname === url(other, p.slug), page.url());
      }
      check(`${tag} no console/network errors`, errs.length === 0, errs.join(' | '));
      await ctx.close();
    }
  }
}
for (const f of ['/brand/favicon.svg', '/brand/favicon.ico', '/brand/apple-touch-icon.png', '/site.webmanifest', '/sitemap.xml', '/robots.txt']) {
  const r = await fetch(base + f); check(`asset ${f}`, r.status === 200, String(r.status));
}
await browser.close(); server.close();
console.log(`${pass} checks passed, ${fails.length} failed`);
for (const f of fails) console.log('FAIL', f);
process.exit(fails.length ? 1 : 0);
