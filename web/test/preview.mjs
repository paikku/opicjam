// 로컬 확인용: 가짜 저장소에 샘플 세션을 넣고 폰 크기 브라우저로 한 바퀴 돈다.
//   node web/build.mjs && node web/test/preview.mjs <스크린샷 폴더>
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const outDir = process.argv[2] || fileURLToPath(new URL('../dist/shots/', import.meta.url));
mkdirSync(outDir, { recursive: true });
const sample = JSON.parse(readFileSync(new URL('./sample-session.json', import.meta.url), 'utf8'));
const pageUrl = new URL('../dist/preview.html', import.meta.url).href;

function mockClaude(seed) {
  const store = new Map(Object.entries(seed));
  const meta = { fromCache: false, hasPendingWrites: false };
  const merge = (a, b) => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) {
      out[k] = v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' ? merge(out[k], v) : v;
    }
    return out;
  };
  const docSnap = (path) => ({ id: path.split('/').pop(), exists: store.has(path), data: () => store.get(path), metadata: meta });
  const colSnap = (col) => {
    const depth = col.split('/').length + 1;
    const docs = [...store.keys()].filter((p) => p.startsWith(`${col}/`) && p.split('/').length === depth).sort().map(docSnap);
    return { docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: meta };
  };
  const db = {
    doc: (path) => ({
      id: path.split('/').pop(), path,
      get: async () => docSnap(path),
      set: async (d) => { store.set(path, JSON.parse(JSON.stringify(d))); },
      update: async (d) => {
        if (!store.has(path)) throw { code: 'invalid_argument', message: 'no such document' };
        store.set(path, merge(store.get(path), JSON.parse(JSON.stringify(d))));
      },
    }),
    collection: (col) => ({
      path: col,
      get: async () => colSnap(col),
      onSnapshot: (next) => { setTimeout(() => next(colSnap(col)), 0); return () => {}; },
    }),
  };
  window.claude = { use: async (name) => (name === 'db' ? db : null) };
  window.__dump = () => Object.fromEntries(store);
}

const browser = await chromium.launch();
const errors = [];
async function open(colorScheme, seed) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, colorScheme });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(mockClaude, seed);
  await page.goto(pageUrl);
  return page;
}
const shot = (page, name) => page.screenshot({ path: `${outDir}/${name}.png` });

// 1) 빈 저장소
let page = await open('light', {});
await page.waitForSelector('.empty');
await shot(page, '00-empty');

// 2) 샘플 세션: 열자마자 문제가 나오고, 60장을 이어서 푼다
page = await open('light', { 'sessions/s035': sample });
await page.waitForSelector('.study .card');
await shot(page, '01-first-card');

const seen = new Set();
const reasons = new Set();
let answered = 0;
for (let i = 0; i < 400 && answered < 60; i++) {
  const kind = await page.evaluate(() => {
    const q = (sel) => document.querySelector(sel);
    const feedback = q('.verdict') ? '-feedback' : '';
    if (q('.assembly')) return `build${feedback || (q('.assembly .seg.is-fixed') ? '-slip' : q('.assembly .seg') ? '-mid' : '-ask')}`;
    if (q('.tokens')) return `find${feedback}`;
    if (q('.struck') || q('.btn-sentence')) return `pick${feedback}`;
    if (q('.prompt-en .blank')) return `cloze${feedback}`;
    return q('.muted.small') ? 'preview' : 'intro';
  });
  reasons.add(await page.locator('.card .eyebrow').innerText());
  if (!seen.has(kind)) { seen.add(kind); await shot(page, `02-${String(seen.size).padStart(2, '0')}-${kind}`); }
  if (kind === 'find') await page.locator('.tokens .token').nth(1).click();
  else if (await page.locator('.choices .btn').count()) await page.locator('.choices .btn').first().click();
  else { await page.locator('.controls .btn').first().click(); answered++; }
}
await shot(page, '03-after-60');
const statLine = await page.locator('.stream-stat').innerText();

await page.getByRole('button', { name: '골라서', exact: true }).click();
await shot(page, '04-pick');
await page.getByRole('button', { name: /^bank/ }).click();
await page.waitForSelector('.study-top');
for (let i = 0; i < 40 && !(await page.locator('.hero-count').count()); i++) {
  if (await page.locator('.choices .btn').count()) await page.locator('.choices .btn').first().click();
  else await page.locator('.controls .btn').first().click();
}
await shot(page, '05-topic-result');
await page.getByRole('button', { name: '학습으로' }).click();
await page.getByRole('button', { name: '문장', exact: true }).click();
await shot(page, '06-sentences');
await page.getByRole('button', { name: '실수', exact: true }).click();
await shot(page, '07-mistakes');

const dump = await page.evaluate(() => window.__dump());
const widest = await page.evaluate(() => document.documentElement.scrollWidth);

// 3) 다음 날 어두운 화면: 어제 기록을 이어받는다
page = await open('dark', { 'sessions/s035': sample, ...Object.fromEntries(Object.entries(dump).filter(([k]) => !k.startsWith('sessions/'))) });
await page.waitForSelector('.study .card');
await shot(page, '08-dark');

await browser.close();
const day = Object.entries(dump).find(([k]) => k.startsWith('days/'));
console.log(JSON.stringify({
  cardKinds: [...seen].sort(), reasons: [...reasons].sort(), answered, statLine, scrollWidth: widest,
  docs: Object.keys(dump), day: day && day[1],
  stateSample: Object.entries(dump['state/t_bank']?.cards || {}).slice(0, 2),
  errors,
}, null, 1));
