// 스크린샷 모듈: 가짜 저장소에 샘플 세션을 넣고 폰 크기 브라우저로 한 바퀴 돌면서 화면마다 찍는다.
//   node web/build.mjs && node web/test/preview.mjs [스크린샷 폴더]
// 결과: 화면별 PNG와, 전부를 설명과 함께 한 장에 모은 sheet.png (사용자에게 보여 주는 용도).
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
  const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, colorScheme });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(mockClaude, seed);
  await page.goto(pageUrl);
  return page;
}
const CAPTIONS = {
  '00-empty': '카드가 없을 때',
  '01-first-card': '앱을 열면 바로 첫 문제',
  'build-ask': '문장 조립: 시작 (전부 빈칸)',
  'build-mid': '문장 조립: 채우는 중',
  'build-slip': '문장 조립: 틀린 자리 표시',
  'build-feedback': '문장 조립: 끝난 뒤',
  pick: '실수: 둘 중 맞는 것',
  'pick-feedback': '실수: 둘 중 맞는 것 (답 확인)',
  find: '실수: 틀린 곳 탭하기',
  'find-feedback': '실수: 틀린 곳 탭하기 (답 확인)',
  cloze: '실수: 빈칸 고르기',
  'cloze-feedback': '실수: 빈칸 고르기 (답 확인)',
  intro: '새 테마: 표현 익히기',
  preview: '새 테마: 문장 첫 만남',
  '03-after-60': '60장 푼 뒤 (필수 끝, 계속 이어짐)',
  '04-pick': '골라서 탭',
  '05-topic-result': '주제 통독 결과',
  '06-sentences': '문장 탭',
  '07-mistakes': '실수 탭',
  '08-dark': '어두운 화면',
};
const taken = [];
async function shot(page, name) {
  await page.screenshot({ path: `${outDir}/${name}.png` });
  const key = name.replace(/^02-\d+-/, '');
  taken.push({ file: `${name}.png`, caption: CAPTIONS[key] || CAPTIONS[name] || name });
}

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

// 전부를 한 장에 모은다
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const sheet = await ctx.newPage();
  const cells = taken.map((t, i) => `<figure><img src="${t.file}"><figcaption><b>${i + 1}</b> ${t.caption}</figcaption></figure>`).join('');
  await sheet.goto(new URL(`file://${outDir}/`).href).catch(() => {});
  await sheet.setContent(`<base href="file://${outDir}/"><style>
    body{margin:0;padding:24px;background:#e9edf2;font:15px/1.4 system-ui,sans-serif;color:#151d2a}
    main{display:grid;grid-template-columns:repeat(5,1fr);gap:20px}
    figure{margin:0} img{width:100%;display:block;border-radius:14px;box-shadow:0 1px 4px rgba(0,0,0,.18)}
    figcaption{margin-top:8px} b{display:inline-block;min-width:1.5em;height:1.5em;line-height:1.5em;text-align:center;border-radius:50%;background:#151d2a;color:#fff;font-size:12px;margin-right:4px}
  </style><main>${cells}</main>`, { waitUntil: 'load' });
  await sheet.screenshot({ path: `${outDir}/sheet.png`, fullPage: true });
}

await browser.close();
const day = Object.entries(dump).find(([k]) => k.startsWith('days/'));
console.log(JSON.stringify({
  sheet: `${outDir}/sheet.png`, shots: taken.length,
  cardKinds: [...seen].sort(), reasons: [...reasons].sort(), answered, statLine, scrollWidth: widest,
  docs: Object.keys(dump), day: day && day[1],
  stateSample: Object.entries(dump['state/t_bank']?.cards || {}).slice(0, 2),
  errors,
}, null, 1));
