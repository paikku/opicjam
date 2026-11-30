// 스크린샷 모듈: 가짜 저장소에 샘플 세션을 넣고 폰 크기 브라우저로 앱을 실제로 풀면서 화면마다 찍는다.
//   node web/build.mjs && node web/test/preview.mjs [스크린샷 폴더] [세션 문서 폴더]
// 세션 문서 폴더(저장소 sessions 컬렉션을 내려받은 JSON들)를 주면 샘플 대신 실제 데이터로 앞부분만 풀어 본다.
// 결과: 화면별 PNG와, 전부를 번호·설명과 함께 한 장에 모은 sheet.png (사용자에게 보여 주는 용도).
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const Core = require('../src/core.js');
const outDir = resolve(process.argv[2] || fileURLToPath(new URL('../dist/shots/', import.meta.url)));
mkdirSync(outDir, { recursive: true });
import { readdirSync } from 'node:fs';
const sample = JSON.parse(readFileSync(new URL('./sample-session.json', import.meta.url), 'utf8'));
const realDir = process.argv[3] || null;
const sessionDocs = realDir
  ? readdirSync(realDir).filter((f) => f.endsWith('.json')).map((f) => ({ id: f.replace(/\.json$/, ''), data: JSON.parse(readFileSync(`${realDir}/${f}`, 'utf8')) }))
  : [{ id: 's035', data: sample }];
const sessionSeed = Object.fromEntries(sessionDocs.map((d) => [`sessions/${d.id}`, d.data]));
const pageUrl = new URL('../dist/preview.html', import.meta.url).href;

// 정답을 알아야 '맞히는 흐름'과 '틀리는 흐름'을 둘 다 찍을 수 있다.
const sampleCards = Core.buildCards(Core.buildLibrary(sessionDocs));
const squash = (t) => t.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
const buildByKo = new Map(sampleCards.filter((c) => c.type === 'build').map((c) => [c.payload.ko, c]));
const rightSentences = new Set(sampleCards.filter((c) => c.type === 'pick_correct').map((c) => c.payload.right));
const clozeByText = new Map(sampleCards.filter((c) => c.type === 'cloze_choice').map((c) => [squash(c.payload.text), c.payload.answer]));
const findByWrong = new Map(sampleCards.filter((c) => c.type === 'find_error').map((c) => [c.payload.tokens.join(' '), c.payload.errorIdx[0]]));

const CAPTIONS = {
  empty: '카드가 없을 때',
  first: '앱을 열면 바로 첫 문제',
  'build-ask': '문장 조립: 시작 (전부 빈칸)',
  'build-mid': '문장 조립: 채우는 중',
  'build-slip': '문장 조립: 함정에 걸린 자리 표시',
  'build-feedback': '문장 조립: 끝난 뒤',
  pick: '실수: 둘 중 맞는 것',
  'pick-feedback': '실수: 둘 중 맞는 것 (답 확인)',
  find: '실수: 틀린 곳 탭하기',
  'find-feedback': '실수: 틀린 곳 탭하기 (답 확인)',
  cloze: '실수: 빈칸 고르기',
  'cloze-feedback': '실수: 빈칸 고르기 (답 확인)',
  intro: '새 테마: 표현 익히기',
  preview: '새 테마: 문장 첫 만남',
  again: '틀린 카드가 열 장쯤 뒤에 한 번 다시 나옴',
  finished: '오늘 낼 문제를 다 풀었을 때 (재탕 없음)',
  'talk-ready': '주제 말하기: 시작 전',
  'talk-running': '주제 말하기: 말하는 중 (시간이 줄어듦)',
  'talk-round2': '주제 말하기: 2회차 (더 짧은 시간)',
  'talk-check': '주제 말하기: 막힌 문장 표시',
  'day2-review': '다음 날: 복습할 카드부터',
  marker: '다음 날: 복습을 다 풀었을 때',
  pickTab: '골라서 탭',
  sentences: '문장 탭',
  mistakes: '실수 탭 (함정 기록과 순위)',
  dark: '어두운 화면',
};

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

const taken = [];
const seen = new Set();
async function shot(page, key) {
  if (seen.has(key)) return;
  seen.add(key);
  const file = `${String(taken.length + 1).padStart(2, '0')}-${key}.png`;
  await page.screenshot({ path: `${outDir}/${file}` });
  taken.push({ file, caption: CAPTIONS[key] || key });
}

const kindOf = (page) => page.evaluate(() => {
  const q = (sel) => document.querySelector(sel);
  if (q('.hero-count.is-ok')) return q('.controls .btn') ? 'marker' : 'finished';
  const feedback = q('.verdict') ? '-feedback' : '';
  if (q('.assembly')) return `build${feedback || (q('.assembly .seg.is-fixed') ? '-slip' : q('.assembly .seg') ? '-mid' : '-ask')}`;
  if (q('.tokens')) return `find${feedback}`;
  if (q('.struck') || q('.btn-sentence')) return `pick${feedback}`;
  if (q('.prompt-en .blank')) return `cloze${feedback}`;
  return q('.card .muted.small') ? 'preview' : 'intro';
});

// 카드 한 장의 한 걸음. slipEvery번째 카드마다 일부러 틀린다.
let cardNo = 0;
async function stepOnce(page, slipEvery) {
  const kind = await kindOf(page);
  if (kind === 'marker' || kind === 'finished') return kind;
  if (await page.locator('.tag-again').count()) await shot(page, 'again');
  await shot(page, kind);
  const slip = slipEvery > 0 && cardNo % slipEvery === slipEvery - 1;
  const choices = page.locator('.choices .btn');
  if (kind.endsWith('-feedback') || kind === 'intro' || kind === 'preview') {
    cardNo += 1;
    await page.locator('.controls .btn').first().click();
  } else if (kind.startsWith('build')) {
    const card = buildByKo.get((await page.locator('.prompt-ko').innerText()).trim());
    const k = await page.locator('.assembly .seg').count();
    const want = card.payload.steps[k].answer;
    const texts = await choices.allInnerTexts();
    const target = slip && k === 1 ? texts.findIndex((t) => t !== want) : texts.indexOf(want);
    await choices.nth(target).click();
  } else if (kind === 'pick') {
    const texts = await choices.allInnerTexts();
    await choices.nth(texts.findIndex((t) => rightSentences.has(t) !== slip)).click();
  } else if (kind === 'cloze') {
    const answer = clozeByText.get(squash(await page.locator('.prompt-en').innerText()));
    const texts = await choices.allInnerTexts();
    await choices.nth(slip ? texts.findIndex((t) => t !== answer) : texts.indexOf(answer)).click();
  } else if (kind === 'find') {
    const tokens = await page.locator('.tokens .token').allInnerTexts();
    const at = findByWrong.get(tokens.join(' '));
    await page.locator('.tokens .token').nth(slip ? (at + 1) % tokens.length : at).click();
  }
  return kind;
}
async function playUntil(page, stop, slipEvery, limit = 600) {
  for (let i = 0; i < limit; i++) {
    const kind = await stepOnce(page, slipEvery);
    if (stop.includes(kind)) return kind;
    if (kind === 'marker') await page.locator('.controls .btn').first().click();
  }
  const tail = await page.evaluate(() => document.querySelector('#app').innerText.slice(0, 400));
  throw new Error(`화면이 ${stop.join('/')}에 도달하지 못했습니다 (카드 ${cardNo}장째)\n${tail}\n${errors.join('\n')}`);
}

let page;
let dump = {};
let widest = 0;
let dayOneStat = '';
if (realDir) {
  // 실제 데이터: 앞의 30장만 풀고 탭들을 찍는다.
  page = await open('light', sessionSeed);
  await page.waitForSelector('.study .card');
  await shot(page, 'first');
  while (cardNo < 30) await stepOnce(page, 5);
  for (const [tab, key] of [['골라서', 'pickTab'], ['문장', 'sentences'], ['실수', 'mistakes']]) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await shot(page, key);
  }
} else {
// 1) 빈 저장소
page = await open('light', {});
await page.waitForSelector('.empty');
await shot(page, 'empty');

// 2) 첫날: 전부 처음 보는 카드. 다 풀면 멈춘다.
page = await open('light', sessionSeed);
await page.waitForSelector('.study .card');
await shot(page, 'first');
await playUntil(page, ['finished'], 4);
await shot(page, 'finished');
dayOneStat = await page.locator('.stream-stat').innerText();

// 3) 주제 말하기
await page.locator('.rows .row-btn').first().click();
await page.waitForSelector('.cues');
await shot(page, 'talk-ready');
await page.getByRole('button', { name: '시작', exact: true }).click();
await page.waitForTimeout(1500);
await shot(page, 'talk-running');
await page.getByRole('button', { name: '다 말했음' }).click();
await page.getByRole('button', { name: '2회차 시작' }).click();
await page.waitForTimeout(700);
await shot(page, 'talk-round2');
await page.getByRole('button', { name: '다 말했음' }).click();
await page.getByRole('button', { name: '3회차 시작' }).click();
await page.getByRole('button', { name: '다 말했음' }).click();
await page.locator('.stuck-btn').nth(1).click();
await shot(page, 'talk-check');
await page.getByRole('button', { name: /^끝/ }).click();

await page.getByRole('button', { name: '골라서', exact: true }).click();
await shot(page, 'pickTab');
await page.getByRole('button', { name: '문장', exact: true }).click();
await shot(page, 'sentences');
await page.getByRole('button', { name: '실수', exact: true }).click();
await shot(page, 'mistakes');
dump = await page.evaluate(() => window.__dump());
widest = await page.evaluate(() => document.documentElement.scrollWidth);

// 4) 다음 날: 어제 푼 카드가 복습으로 돌아온다. 두 장은 아직 안 본 카드로 남겨 둔다.
const nextDay = JSON.parse(JSON.stringify(dump));
let unseen = 2;
for (const [path, doc] of Object.entries(nextDay)) {
  if (!path.startsWith('state/t_')) continue;
  for (const [key, st] of Object.entries(doc.cards || {})) {
    if (unseen > 0 && key.endsWith('_build')) { delete doc.cards[key]; unseen -= 1; } else if (st.d) st.d = '2000-01-01';
  }
}
for (const path of Object.keys(nextDay)) if (path.startsWith('days/')) delete nextDay[path];
page = await open('light', nextDay);
await page.waitForSelector('.study .card');
await shot(page, 'day2-review');
await playUntil(page, ['marker', 'finished'], 0);
await shot(page, 'marker');

page = await open('dark', nextDay);
await page.waitForSelector('.study .card');
await shot(page, 'dark');
}

// 전부를 한 장에 모은다
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const sheet = await ctx.newPage();
  const cells = taken.map((t, i) => `<figure><img src="${t.file}"><figcaption><b>${i + 1}</b> ${t.caption}</figcaption></figure>`).join('');
  // 그림 파일을 읽으려면 file:// 페이지여야 해서, 모음 페이지를 파일로 쓰고 연다.
  writeFileSync(`${outDir}/sheet.html`, `<!doctype html><meta charset="utf8"><style>
    body{margin:0;padding:24px;background:#e9edf2;font:15px/1.4 system-ui,sans-serif;color:#151d2a}
    main{display:grid;grid-template-columns:repeat(5,1fr);gap:20px}
    figure{margin:0} img{width:100%;display:block;border-radius:14px;box-shadow:0 1px 4px rgba(0,0,0,.18)}
    figcaption{margin-top:8px} b{display:inline-block;min-width:1.5em;height:1.5em;line-height:1.5em;text-align:center;border-radius:50%;background:#151d2a;color:#fff;font-size:12px;margin-right:4px}
  </style><main>${cells}</main>`);
  await sheet.goto(`file://${outDir}/sheet.html`, { waitUntil: 'load' });
  await sheet.screenshot({ path: `${outDir}/sheet.png`, fullPage: true });
}

await browser.close();
const day = Object.entries(dump).find(([k]) => k.startsWith('days/'));
console.log(JSON.stringify({
  sheet: `${outDir}/sheet.png`,
  shots: taken.map((t, i) => `${i + 1} ${t.caption}`),
  missing: realDir ? [] : Object.keys(CAPTIONS).filter((k) => !seen.has(k)),
  cardsAnswered: cardNo, dayOneStat, scrollWidth: widest,
  docs: Object.keys(dump), day: day && day[1],
  ranks: Object.fromEntries(Object.entries(dump).filter(([k, v]) => v.ranks).map(([k, v]) => [k, v.ranks])),
  trapLogs: Object.fromEntries(Object.entries(dump).filter(([k, v]) => v.trapLog).map(([k, v]) => [k, v.trapLog])),
  errors,
}, null, 1));
