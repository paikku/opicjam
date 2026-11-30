// opicjam 화면과 저장소 연결. 계산은 전부 OpicCore(core.js)에 있다.
(function () {
  const C = OpicCore;
  const root = document.getElementById('app');

  const CATEGORY_KO = {
    article: '관사', article_extra: '필요 없는 관사', tense: '시제', preposition: '전치사',
    subject_drop: '주어 빠짐', plural: '복수형', third_person_s: '3인칭 -s', word_order: '어순',
    word_choice: '단어 선택', frame: '문장 틀', pronunciation: '발음', other: '기타',
  };
  const RANK_KO = { 1: '1순위', 2: '2순위', 3: '3순위', watch: '지켜보는 중', graduated: '졸업' };
  const DECK_KO = { mistake: '실수', mine: '내 구문', new: '새 테마' };

  const S = {
    phase: 'loading', slow: false, errorCode: null,
    view: 'study', filterTopic: null,
    db: null, sessionDocs: [], lib: null, cards: [],
    states: new Map(), ranks: new Map(), days: new Map(), knownDocs: new Set(),
    today: C.localDate(), stream: null, picked: null, result: null, linked: new Set(), saveFailed: false, toast: null,
  };

  // ---------- DOM 도구 ----------
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'onclick') el.addEventListener('click', v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat(3)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  const ICONS = {
    speaker: 'M4 9v6h4l5 4V5L8 9H4zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z',
    close: 'M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4 17.6 5 12 10.6z',
    check: 'M9.2 16.6 4.9 12.3l-1.4 1.4 5.7 5.7L20.5 8.1l-1.4-1.4z',
  };
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'icon');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', ICONS[name]);
    path.setAttribute('fill', 'currentColor');
    svg.append(path);
    return svg;
  }

  // ---------- 영어 읽기 ----------
  let claudeTts = null;
  function speak(text) {
    if (!text) return;
    const fallback = () => {
      if (claudeTts) claudeTts.speak(text, { language: 'en' }).catch(() => {});
    };
    try {
      if (!('speechSynthesis' in window)) return fallback();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 0.95;
      u.onerror = fallback;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    } catch (e) {
      fallback();
    }
  }
  function speakButton(text, label) {
    return h('button', { class: 'btn-icon', type: 'button', 'aria-label': label || '영어로 듣기', onclick: (e) => { e.stopPropagation(); speak(text); } }, icon('speaker'));
  }

  // ---------- 저장 ----------
  function deepMerge(a, b) {
    const out = Object.assign({}, a);
    for (const [k, v] of Object.entries(b)) {
      const isObj = v && typeof v === 'object' && !Array.isArray(v);
      out[k] = isObj && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k]) ? deepMerge(out[k], v) : v;
    }
    return out;
  }

  // 문서 하나에 한 번에 하나씩만 쓴다. 쓰는 동안 들어온 변경은 모아서 다음에 쓴다.
  const writers = new Map();
  function writer(path) {
    if (writers.has(path)) return writers.get(path);
    let pending = null;
    let busy = false;
    async function flush() {
      if (busy || !pending) return;
      busy = true;
      const patch = pending;
      pending = null;
      try {
        const ref = S.db.doc(path);
        if (!S.knownDocs.has(path)) {
          const snap = await ref.get();
          if (snap.exists) S.knownDocs.add(path);
        }
        if (S.knownDocs.has(path)) await ref.update(patch);
        else {
          await ref.set(patch);
          S.knownDocs.add(path);
        }
        if (S.saveFailed) {
          S.saveFailed = false;
          renderBanner();
        }
        busy = false;
        flush();
      } catch (e) {
        pending = deepMerge(patch, pending || {});
        busy = false;
        S.saveFailed = true;
        renderBanner();
        setTimeout(flush, 5000);
      }
    }
    const w = { patch(p) { pending = deepMerge(pending || {}, p); flush(); } };
    writers.set(path, w);
    return w;
  }

  // ---------- 파생 데이터 ----------
  const answeredOn = (log) => (log && log.n) || 0;
  function studyDays() {
    const set = new Set(S.lib ? S.lib.sessionDates : []);
    for (const [date, log] of S.days) if (answeredOn(log) > 0) set.add(date);
    return [...set].sort();
  }
  function activeDays() {
    return [...S.days].filter(([, log]) => answeredOn(log) > 0).map(([d]) => d);
  }
  function rankOf(mistakeId) {
    const m = S.lib.mistakes.get(mistakeId);
    if (!m) return 'watch';
    return C.effectiveRank(m, S.ranks.get(C.keyOf(mistakeId)), studyDays(), S.today);
  }
  // 카테고리에서 가장 높은 순위. 관사는 '필요 없는 관사'까지 한 묶음으로 본다.
  function categoryRank(category) {
    const family = category === 'article' ? ['article', 'article_extra'] : [category];
    let best = C.RANKS.length - 1;
    for (const m of S.lib.mistakes.values()) {
      if (family.includes(m.category)) best = Math.min(best, C.RANKS.indexOf(rankOf(m.id)));
    }
    return C.RANKS[best];
  }
  function dayLog() {
    return Object.assign({ date: S.today, n: 0, right: 0, newCount: 0, wrong: [] }, S.days.get(S.today));
  }
  function rebuild() {
    S.today = C.localDate();
    S.lib = C.buildLibrary(S.sessionDocs);
    const hot = (cat) => ['1', '2'].includes(categoryRank(cat));
    S.cards = C.buildCards(S.lib, { grammar: { article: hot('article'), preposition: hot('preposition') } });
    S.linked = new Set();
    for (const sen of S.lib.sentences.values()) {
      if (sen.mistakeIds.some((id) => S.lib.mistakes.has(id) && ['1', '2'].includes(rankOf(id)))) S.linked.add(sen.id);
    }
  }
  function topicLabel(topic) {
    const th = S.lib.themes.get(topic);
    return th && th.titleKo !== topic ? `${th.titleKo} · ${topic}` : topic;
  }
  const activeRun = () => S.picked || S.stream;

  // ---------- 시작 ----------
  async function boot() {
    render();
    let db = null;
    try {
      db = await window.claude.use('db');
      window.claude.use('tts').then((t) => { claudeTts = t; }).catch(() => {});
    } catch (e) {
      db = null;
    }
    if (!db) {
      S.phase = 'nodb';
      return render();
    }
    S.db = db;
    const slowTimer = setTimeout(() => { S.slow = true; if (S.phase === 'loading') render(); }, 10000);

    try {
      const [stateSnap, daySnap] = await Promise.all([db.collection('state').get(), db.collection('days').get()]);
      for (const d of stateSnap.docs) {
        const data = d.data() || {};
        S.knownDocs.add(`state/${d.id}`);
        for (const [k, v] of Object.entries(data.cards || {})) S.states.set(k, v);
        for (const [k, v] of Object.entries(data.ranks || {})) S.ranks.set(k, v);
      }
      for (const d of daySnap.docs) {
        S.knownDocs.add(`days/${d.id}`);
        S.days.set(d.id, d.data() || {});
      }
    } catch (e) {
      clearTimeout(slowTimer);
      S.phase = 'error';
      S.errorCode = e && e.code;
      return render();
    }

    db.collection('sessions').onSnapshot((snap) => {
      S.sessionDocs = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
      if (!snap.metadata.fromCache) {
        clearTimeout(slowTimer);
        S.slow = false;
      }
      S.phase = 'ready';
      rebuild();
      const idle = !S.stream;
      ensureStream();
      if (idle || S.view !== 'study') render();
    }, (err) => {
      clearTimeout(slowTimer);
      S.phase = 'error';
      S.errorCode = err && err.code;
      render();
    });
  }

  // ---------- 학습 진행 ----------
  // 끝없는 출제: 카드를 미리 뽑아 두지 않고, 한 장 풀 때마다 다음 한 장을 고른다.
  function ensureStream() {
    if (!S.cards.length) {
      S.stream = null;
      return;
    }
    if (S.stream) return;
    S.stream = { stream: true, title: '학습', queue: [], i: 0, n: 0, recent: [], reask: [], shown: new Map(), lastTopic: null, answered: 0, right: 0, wrong: [], streak: 0 };
    advanceStream();
  }

  function advanceStream() {
    const run = S.stream;
    S.today = C.localDate();
    const pick = C.pickNext(S.cards, {
      today: S.today, states: S.states, rankOf, categoryRank, linked: S.linked,
      n: run.n, recent: run.recent, reask: run.reask, shown: run.shown, lastTopic: run.lastTopic,
    });
    if (!pick) {
      S.stream = null;
      return;
    }
    run.queue = [pick.card];
    run.i = 0;
    run.reason = pick.reason;
    prepareCard(run);
  }

  function startPicked(title, queue, opts) {
    if (!queue.length) {
      S.toast = '지금 풀 카드가 없습니다.';
      return render();
    }
    S.picked = Object.assign({ title, queue, i: 0, answered: 0, right: 0, wrong: [], streak: 0, endless: false }, opts);
    S.result = null;
    S.view = 'study';
    prepareCard(S.picked);
    render();
  }

  function prepareCard(run) {
    const card = run.queue[run.i];
    const fresh = !C.isSeen(S.states.get(card.key));
    run.step = card.type === 'build' && card.deck === 'new' && fresh ? 'preview' : 'ask';
    run.ui = {};
    if (card.type === 'cloze_choice') run.ui.options = card.payload.fixedOrder ? card.payload.options.slice() : C.shuffle(card.payload.options);
    if (card.type === 'pick_correct') run.ui.sides = C.shuffle(['wrong', 'right']);
    if (card.type === 'build') {
      const steps = card.payload.steps;
      run.ui.options = steps.map((st) => C.shuffle([st.answer, ...st.options.map((o) => o.text)]));
      run.ui.slips = new Map();
      run.ui.k = steps.findIndex((st) => !st.given);
    }
  }

  function answer(result) {
    const run = activeRun();
    const card = run.queue[run.i];
    const prev = S.states.get(card.key);
    const wasFresh = !C.isSeen(prev);
    const out = C.applyAnswer(card, prev, result, S.today, 'free');
    if (out.changed) {
      S.states.set(card.key, out.state);
      writer(`state/${card.bucket}`).patch({ cards: { [card.key]: out.state } });
    }
    const log = dayLog();
    log.n += 1;
    if (wasFresh && card.type !== 'intro' && out.changed) log.newCount += 1;
    if (out.correct === true) {
      log.right += 1;
      run.right += 1;
      run.streak += 1;
    } else if (out.correct === false) {
      run.streak = 0;
      if (!run.wrong.includes(card)) run.wrong.push(card);
      log.wrong = [...new Set(log.wrong.concat(card.id))].slice(-40);
      if (card.mistakeId) {
        const m = S.lib.mistakes.get(card.mistakeId);
        const key = C.keyOf(card.mistakeId);
        const rs = C.rankAfterWrong(m, S.ranks.get(key), studyDays(), S.today);
        S.ranks.set(key, rs);
        writer(`state/${card.bucket}`).patch({ ranks: { [key]: rs } });
      }
    }
    if (run.stream) {
      // 틀리면 다섯 장쯤 뒤에 다시 낸다. 맞히면 대기에서 뺀다. 같은 카드는 한 번에 세 번까지만.
      const at = run.reask.findIndex((r) => r.id === card.id);
      if (out.correct === false) {
        const tries = at >= 0 ? run.reask[at].tries + 1 : 1;
        if (at >= 0) run.reask.splice(at, 1);
        if (tries <= 3) run.reask.push({ id: card.id, at: run.n + 5, tries });
      } else if (at >= 0) {
        run.reask.splice(at, 1);
      }
    }
    run.answered += 1;
    run.lastCorrect = out.correct;
    S.days.set(S.today, log);
    writer(`days/${S.today}`).patch(log);
  }

  function nextCard() {
    const run = activeRun();
    if (run.stream) {
      const card = run.queue[run.i];
      run.n += 1;
      run.recent = run.recent.concat(card.sourceId).slice(-12);
      run.shown.set(card.id, (run.shown.get(card.id) || 0) + 1);
      run.lastTopic = card.topic;
      advanceStream();
      return render();
    }
    run.i += 1;
    if (run.i >= run.queue.length) {
      if (!run.endless) return finishPicked();
      run.queue = C.shuffle(run.queue);
      run.i = 0;
    }
    prepareCard(run);
    render();
  }

  function finishPicked() {
    const run = S.picked;
    S.picked = null;
    if (run.answered > 0) {
      S.result = { title: run.title, answered: run.answered, right: run.right, wrong: run.wrong.slice(0, 3), wrongTotal: run.wrong.length };
      S.view = 'result';
    } else {
      S.view = 'pick';
    }
    rebuild();
    render();
  }

  // ---------- 화면: 공통 ----------
  function renderBanner() {
    const el = document.getElementById('banner');
    if (!el) return;
    el.hidden = !S.saveFailed;
  }

  function render() {
    root.textContent = '';
    root.append(h('div', { id: 'banner', class: 'banner', hidden: !S.saveFailed, role: 'status' }, '저장이 안 되고 있습니다. 연결되면 다시 시도합니다.'));
    if (S.phase !== 'ready') return root.append(renderWaiting());
    if (S.view === 'result' && S.result) return root.append(renderResult());
    if (S.view === 'study' && S.picked) return root.append(renderStudy(S.picked));
    root.append(renderTabs());
    if (S.view === 'study') root.append(S.stream ? renderStudy(S.stream) : renderEmpty());
    else root.append(({ pick: renderPick, sentences: renderSentences, mistakes: renderMistakes }[S.view] || renderPick)());
    if (S.toast) {
      root.append(h('div', { class: 'toast', role: 'status' }, S.toast));
      S.toast = null;
    }
  }

  function renderWaiting() {
    const messages = {
      loading: S.slow ? '저장소가 아직 응답하지 않습니다. 연결을 기다리는 중입니다.' : '카드를 불러오는 중입니다.',
      nodb: 'claude.ai에 로그인한 상태로 열어야 카드를 불러올 수 있습니다.',
      error: `저장소를 읽지 못했습니다. 페이지를 다시 열어 주세요. (${S.errorCode || '알 수 없음'})`,
    };
    return h('main', { class: 'page' }, h('h1', { class: 'brand' }, 'opicjam'), h('p', { class: 'muted' }, messages[S.phase]));
  }

  function renderTabs() {
    const tab = (view, label) => h('button', {
      type: 'button', class: `nav-tab${S.view === view ? ' is-on' : ''}`, 'aria-current': S.view === view ? 'page' : null,
      onclick: () => { S.view = view; render(); window.scrollTo(0, 0); },
    }, label);
    return h('nav', { class: 'nav' }, tab('study', '학습'), tab('pick', '골라서'), tab('sentences', '문장'), tab('mistakes', '실수'));
  }

  function renderEmpty() {
    return h('main', { class: 'page' },
      h('section', { class: 'empty' },
        h('strong', null, '아직 카드가 없습니다.'),
        h('p', null, '오픽 프로젝트에서 세션을 마치면 Claude가 세션 JSON을 이 페이지의 저장소에 쓰고, 여기에 문제가 나오기 시작합니다.')),
      renderRejected());
  }

  // ---------- 화면: 골라서 ----------
  function renderPick() {
    const lib = S.lib;
    const page = h('main', { class: 'page' });
    if (!S.cards.length) {
      page.append(h('p', { class: 'muted' }, '아직 카드가 없습니다.'));
      return page;
    }
    const row = (label, meta, onclick) => h('button', { type: 'button', class: 'row-btn', onclick },
      h('span', { class: 'row-main' }, label), h('span', { class: 'row-meta' }, meta));

    const byId = new Map(S.cards.map((c) => [c.id, c]));
    const todayWrong = dayLog().wrong.map((id) => byId.get(id)).filter(Boolean);
    if (todayWrong.length) {
      page.append(h('section', { class: 'block' }, h('h2', null, '오늘 틀린 것'),
        h('div', { class: 'rows' }, row('다시 풀기', `${todayWrong.length}장`, () => startPicked('오늘 틀린 것', C.shuffle(todayWrong))))));
    }

    const topics = new Map();
    for (const s of lib.sentences.values()) if (!s.archived) topics.set(s.topic, (topics.get(s.topic) || 0) + 1);
    if (topics.size) {
      page.append(h('section', { class: 'block' },
        h('h2', null, '주제 통독'),
        h('p', { class: 'muted small' }, '한 주제의 내 문장을 답변 순서대로 이어서 조립합니다.'),
        h('div', { class: 'rows' }, [...topics].sort((a, b) => b[1] - a[1]).map(([topic, n]) =>
          row(topicLabel(topic), `${n}문장`, () => startPicked(`주제 통독 · ${topic}`, C.topicRun(S.cards, topic)))))));
    }

    const cats = new Map();
    for (const m of lib.mistakes.values()) if (m.category !== 'pronunciation') cats.set(m.category, C.huntCards(S.cards, m.category).length);
    const huntable = [...cats].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    if (huntable.length) {
      page.append(h('section', { class: 'block' },
        h('h2', null, '실수 사냥'),
        h('p', { class: 'muted small' }, '한 가지 실수만 골라 멈출 때까지 계속 풉니다.'),
        h('div', { class: 'rows' }, huntable.map(([cat, n]) =>
          row(CATEGORY_KO[cat] || cat, `${n}장`, () => startPicked(`실수 사냥 · ${CATEGORY_KO[cat] || cat}`, C.shuffle(C.huntCards(S.cards, cat)), { endless: true }))))));
    }
    const rejected = renderRejected();
    if (rejected) page.append(rejected);
    return page;
  }

  function renderRejected() {
    const bad = S.lib ? S.lib.rejected : [];
    if (!bad.length) return null;
    return h('section', { class: 'block' },
      h('h2', null, '읽지 못한 세션 문서'),
      h('ul', { class: 'plain' }, bad.map((r) => h('li', null, h('code', null, String(r.id)), ` ${r.reason}`))));
  }

  // ---------- 화면: 학습 ----------
  function renderStudy(run) {
    const card = run.queue[run.i];
    const p = card.payload;
    const wrap = h('main', { class: 'study' });

    if (run.stream) {
      const log = dayLog();
      const left = C.DAILY_GOAL - log.n;
      const days = C.streak(activeDays(), S.today);
      wrap.append(h('header', { class: 'stream-top' },
        h('div', { class: 'bar' }, h('div', { class: `bar-fill${left <= 0 ? ' is-done' : ''}`, style: `width:${Math.min(100, Math.round((log.n / C.DAILY_GOAL) * 100))}%` })),
        h('p', { class: 'stream-stat' },
          h('span', null, `오늘 ${log.n}장`),
          h('span', { class: left <= 0 ? 'is-done' : '' }, left > 0 ? `필수까지 ${left}장` : '오늘 필수 끝'),
          h('span', null, days > 0 ? `${days}일 연속` : ''))));
    } else {
      const progress = run.endless ? `연속 정답 ${run.streak}` : `${run.i + 1} / ${run.queue.length}`;
      wrap.append(h('header', { class: 'study-top' },
        h('button', { type: 'button', class: 'btn-icon', 'aria-label': '그만하기', onclick: finishPicked }, icon('close')),
        h('div', { class: 'bar' }, h('div', { class: 'bar-fill', style: `width:${run.endless ? 100 : Math.round((run.i / run.queue.length) * 100)}%` })),
        h('span', { class: 'study-count' }, progress)));
    }

    const deckLabel = DECK_KO[C.deckOf(card, S.states.get(card.key))];
    const where = card.deck === 'mistake' ? (CATEGORY_KO[card.category] || card.category) : card.topic;
    const again = run.stream && run.reason === 'again';
    const why = run.stream ? { due: '복습', fresh: '처음', ahead: '미리 연습' }[run.reason] : null;
    const body = h('section', { class: 'card' },
      h('p', { class: 'eyebrow' }, [deckLabel, where, why].filter(Boolean).join(' · '), again ? h('span', { class: 'tag tag-again' }, '방금 틀림') : null));
    const controls = h('footer', { class: 'controls' });
    wrap.append(body, controls);

    const feedback = (ok, sentence, note) => {
      body.append(h('div', { class: `verdict ${ok ? 'is-ok' : 'is-bad'}` },
        h('p', { class: 'verdict-word' }, ok ? '맞았습니다' : '틀렸습니다'),
        h('div', { class: 'answer-line' }, h('p', { class: 'en' }, sentence), speakButton(sentence)),
        note ? h('p', { class: 'note' }, note) : null));
      controls.append(h('button', { type: 'button', class: 'btn btn-primary', onclick: nextCard }, '다음'));
    };

    if (card.type === 'intro') {
      body.append(
        h('p', { class: 'prompt-en' }, p.chunk), h('p', { class: 'prompt-ko' }, p.ko),
        p.exampleEn ? h('div', { class: 'answer-line' }, h('p', { class: 'en' }, p.exampleEn), speakButton(p.exampleEn)) : null,
        p.exampleKo ? h('p', { class: 'muted' }, p.exampleKo) : null);
      controls.append(h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { answer('seen'); nextCard(); } }, '다음'));
    } else if (card.type === 'build') {
      const steps = p.steps;
      body.append(h('p', { class: 'prompt-ko big' }, p.ko));
      if (run.step === 'preview') {
        body.append(h('div', { class: 'answer-line' }, h('p', { class: 'en' }, p.en), speakButton(p.en)), p.note ? h('p', { class: 'note' }, p.note) : null,
          h('p', { class: 'muted small' }, '처음 보는 문장입니다. 소리 내어 한 번 읽고 넘어가세요. 다음부터는 직접 조립합니다.'));
        controls.append(h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { answer('seen'); nextCard(); } }, '다음'));
      } else {
        const done = run.step === 'feedback';
        const k = done ? steps.length : run.ui.k;
        const line = h('p', { class: 'assembly' });
        steps.slice(0, k).forEach((st, i) => {
          const slip = run.ui.slips.get(i);
          line.append(h('span', { class: `seg${slip ? ' is-fixed' : ''}` }, slip ? h('s', null, slip) : null, slip ? ' ' : null, st.answer), ' ');
        });
        if (!done) line.append(h('span', { class: 'blank' }));
        body.append(line);
        if (!done) {
          controls.append(h('div', { class: 'choices' }, run.ui.options[k].map((opt) =>
            h('button', { type: 'button', class: 'btn', onclick: () => {
              if (opt !== steps[k].answer) run.ui.slips.set(k, opt);
              run.ui.k = k + 1;
              if (run.ui.k >= steps.length) {
                answer(run.ui.slips.size ? 'wrong' : 'correct');
                run.step = 'feedback';
              }
              render();
            } }, opt))));
        } else {
          feedback(run.lastCorrect, p.en, p.note);
        }
      }
    } else if (card.type === 'cloze_choice') {
      if (p.ko) body.append(h('p', { class: 'prompt-ko' }, p.ko));
      const [before, after] = p.text.split('___');
      const done = run.step === 'feedback';
      body.append(h('p', { class: 'prompt-en' }, before, h('span', { class: `blank${done ? ' is-filled' : ''}` }, done ? p.answer : ''), after));
      if (!done) {
        controls.append(h('div', { class: 'choices' }, run.ui.options.map((opt) =>
          h('button', { type: 'button', class: 'btn', onclick: () => {
            const ok = opt.toLowerCase() === p.answer.toLowerCase();
            run.ui.chosen = opt;
            answer(ok ? 'correct' : 'wrong');
            run.step = 'feedback';
            render();
          } }, opt))));
      } else {
        if (run.lastCorrect === false) body.append(h('p', { class: 'muted small' }, `고른 답: ${run.ui.chosen}`));
        feedback(run.lastCorrect, p.en || p.text.replace('___', p.answer), p.note);
      }
    } else if (card.type === 'pick_correct') {
      const done = run.step === 'feedback';
      body.append(h('p', { class: 'prompt-ko' }, '맞는 문장을 고르세요.'));
      if (!done) {
        controls.append(h('div', { class: 'choices' }, run.ui.sides.map((side) =>
          h('button', { type: 'button', class: 'btn btn-sentence', onclick: () => {
            answer(side === 'right' ? 'correct' : 'wrong');
            run.step = 'feedback';
            render();
          } }, p[side]))));
      } else {
        body.append(h('p', { class: 'struck' }, p.wrong));
        feedback(run.lastCorrect, p.right, p.note);
      }
    } else if (card.type === 'find_error') {
      const done = run.step === 'feedback';
      body.append(h('p', { class: 'prompt-ko' }, '틀린 단어를 탭하세요.'));
      body.append(h('div', { class: 'tokens' }, p.tokens.map((tok, i) => {
        const cls = done ? (p.errorIdx.includes(i) ? ' is-error' : run.ui.tapped === i ? ' is-miss' : '') : '';
        return h('button', { type: 'button', class: `token${cls}`, disabled: done, onclick: () => {
          run.ui.tapped = i;
          answer(p.errorIdx.includes(i) ? 'correct' : 'wrong');
          run.step = 'feedback';
          render();
        } }, tok);
      })));
      if (done) feedback(run.lastCorrect, p.right, p.note);
    }
    return wrap;
  }

  // ---------- 화면: 결과 ----------
  function renderResult() {
    const r = S.result;
    const page = h('main', { class: 'study' });
    const body = h('section', { class: 'card' },
      h('p', { class: 'eyebrow' }, r.title),
      h('p', { class: 'hero-count' }, `${r.answered}장`, h('span', { class: 'hero-sub' }, ` 풀었습니다 · 정답 ${r.right}`)));
    if (r.wrong.length) {
      body.append(h('h2', null, r.wrongTotal > r.wrong.length ? `틀린 것 ${r.wrongTotal}개 중 3개` : '틀린 것'));
      body.append(h('ul', { class: 'plain wrong-list' }, r.wrong.map((card) => {
        const sentence = card.payload.en || card.payload.right;
        return h('li', null, h('div', { class: 'answer-line' }, h('p', { class: 'en' }, sentence), speakButton(sentence)),
          card.payload.note ? h('p', { class: 'note' }, card.payload.note) : null);
      })));
      body.append(h('p', { class: 'muted small' }, '틀린 카드는 학습 탭에서 다시 나옵니다.'));
    } else {
      body.append(h('p', { class: 'muted' }, '틀린 카드가 없습니다.'));
    }
    page.append(body, h('footer', { class: 'controls' },
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { S.view = 'study'; S.result = null; ensureStream(); render(); } }, '학습으로')));
    return page;
  }

  // ---------- 화면: 문장 모음 ----------
  function renderSentences() {
    const page = h('main', { class: 'page' });
    const groups = new Map();
    for (const s of S.lib.sentences.values()) {
      if (s.archived) continue;
      if (!groups.has(s.topic)) groups.set(s.topic, []);
      groups.get(s.topic).push(s);
    }
    if (!groups.size) {
      page.append(h('p', { class: 'muted' }, '아직 문장이 없습니다.'));
      return page;
    }
    const topics = [...groups.keys()];
    const chip = (topic, label) => h('button', { type: 'button', class: `chip${S.filterTopic === topic ? ' is-on' : ''}`, onclick: () => { S.filterTopic = topic; render(); } }, label);
    page.append(h('div', { class: 'chips' }, chip(null, `전체 ${topics.reduce((n, t) => n + groups.get(t).length, 0)}`), topics.map((t) => chip(t, `${t} ${groups.get(t).length}`))));
    for (const topic of topics) {
      if (S.filterTopic && S.filterTopic !== topic) continue;
      const list = groups.get(topic).slice().sort((a, b) => a.order - b.order);
      page.append(h('section', { class: 'block' }, h('h2', null, topicLabel(topic)),
        h('ul', { class: 'plain sentence-list' }, list.map((s) =>
          h('li', null, h('div', { class: 'answer-line' }, h('p', { class: 'en' }, s.en), speakButton(s.en)),
            h('p', { class: 'muted' }, s.ko), s.deck === 'new' ? h('span', { class: 'tag' }, '새 테마') : null)))));
    }
    return page;
  }

  // ---------- 화면: 실수 장부 ----------
  function renderMistakes() {
    const page = h('main', { class: 'page' });
    const all = [...S.lib.mistakes.values()];
    if (!all.length) {
      page.append(h('p', { class: 'muted' }, '아직 실수 기록이 없습니다.'));
      return page;
    }
    const item = (m) => h('li', null,
      h('p', { class: 'struck' }, m.wrong),
      h('div', { class: 'answer-line' }, h('p', { class: 'en' }, m.right), speakButton(m.right)),
      m.note ? h('p', { class: 'note' }, m.note) : null,
      h('p', { class: 'muted small' }, [CATEGORY_KO[m.category] || m.category, m.seenSessions.length ? `나온 회차 ${m.seenSessions.join(', ')}` : null].filter(Boolean).join(' · ')));
    for (const rank of C.RANKS) {
      const list = all.filter((m) => m.category !== 'pronunciation' && rankOf(m.id) === rank);
      if (!list.length) continue;
      page.append(h('section', { class: 'block' }, h('h2', null, `${RANK_KO[rank]} · ${list.length}`), h('ul', { class: 'plain mistake-list' }, list.map(item))));
    }
    const pron = all.filter((m) => m.category === 'pronunciation');
    if (pron.length) page.append(h('section', { class: 'block' }, h('h2', null, `발음 메모 · ${pron.length}`), h('ul', { class: 'plain mistake-list' }, pron.map(item))));
    return page;
  }

  if (window.claude && typeof window.claude.use === 'function') boot();
  else {
    S.phase = 'nodb';
    render();
  }
})();
