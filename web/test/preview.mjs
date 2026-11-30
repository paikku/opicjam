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

// 2) 샘플 세션으로 필수 한 바퀴
page = await open('light', { 'sessions/s035': sample });
await page.waitForSelector('.hero');
await shot(page, '01-home');
await page.getByRole('button', { name: '오늘 학습 시작' }).click();

const seen = new Set();
let steps = 0;
while (!(await page.locator('.study .hero-count').count()) && steps++ < 80) {
  const kind = await page.evaluate(() => {
    const q = (s) => document.querySelector(s);
    if (q('.triple')) return 'recall-rate';
    if (q('.tokens .token:not([disabled])')) return 'find';
    if (q('.placed')) return q('.choices') ? 'order' : 'order-done';
    if (q('.choices .btn-sentence')) return 'pick';
    if (q('.choices')) return 'cloze';
    if (q('.verdict')) return 'feedback';
    return [...document.querySelectorAll('.controls .btn')].map((b) => b.textContent).join('|');
  });
  if (!seen.has(kind)) { seen.add(kind); await shot(page, `02-card-${String(seen.size).padStart(2, '0')}-${kind.replace(/[^a-z-]/g, '') || 'step'}`); }
  if (kind === 'recall-rate') await page.locator('.triple .btn').nth(steps % 3).click();
  else if (kind === 'find') await page.locator('.tokens .token').nth(1).click();
  else if (kind === 'order' || kind === 'pick' || kind === 'cloze') await page.locator('.choices .btn').first().click();
  else await page.locator('.controls .btn').first().click();
}
await page.waitForSelector('.study .hero-count');
await shot(page, '03-result');
await page.getByRole('button', { name: '닫기' }).click();
await shot(page, '04-home-done');
await page.getByRole('button', { name: '문장', exact: true }).click();
await shot(page, '05-sentences');
await page.getByRole('button', { name: '실수', exact: true }).click();
await shot(page, '06-mistakes');

const dump = await page.evaluate(() => window.__dump());
const widest = await page.evaluate(() => document.documentElement.scrollWidth);

// 3) 자유 연습과 어두운 화면
page = await open('dark', { 'sessions/s035': sample, ...Object.fromEntries(Object.entries(dump).filter(([k]) => !k.startsWith('sessions/'))) });
await page.waitForSelector('.hero');
await shot(page, '07-home-dark');
await page.getByRole('button', { name: /^관사/ }).click();
await page.waitForSelector('.study-count');
await shot(page, '08-hunt-dark');

// 4) 순서 맞추기와 틀린 곳 탭하기만 남긴 상태
const Core = require('../src/core.js');
const allCards = Core.buildCards(Core.buildLibrary([{ id: 's035', data: sample }]), { articleActive: true });
const seenState = {};
for (const c of allCards) {
  if (c.type === 'order_chunks' || c.type === 'find_error') continue;
  const path = `state/${c.bucket}`;
  seenState[path] = seenState[path] || { cards: {} };
  seenState[path].cards[c.key] = { s: 3, d: '2099-01-01', c: 1, t: 1, l: '2026-11-01', x: 1 };
}
page = await open('light', { 'sessions/s035': sample, ...seenState });
await page.waitForSelector('.hero');
await page.getByRole('button', { name: '오늘 학습 시작' }).click();
const late = [];
for (let i = 0; i < 30 && !(await page.locator('.study .hero-count').count()); i++) {
  if (await page.locator('.tokens .token:not([disabled])').count()) {
    if (!late.includes('find')) { late.push('find'); await shot(page, '09-find'); }
    await page.locator('.tokens .token').nth(1).click();
    await shot(page, '09-find-feedback');
  } else if (await page.locator('.placed').count() && await page.locator('.choices .btn').count()) {
    if (!late.includes('order')) { late.push('order'); await shot(page, '10-order'); }
    await page.locator('.choices .btn').first().click();
    if (await page.locator('.choices .btn').count() === 1) await shot(page, '10-order-mid');
  } else {
    await page.locator('.controls .btn').first().click();
  }
}
await shot(page, '11-late-result');
const lateDump = await page.evaluate(() => window.__dump());

await browser.close();
const day = Object.entries(dump).find(([k]) => k.startsWith('days/'));
console.log(JSON.stringify({
  cardKinds: [...seen], late, lateDay: Object.entries(lateDump).find(([k]) => k.startsWith('days/'))?.[1], steps, scrollWidth: widest,
  docs: Object.keys(dump),
  day: day && day[1],
  stateSample: Object.entries(dump['state/t_bank']?.cards || {}).slice(0, 3),
  ranks: dump['state/m_article']?.ranks || dump['state/m_tense']?.ranks || dump['state/m_preposition']?.ranks || null,
  errors,
}, null, 1));
