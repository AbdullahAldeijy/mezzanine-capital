// Static page generator. No dependencies; run with `node scripts/build.mjs`.
// Reads i18n/{en,ar}/*.mjs + src/pages/*.mjs, writes every page for / (EN) and /ar/ (AR),
// styles.css (from styles/*.css) and sitemap.xml. Output is committed — Netlify just serves it.
// Runtime JS lives in js/ (ES modules) and analytics.js; they are served as-is.
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { pageUrl, SITE } from '../src/shell.mjs';
import { layout } from '../src/layout.mjs';
import { PAGES } from '../src/pages.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const key = (f) => f.replace(/^\d+-/, '').replace(/\.\w+$/, '');
const list = (dir, ext) => readdirSync(join(root, dir)).filter((f) => f.endsWith(ext)).sort();
const imp = (p) => import(pathToFileURL(join(root, p)));

async function loadLang(lang) {
  const t = {};
  for (const f of list(`i18n/${lang}`, '.mjs')) t[key(f)] = (await imp(`i18n/${lang}/${f}`)).default;
  return t;
}

// Fail the build if EN and AR copy ever drift apart.
const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${p}${k}.`) : [`${p}${k}`]));
function checkParity(en, ar) {
  const a = new Set(flat(en)), b = new Set(flat(ar));
  const problems = [...a].filter((k) => !b.has(k)).map((k) => `ar missing ${k}`)
    .concat([...b].filter((k) => !a.has(k)).map((k) => `en missing ${k}`));
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log(`i18n parity OK (${a.size} keys)`);
}

const en = await loadLang('en');
const ar = await loadLang('ar');
checkParity(en, ar);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function write(path, data) {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), data);
}

for (const page of PAGES) {
  const render = (await imp(`src/pages/${page.key}.mjs`)).default;
  for (const [lang, t] of [['en', en], ['ar', ar]]) {
    const ctx = { lang, rtl: lang === 'ar', esc, page, path: pageUrl(lang, page.slug) };
    write(ctx.path.slice(1) + 'index.html', layout(t, ctx, render(t, ctx)));
  }
}

// Concatenate CSS (single request)
// Desktop size scale: sizes are authored at "100%" and multiplied by --size-scale (set in styles/00-base.css:
// 1 on phones, .9 on tablets, .8 on desktop). rem follows the root font-size; vw and px lengths in
// layout/type properties are wrapped here, so new CSS scales without extra work.
const SCALED = /^(padding|margin|gap|row-gap|column-gap|width|min-width|max-width|height|min-height|max-height|top|right|bottom|left|inset|font-size|border-radius|flex-basis|grid-template-columns|grid-template-rows|scroll-padding-top|--gutter|--nav-h)(-[a-z-]+)?$/;
const scaleValue = (v) => v.replace(/(^|[^\w.#-])(\d*\.?\d+)(vw|px)\b/g, (m, pre, n, u) =>
  (u === 'px' && Number(n) < 4) ? m : `${pre}calc(${n}${u} * var(--size-scale))`);
const scaleCss = (css) => css.replace(/([\w-]+)(\s*:\s*)([^;{}]+)(?=[;}])/g, (m, prop, sep, val) =>
  (SCALED.test(prop) && !/url\(/.test(val)) ? prop + sep + scaleValue(val) : m);
write('styles.css', scaleCss(list('styles', '.css').map((f) => readFileSync(join(root, 'styles', f), 'utf8')).join('\n')));

// sitemap (pages flagged noindex are excluded)
const today = new Date().toISOString().slice(0, 10);
const urls = PAGES.filter((p) => !p.noindex).flatMap((p) => ['en', 'ar'].map((lang) => `  <url>
    <loc>${SITE}${pageUrl(lang, p.slug)}</loc>
    <lastmod>${today}</lastmod>
    <xhtml:link rel="alternate" hreflang="en" href="${SITE}${pageUrl('en', p.slug)}"/>
    <xhtml:link rel="alternate" hreflang="ar" href="${SITE}${pageUrl('ar', p.slug)}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE}${pageUrl('en', p.slug)}"/>
  </url>`));
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`);
console.log('built', PAGES.map((p) => p.key).join(', '));
