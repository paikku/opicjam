import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const C = require('../src/core.js');
const sample = JSON.parse(readFileSync(new URL('./sample-session.json', import.meta.url), 'utf8'));
const docs = () => [{ id: 's035', data: structuredClone(sample) }];
const byId = (cards) => new Map(cards.map((c) => [c.id, c]));

test('세션 JSON을 읽어 문장·실수·새 테마로 나눈다', () => {
  const lib = C.buildLibrary(docs());
  assert.equal(lib.rejected.length, 0);
  assert.equal(lib.sentences.size, 8);
  assert.equal(lib.sentences.get('bank-desc-01').deck, 'mine');
  assert.equal(lib.sentences.get('gym-routine-01').deck, 'new');
  assert.equal(lib.expressions.size, 2);
  assert.equal(lib.mistakes.get('article.an_umbrella').rank, '1');
  assert.deepEqual(lib.latest, { no: 35, date: '2026-11-28', nextStart: 'gym 루틴 말해 보기' });
  assert.equal(lib.themes.get('gym').titleKo, '헬스·운동');
});

test('같은 문서를 두 번 읽어도 결과가 같다 (멱등)', () => {
  const once = C.buildCards(C.buildLibrary(docs()), { grammar: { article: true, preposition: true } });
  const twice = C.buildCards(C.buildLibrary([...docs(), { id: 's035-copy', data: structuredClone(sample) }]), { grammar: { article: true, preposition: true } });
  assert.deepEqual(twice.map((c) => c.id).sort(), once.map((c) => c.id).sort());
});

test('모르는 schema_version과 깨진 문서는 이유와 함께 거부한다', () => {
  const lib = C.buildLibrary([
    { id: 'v2', data: { schema_version: 2, session: { no: 1, date: '2026-11-01' } } },
    { id: 'nodate', data: { schema_version: 1, session: { no: 1 } } },
    { id: 'junk', data: null },
  ]);
  assert.equal(lib.sentences.size, 0);
  assert.equal(lib.rejected.length, 3);
  assert.match(lib.rejected[0].reason, /schema_version 2/);
});

test('뒤 회차가 같은 id를 덮어쓰고, replaces는 예전 문장을 보관 처리한다', () => {
  const later = {
    schema_version: 1,
    session: { no: 36, date: '2026-11-29', topics: ['bank'] },
    sentences: [
      { id: 'bank-desc-02', ko: '저는 한 달에 한 번 은행에 가요.', en: 'I go to the bank once a month.', topic: 'bank', combo_type: 'description', replaces: 'bank-desc-01' },
      { id: 'bank-routine-01', ko: '보통 점심시간에 들러요.', en: 'I usually drop by during my lunch break.', topic: 'bank', combo_type: 'routine' },
      { id: 'gym-routine-01', ko: '저는 보통 퇴근하고 운동해요.', en: 'I usually work out after work.', topic: 'gym', combo_type: 'routine' },
    ],
    mistakes: [{ id: 'article.an_umbrella', category: 'article', rank: 2, wrong: "I didn't have umbrella.", right: "I didn't have an umbrella." }],
  };
  const lib = C.buildLibrary([{ id: 's036', data: later }, ...docs()]);
  assert.equal(lib.sentences.get('bank-desc-01').archived, true);
  assert.match(lib.sentences.get('bank-routine-01').en, /drop by/);
  assert.equal(lib.sentences.get('gym-routine-01').deck, 'mine', '세션에서 말한 새 테마 문장은 내 구문이 된다');
  assert.equal(lib.mistakes.get('article.an_umbrella').rank, '2', '숫자 순위도 문자열로 읽는다');
  const ids = C.buildCards(lib).map((c) => c.id);
  assert.ok(!ids.some((id) => id.startsWith('bank-desc-01#')), '보관된 문장은 카드가 없다');
  assert.ok(ids.includes('bank-desc-02#build'));
});

test('문장과 실수에서 카드를 만든다', () => {
  const lib = C.buildLibrary(docs());
  const cards = byId(C.buildCards(lib, { grammar: { article: true, preposition: true } }));

  const cloze = cards.get('bank-desc-01#cloze0');
  assert.equal(cloze.payload.text, 'I ___ go to the bank once a month.');
  assert.equal(cloze.payload.answer, 'made a rule to');
  assert.equal(cloze.reusable, true);
  assert.ok(cloze.payload.options.length >= 2 && cloze.payload.options.length <= 4);
  assert.equal(new Set(cloze.payload.options.map((o) => o.toLowerCase())).size, cloze.payload.options.length);

  const article = cards.get('bank-exp-01#article');
  assert.equal(article.payload.answer, 'an', '실수 장부에 있는 an umbrella 자리를 먼저 비운다');
  assert.match(article.payload.text, /have ___ umbrella/);
  assert.ok(!cards.has('bank-routine-01#prep'), 'stop by 같은 구동사는 전치사 빈칸으로 만들지 않는다');

  assert.equal(cards.get('gym-ex-01#intro').type, 'intro');
  assert.equal(cards.get('gym-routine-01#build').deck, 'new');
  assert.ok(![...cards.values()].some((c) => c.type === 'recall' || c.type === 'order_chunks'));

  assert.ok(cards.has('article.an_umbrella#pick'));
  assert.ok(cards.has('article.an_umbrella#cloze'));
  assert.ok(!cards.has('article.an_umbrella#find'), '빠진 단어는 틀린 곳 탭하기를 만들지 않는다');
  assert.deepEqual(cards.get('tense.went_yesterday#find').payload.errorIdx, [1]);
  assert.ok(![...cards.keys()].some((id) => id.startsWith('pronunciation.')), '발음은 카드로 만들지 않는다');

  for (const c of cards.values()) assert.match(c.key, /^[A-Za-z0-9_-]+$/);
});

test('조립 카드: 문장을 덩어리로 자르고, 단계마다 함정 보기를 붙인다', () => {
  const lib = C.buildLibrary(docs());
  const cards = byId(C.buildCards(lib));
  for (const s of lib.sentences.values()) {
    const card = cards.get(`${s.id}#build`);
    assert.ok(card, `${s.id} 조립 카드`);
    assert.equal(card.payload.steps.map((x) => x.answer).join(' '), s.en, '덩어리를 이으면 원문');
    for (const step of card.payload.steps) {
      assert.ok(step.options.length >= 1 && step.options.length <= 2);
      const all = [step.answer, ...step.options.map((o) => o.text)].map((x) => x.toLowerCase());
      assert.equal(new Set(all).size, all.length, '보기가 겹치지 않는다');
    }
    assert.ok(card.payload.steps.some((x) => !x.given), '직접 고를 단계가 남아 있다');
  }

  const bank = cards.get('bank-desc-01#build').payload.steps;
  assert.deepEqual(bank.map((x) => x.answer), ['I made a rule to', 'go to the bank', 'once a month.'], 'order_split을 그대로 쓴다');
  assert.ok(bank[1].options.some((o) => o.text === 'go to bank' && o.tag === 'article'), '관사를 뺀 함정');
  assert.ok(bank[2].options.every((o) => o.text.endsWith('.')), '마지막 덩어리 보기는 모두 마침표로 끝난다');

  const auto = cards.get('bank-exp-01#build').payload.steps.map((x) => x.answer);
  assert.ok(auto.includes('soaking wet') && auto.includes('One time'), 'chunks가 덩어리 경계가 된다');
  assert.ok(cards.get('bank-exp-01#build').payload.steps.at(-1).options.some((o) => o.text === 'have a umbrella.'), 'a/an을 바꾼 함정');

  const comma = cards.get('cafe-comp-01#build').payload.steps[0];
  assert.ok(comma.options.every((o) => o.text.endsWith(',')), '쉼표도 보기마다 맞춘다');
});

test('함정 변형: 뜻이 모호해지는 변형은 만들지 않는다', () => {
  const texts = (seg, next, traps) => C.trapVariants(seg, next, traps || new Map()).map((v) => v.text);
  assert.deepEqual(texts('made a rule to', 'go'), ['made rule to', 'made an rule to']);
  assert.deepEqual(texts('I like the', 'cafes'), [], 'the + 복수형은 빼도 말이 될 수 있어서 건드리지 않는다');
  assert.deepEqual(texts('A friend of mine', ''), ['Friend of mine', 'An friend of mine']);
  assert.deepEqual(texts('on weekends', '', new Map([['on weekends', 'in']])), ['in weekends']);
  assert.deepEqual(texts('at the bank', ''), ['at bank'], '실수 장부에 없는 전치사는 바꾸지 않는다');
});

test('관사 실수가 1~2순위가 아니면 관사 빈칸 카드를 만들지 않는다', () => {
  const cards = C.buildCards(C.buildLibrary(docs()));
  assert.ok(!cards.some((c) => c.id.endsWith('#article')));
});

test('간격 복습: 정답은 한 단계 올리고 0→1→3→7→14→30일 뒤에 다시 나온다', () => {
  const card = { type: 'build', deck: 'mine', reusable: false };
  let st;
  let day = '2026-12-01';
  const gaps = [];
  for (let i = 0; i < 6; i++) {
    const r = C.applyAnswer(card, st, 'known', day, 'core');
    gaps.push((Date.parse(r.state.d) - Date.parse(day)) / 86400000);
    st = r.state;
    day = st.d;
  }
  assert.deepEqual(gaps, [1, 3, 7, 14, 30, 30]);
  assert.equal(st.s, 5);
  assert.equal(st.t, 6);
});

test('간격 복습: 헷갈림은 단계 유지·내일, 몰랐음은 1단계·내일', () => {
  const card = { type: 'build', deck: 'mine', reusable: false };
  const st = { s: 3, d: '2026-12-01', c: 3, t: 3, l: '2026-11-24' };
  const unsure = C.applyAnswer(card, st, 'unsure', '2026-12-01', 'core').state;
  assert.deepEqual([unsure.s, unsure.d], [3, '2026-12-02']);
  const unknown = C.applyAnswer(card, st, 'unknown', '2026-12-01', 'core');
  assert.deepEqual([unknown.state.s, unknown.state.d, unknown.state.c, unknown.correct], [1, '2026-12-02', 0, false]);
  assert.deepEqual([unknown.state.w, unknown.state.lw], [1, '2026-12-01'], '틀린 횟수와 날짜를 남긴다');
});

test('돌려 쓰는 덩어리는 간격을 한 단계 짧게 쓴다', () => {
  const st = { s: 2, d: '2026-12-01', c: 2, t: 2, l: '2026-11-28' };
  const normal = C.applyAnswer({ type: 'cloze_choice', deck: 'mine', reusable: false }, st, 'correct', '2026-12-01', 'core').state;
  const reusable = C.applyAnswer({ type: 'cloze_choice', deck: 'mine', reusable: true }, st, 'correct', '2026-12-01', 'core').state;
  assert.equal(normal.d, '2026-12-08');
  assert.equal(reusable.d, '2026-12-04');
});

test('자유 연습: 복습일 전의 카드는 맞혀도 그대로, 틀리면 반영된다', () => {
  const card = { type: 'build', deck: 'mine', reusable: false };
  const st = { s: 3, d: '2026-12-10', c: 3, t: 3, l: '2026-12-03' };
  const right = C.applyAnswer(card, st, 'known', '2026-12-05', 'free');
  assert.equal(right.changed, false);
  assert.deepEqual(right.state, st);
  const wrong = C.applyAnswer(card, st, 'unknown', '2026-12-05', 'free');
  assert.deepEqual([wrong.state.s, wrong.state.d], [1, '2026-12-06']);
  const fresh = C.applyAnswer(card, undefined, 'known', '2026-12-05', 'free');
  assert.equal(fresh.state.s, 1, '처음 보는 카드는 자유 연습에서도 정상 반영');
});

test('실수 카드는 서로 다른 날 세 번 연속 맞히면 졸업하고, 다시 틀리면 돌아온다', () => {
  const card = { type: 'pick_correct', deck: 'mistake', reusable: false };
  let st = C.applyAnswer(card, undefined, 'correct', '2026-12-01', 'core').state;
  st = C.applyAnswer(card, st, 'correct', '2026-12-01', 'core').state;
  assert.equal(st.c, 1, '같은 날 두 번은 한 번으로 센다');
  st = C.applyAnswer(card, st, 'correct', '2026-12-02', 'core').state;
  assert.notEqual(st.g, 1);
  st = C.applyAnswer(card, st, 'correct', '2026-12-05', 'core').state;
  assert.equal(st.g, 1);
  assert.equal(C.isDue(st, '2027-01-01'), false);
  st = C.applyAnswer(card, st, 'wrong', '2026-12-20', 'free').state;
  assert.deepEqual([st.g, st.s, st.d], [0, 1, '2026-12-21']);
});

test('새 테마 카드는 네 번 맞히면 내 구문 덱으로 넘어간다', () => {
  const card = { type: 'build', deck: 'new', reusable: false };
  let st = C.applyAnswer(card, undefined, 'seen', '2026-12-01', 'core').state;
  assert.deepEqual([st.s, st.d], [0, '2026-12-02']);
  let day = st.d;
  for (let i = 0; i < 4; i++) {
    assert.equal(C.deckOf(card, st), 'new');
    st = C.applyAnswer(card, st, 'known', day, 'core').state;
    day = st.d;
  }
  assert.equal(C.deckOf(card, st), 'mine');
});

test('실수 순위: 세 학습일 조용하면 한 단계 내리고, 사흘 안에 두 번 틀리면 1순위', () => {
  const m = { rank: '2', date: '2026-11-28' };
  const days = ['2026-11-28', '2026-11-29', '2026-11-30', '2026-12-01'];
  assert.equal(C.effectiveRank(m, undefined, days.slice(0, 3), '2026-11-30'), '2');
  assert.equal(C.effectiveRank(m, undefined, days, '2026-12-01'), '3');

  let rs = C.rankAfterWrong(m, undefined, days, '2026-12-01');
  assert.deepEqual([rs.r, rs.since], ['3', '2026-12-01']);
  rs = C.rankAfterWrong(m, rs, days.concat('2026-12-02'), '2026-12-02');
  assert.equal(rs.r, '1');

  const graduated = { rank: 'graduated', date: '2026-11-01' };
  assert.equal(C.rankAfterWrong(graduated, undefined, days, '2026-12-01').r, '2');

  const reimported = { rank: '1', date: '2026-12-05' };
  assert.equal(C.effectiveRank(reimported, rs, ['2026-12-05'], '2026-12-05'), '1', '나중 세션 JSON의 순위가 기준');
});

function stream(overrides) {
  const lib = C.buildLibrary(docs());
  const cards = C.buildCards(lib, { grammar: { article: true, preposition: true } });
  const ctx = Object.assign({
    today: '2026-12-01', states: new Map(), n: 0, recent: [], reask: [], shown: new Map(), lastTopic: null,
    rankOf: (id) => lib.mistakes.get(id).rank,
    categoryRank: (cat) => (cat === 'article' ? '1' : '3'),
    rand: () => 0,
  }, overrides);
  return { lib, cards, ctx };
}
const seenAll = (cards, patch) => new Map(cards.map((c) => [c.key, Object.assign({ s: 3, d: '2099-01-01', c: 1, t: 1, l: '2026-11-20', x: 1 }, patch && patch(c))]));

test('끝없는 출제: 다섯 장마다 실수 2 · 내 구문 2 · 새 테마 1', () => {
  const { cards, ctx } = stream();
  const groups = [0, 1, 2, 3, 4].map((n) => {
    const { card } = C.pickNext(cards, Object.assign({}, ctx, { n }));
    return C.streamGroup(card, undefined);
  });
  assert.deepEqual(groups, ['mistake', 'mine', 'mistake', 'new', 'mine']);
  assert.equal(C.pickNext(cards, Object.assign({}, ctx, { n: 3 })).card.id, 'gym-ex-01#intro', '새 테마는 표현 익히기부터');
  const first = C.pickNext(cards, ctx);
  assert.equal(first.reason, 'fresh');
  assert.ok(first.card.category === 'article' || first.card.payload.grammar === 'article', '1순위 실수가 먼저');
});

test('끝없는 출제: 방금 틀린 카드는 몇 장 뒤에 다시 나온다', () => {
  const { cards, ctx } = stream({ n: 7, reask: [{ id: 'cafe-desc-01#build', at: 9 }] });
  assert.notEqual(C.pickNext(cards, ctx).card.id, 'cafe-desc-01#build', '아직 때가 안 됨');
  for (let n = 0; n < 9; n++) assert.notEqual(C.pickNext(cards, Object.assign({}, ctx, { n })).card.id, 'cafe-desc-01#build', '기다리는 동안은 다른 자리에도 안 나온다');
  const again = C.pickNext(cards, Object.assign({}, ctx, { n: 9 }));
  assert.deepEqual([again.card.id, again.reason], ['cafe-desc-01#build', 'again']);
});

test('끝없는 출제: 복습일이 된 카드가 새 카드보다 먼저다', () => {
  const { cards, ctx } = stream({ n: 1 });
  ctx.states.set(C.keyOf('cafe-routine-01#cloze0'), { s: 2, d: '2026-11-30', c: 1, t: 2, l: '2026-11-27' });
  const pick = C.pickNext(cards, ctx);
  assert.deepEqual([pick.card.id, pick.reason], ['cafe-routine-01#cloze0', 'due']);
});

test('끝없는 출제: 새 테마 문장은 조립 카드를 만나기 전에 다른 유형이 안 나온다', () => {
  const { cards, ctx } = stream({ n: 3 });
  for (const c of cards) if (c.type === 'intro') ctx.states.set(c.key, { s: 0, d: null, c: 0, t: 0, l: '2026-11-30', x: 1 });
  assert.equal(C.pickNext(cards, ctx).card.id, 'gym-routine-01#build');
  ctx.states.set(C.keyOf('gym-routine-01#build'), { s: 0, d: '2026-12-02', c: 0, t: 0, l: '2026-12-01' });
  ctx.recent = ['gym-routine-01'];
  assert.equal(C.pickNext(cards, ctx).card.id, 'gym-routine-02#build', '둘째 문장도 조립부터');
});

test('끝없는 출제: 낼 것이 다 떨어져도 약한 카드부터 미리 연습으로 계속 낸다', () => {
  const { cards, ctx } = stream({ n: 1 });
  ctx.states = seenAll(cards, (c) => (c.id === 'bank-exp-01#build' ? { s: 1, w: 3, lw: '2026-11-29' } : null));
  const pick = C.pickNext(cards, ctx);
  assert.deepEqual([pick.card.id, pick.reason], ['bank-exp-01#build', 'ahead'], '많이 틀리고 최근에 틀린 카드부터');

  ctx.shown = new Map([['bank-exp-01#build', 1]]);
  assert.notEqual(C.pickNext(cards, ctx).card.id, 'bank-exp-01#build', '이번에 이미 낸 카드는 뒤로 밀린다');

  let state = { n: 0, recent: [], shown: new Map() };
  const served = [];
  for (let i = 0; i < 40; i++) {
    const { card } = C.pickNext(cards, Object.assign({}, ctx, state, { rand: Math.random }));
    served.push(card);
    state = { n: state.n + 1, recent: state.recent.concat(card.sourceId), shown: new Map(state.shown).set(card.id, (state.shown.get(card.id) || 0) + 1) };
  }
  assert.equal(served.length, 40, '끝나지 않는다');
  for (let i = 1; i < served.length; i++) assert.notEqual(served[i].sourceId, served[i - 1].sourceId, '같은 문장이 연달아 나오지 않는다');
  assert.ok(served.filter((c) => C.streamGroup(c, ctx.states.get(c.key)) === 'mistake').length >= 12, '실수 연습이 계속 섞인다');
});

test('끝없는 출제: 졸업한 실수는 안 나오고, 카드가 없으면 null', () => {
  const { cards, ctx } = stream({ rankOf: () => 'graduated', categoryRank: () => 'graduated' });
  for (let n = 0; n < 10; n++) assert.notEqual(C.pickNext(cards, Object.assign({}, ctx, { n })).card.deck, 'mistake');
  assert.equal(C.pickNext([], ctx), null);
});

test('자유 연습: 주제 통독은 답변 순서대로, 실수 사냥은 카테고리 카드만', () => {
  const cards = C.buildCards(C.buildLibrary(docs()), { grammar: { article: true, preposition: true } });
  assert.deepEqual(C.topicRun(cards, 'bank').map((c) => c.sentenceId), ['bank-desc-01', 'bank-routine-01', 'bank-exp-01']);
  assert.deepEqual(C.topicRun(cards, 'cafe').map((c) => c.sentenceId), ['cafe-desc-01', 'cafe-routine-01', 'cafe-comp-01']);
  const hunt = C.huntCards(cards, 'article');
  assert.ok(hunt.some((c) => c.id === 'article.an_umbrella#pick'));
  assert.ok(hunt.some((c) => c.id === 'bank-exp-01#article'), '관사 사냥에는 내 문장의 관사 빈칸도 들어간다');
  assert.ok(hunt.every((c) => c.category === 'article' || c.payload.grammar === 'article'));
});

test('연속 학습일', () => {
  assert.equal(C.streak(['2026-11-28', '2026-11-29', '2026-11-30'], '2026-11-30'), 3);
  assert.equal(C.streak(['2026-11-28', '2026-11-29'], '2026-11-30'), 2, '오늘 아직 안 했어도 어제까지는 이어진다');
  assert.equal(C.streak(['2026-11-27'], '2026-11-30'), 0);
});
