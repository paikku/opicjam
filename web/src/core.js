// opicjam 핵심 로직. 화면·저장소와 무관한 순수 함수만 둔다 (docs/requirements.md 3~6장).
// 브라우저에서는 전역 OpicCore, Node 테스트에서는 module.exports 로 쓴다.
const OpicCore = (() => {
  const INTERVALS = [0, 1, 3, 7, 14, 30];
  const MAX_STAGE = 5;
  const RANKS = ['1', '2', '3', 'watch', 'graduated'];
  const COMBO_ORDER = ['self_intro', 'description', 'routine', 'experience', 'comparison', 'reason', 'roleplay', 'advanced'];
  const DEFAULTS = { total: 12, mistake: 3, mine: 5, fresh: 4, mistakeMax: 5, newCap: 8 };
  const ARTICLE_OPTIONS = ['a', 'an', 'the', '(없음)'];
  const TYPE_ORDER = { intro: 0, recall: 1, cloze_choice: 2, order_chunks: 3, pick_correct: 1, find_error: 2 };

  // ---------- 작은 도구 ----------
  const arr = (v) => (Array.isArray(v) ? v : []);
  const isStr = (v) => typeof v === 'string' && v.trim() !== '';
  const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
  const keyOf = (id) => String(id).replace(/[^A-Za-z0-9_-]/g, '_');
  const stripTok = (t) => String(t).toLowerCase().replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, '');

  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function addDays(dateStr, n) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
  }

  function localDate(now) {
    const t = now || new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
  }

  // ---------- 세션 JSON → 라이브러리 ----------
  function validateFile(f) {
    if (!f || typeof f !== 'object') return 'JSON 객체가 아닙니다.';
    if (typeof f.schema_version !== 'number') return 'schema_version이 없습니다.';
    if (f.schema_version !== 1) return `schema_version ${f.schema_version} 은(는) 이 앱이 모르는 형식입니다.`;
    const s = f.session;
    if (!s || typeof s !== 'object') return 'session이 없습니다.';
    if (!Number.isInteger(s.no)) return 'session.no가 없습니다.';
    if (typeof s.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s.date)) return 'session.date가 YYYY-MM-DD 형식이 아닙니다.';
    return null;
  }

  // docs: [{ id, data }] — 저장소 sessions 컬렉션의 문서들.
  // 같은 id는 회차가 뒤인 쪽이 이긴다. 몇 번을 다시 읽어도 결과가 같다(멱등).
  function buildLibrary(docs) {
    const lib = {
      sentences: new Map(), mistakes: new Map(), expressions: new Map(),
      themes: new Map(), coverage: new Map(), sessionDates: new Set(),
      rejected: [], latest: null,
    };
    const files = [];
    for (const doc of arr(docs)) {
      const why = validateFile(doc && doc.data);
      if (why) lib.rejected.push({ id: doc && doc.id, reason: why });
      else files.push({ id: String(doc.id), f: doc.data });
    }
    files.sort((a, b) => a.f.session.no - b.f.session.no || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

    let seq = 0;
    const archived = new Set();

    function addSentence(s, deck, no) {
      if (!s || !isStr(s.id) || !isStr(s.ko) || !isStr(s.en) || !isStr(s.topic)) return;
      const prev = lib.sentences.get(s.id);
      const en = norm(s.en);
      const split = arr(s.order_split).filter(isStr).map(norm);
      const splitOk = split.length >= 2 && split.length <= 7 && norm(split.join(' ')) === en;
      lib.sentences.set(s.id, {
        id: s.id, ko: norm(s.ko), en, topic: s.topic,
        comboType: isStr(s.combo_type) ? s.combo_type : 'description',
        chunks: arr(s.chunks).filter((c) => c && isStr(c.text)).map((c) => ({ text: norm(c.text), reusable: c.reusable === true })),
        orderSplit: splitOk ? split : null,
        note: isStr(s.note) ? norm(s.note) : null,
        mistakeIds: arr(s.mistake_ids).filter(isStr),
        // 한 번 내 문장이 된 것은 새 테마 묶음에 다시 실려 와도 내 구문 덱에 남는다.
        deck: prev && prev.deck === 'mine' ? 'mine' : deck,
        sourceSession: no,
        order: prev ? prev.order : seq++,
        archived: false,
      });
      if (isStr(s.replaces) && s.replaces !== s.id) archived.add(s.replaces);
    }

    for (const { f } of files) {
      const no = f.session.no;
      const date = f.session.date;
      lib.sessionDates.add(date);
      if (!lib.latest || no >= lib.latest.no) {
        lib.latest = { no, date, nextStart: isStr(f.session.next_start) ? f.session.next_start : null };
      }

      const themes = arr(f.new_themes).concat(f.new_theme && typeof f.new_theme === 'object' ? [f.new_theme] : []);
      for (const th of themes) {
        if (!th || !isStr(th.topic)) continue;
        const combo = isStr(th.combo_type) ? th.combo_type : 'description';
        lib.themes.set(th.topic, {
          topic: th.topic, titleKo: isStr(th.title_ko) ? th.title_ko : th.topic, comboType: combo,
          newWordCount: Number.isInteger(th.new_word_count) ? th.new_word_count : null,
        });
        for (const e of arr(th.expressions)) {
          if (!e || !isStr(e.id) || !isStr(e.chunk) || !isStr(e.ko)) continue;
          const prev = lib.expressions.get(e.id);
          lib.expressions.set(e.id, {
            id: e.id, chunk: norm(e.chunk), ko: norm(e.ko), topic: th.topic,
            exampleEn: isStr(e.example_en) ? norm(e.example_en) : null,
            exampleKo: isStr(e.example_ko) ? norm(e.example_ko) : null,
            order: prev ? prev.order : seq++,
          });
        }
        for (const s of arr(th.sentences)) addSentence(s, 'new', no);
      }

      for (const s of arr(f.sentences)) addSentence(s, 'mine', no);

      for (const m of arr(f.mistakes)) {
        if (!m || !isStr(m.id) || !isStr(m.wrong) || !isStr(m.right)) continue;
        const rank = String(m.rank);
        const cz = m.cloze;
        const clozeOk = cz && isStr(cz.text) && cz.text.includes('___') && isStr(cz.answer) &&
          arr(cz.options).filter(isStr).length >= 2 && arr(cz.options).includes(cz.answer);
        lib.mistakes.set(m.id, {
          id: m.id, category: isStr(m.category) ? m.category : 'other',
          rank: RANKS.includes(rank) ? rank : 'watch',
          wrong: norm(m.wrong), right: norm(m.right),
          errorToken: isStr(m.error_token) ? norm(m.error_token) : null,
          cloze: clozeOk ? { text: norm(cz.text), answer: cz.answer, options: arr(cz.options).filter(isStr) } : null,
          note: isStr(m.note) ? norm(m.note) : null,
          seenSessions: arr(m.seen_sessions).filter(Number.isInteger),
          sourceSession: no, date,
        });
      }

      for (const c of arr(f.coverage)) {
        if (c && isStr(c.topic) && isStr(c.combo_type) && ['none', 'learning', 'done'].includes(c.status)) {
          lib.coverage.set(`${c.topic}:${c.combo_type}`, { topic: c.topic, comboType: c.combo_type, status: c.status });
        }
      }
    }

    for (const id of archived) {
      const s = lib.sentences.get(id);
      if (s) s.archived = true;
    }
    return lib;
  }

  // ---------- 라이브러리 → 카드 ----------
  function clozeFromChunk(en, chunk) {
    const i = en.toLowerCase().indexOf(chunk.toLowerCase());
    if (i < 0) return null;
    return { text: `${en.slice(0, i)}___${en.slice(i + chunk.length)}`, answer: en.slice(i, i + chunk.length) };
  }

  function articleCloze(en, preferredBigrams) {
    const re = /\b(a|an|the)\b(?=\s+([A-Za-z']+))/gi;
    const hits = [];
    let m;
    while ((m = re.exec(en))) hits.push({ index: m.index, word: m[1], bigram: `${m[1]} ${m[2]}`.toLowerCase() });
    if (!hits.length) return null;
    const hit = hits.find((h) => preferredBigrams.has(h.bigram)) || hits[0];
    return {
      text: `${en.slice(0, hit.index)}___${en.slice(hit.index + hit.word.length)}`,
      answer: hit.word.toLowerCase(),
    };
  }

  // opts.articleActive: 관사 실수가 1~2순위일 때만 문장마다 관사 빈칸 카드를 만든다 (4.2).
  function buildCards(lib, opts) {
    const articleActive = !!(opts && opts.articleActive);
    const cards = [];
    const live = [...lib.sentences.values()].filter((s) => !s.archived);

    const pool = new Map();
    for (const s of live) {
      for (const c of s.chunks) {
        const lc = c.text.toLowerCase();
        if (!pool.has(lc)) pool.set(lc, { text: c.text, lc, topic: s.topic, words: c.text.split(' ').length });
      }
    }
    const chunkPool = [...pool.values()];

    const articleBigrams = new Set();
    for (const m of lib.mistakes.values()) {
      if (m.category !== 'article') continue;
      const re = /\b(a|an|the)\s+([A-Za-z']+)/gi;
      let hit;
      while ((hit = re.exec(m.right))) articleBigrams.add(`${hit[1]} ${hit[2]}`.toLowerCase());
    }

    function push(source, suffix, type, deck, topic, bucket, payload, extra) {
      const id = `${source.id}#${suffix}`;
      cards.push(Object.assign({
        id, key: keyOf(id), type, deck, topic, bucket, payload,
        sentenceId: null, mistakeId: null, reusable: false, order: source.order || 0,
      }, extra));
    }

    for (const e of lib.expressions.values()) {
      push(e, 'intro', 'intro', 'new', e.topic, `t_${keyOf(e.topic)}`,
        { chunk: e.chunk, ko: e.ko, exampleEn: e.exampleEn, exampleKo: e.exampleKo, speak: e.exampleEn || e.chunk },
        { sourceId: e.id });
    }

    for (const s of live) {
      const bucket = `t_${keyOf(s.topic)}`;
      const base = { sentenceId: s.id, sourceId: s.id, comboType: s.comboType };
      push(s, 'recall', 'recall', s.deck, s.topic, bucket, { ko: s.ko, en: s.en, note: s.note }, base);

      s.chunks.forEach((c, i) => {
        const cz = clozeFromChunk(s.en, c.text);
        if (!cz) return;
        const id = `${s.id}#cloze${i}`;
        const enLc = s.en.toLowerCase();
        const answerWords = c.text.split(' ').length;
        const distractors = chunkPool
          .filter((p) => p.lc !== c.text.toLowerCase() && !enLc.includes(p.lc))
          .map((p) => ({ p, score: (p.topic === s.topic ? 0 : 10) + Math.min(Math.abs(p.words - answerWords), 5), tie: hash(id + p.lc) }))
          .sort((a, b) => a.score - b.score || a.tie - b.tie)
          .slice(0, 3)
          .map((x) => x.p.text);
        if (!distractors.length) return;
        push(s, `cloze${i}`, 'cloze_choice', s.deck, s.topic, bucket,
          { text: cz.text, answer: cz.answer, options: [cz.answer, ...distractors], ko: s.ko, en: s.en, note: s.note },
          Object.assign({ reusable: c.reusable }, base));
      });

      if (articleActive) {
        const ac = articleCloze(s.en, articleBigrams);
        if (ac) {
          push(s, 'article', 'cloze_choice', s.deck, s.topic, bucket,
            { text: ac.text, answer: ac.answer, options: ARTICLE_OPTIONS.slice(), ko: s.ko, en: s.en, note: s.note, article: true },
            base);
        }
      }

      if (s.orderSplit) {
        push(s, 'order', 'order_chunks', s.deck, s.topic, bucket, { parts: s.orderSplit.slice(), ko: s.ko, en: s.en, note: s.note }, base);
      }
    }

    for (const m of lib.mistakes.values()) {
      if (m.category === 'pronunciation') continue; // 발음은 카드로 만들지 않고 목록에만 보인다.
      const bucket = `m_${keyOf(m.category)}`;
      const base = { mistakeId: m.id, sourceId: m.id, category: m.category };
      if (m.wrong !== m.right) {
        push(m, 'pick', 'pick_correct', 'mistake', m.category, bucket, { wrong: m.wrong, right: m.right, note: m.note }, base);
      }
      if (m.errorToken) {
        const tokens = m.wrong.split(' ');
        const want = m.errorToken.split(' ').map(stripTok);
        let at = -1;
        for (let i = 0; i + want.length <= tokens.length && at < 0; i++) {
          if (want.every((w, j) => stripTok(tokens[i + j]) === w)) at = i;
        }
        if (at >= 0) {
          push(m, 'find', 'find_error', 'mistake', m.category, bucket,
            { tokens, errorIdx: want.map((_, j) => at + j), right: m.right, note: m.note }, base);
        }
      }
      if (m.cloze) {
        push(m, 'cloze', 'cloze_choice', 'mistake', m.category, bucket,
          { text: m.cloze.text, answer: m.cloze.answer, options: m.cloze.options.slice(), en: m.right, note: m.note }, base);
      }
    }
    return cards;
  }

  // ---------- 간격 복습 (5.2) ----------
  // 카드 상태: { s: 단계 0~5, d: 다음 복습일|null, c: 연속 정답(서로 다른 날), t: 누적 정답,
  //             l: 마지막으로 푼 날, g: 졸업(실수 덱), m: 내 구문으로 이동(새 테마 덱), x: 표현 익히기 봄 }
  const isSeen = (st) => !!st && (st.d != null || st.x === 1);
  const isDue = (st, today) => !!st && st.d != null && st.d <= today && st.g !== 1;
  const deckOf = (card, st) => (card.deck === 'new' && st && st.m === 1 ? 'mine' : card.deck);

  function intervalFor(stage, reusable) {
    const idx = reusable ? Math.max(1, stage - 1) : stage; // 돌려 쓰는 덩어리는 한 단계 짧게
    return INTERVALS[Math.min(Math.max(idx, 0), MAX_STAGE)];
  }

  // result: known | correct | unsure | unknown | wrong | seen
  // mode 'free'(자유 연습): 아직 복습일이 안 된 카드는 맞혀도 단계가 안 오른다. 틀리면 언제나 반영된다.
  function applyAnswer(card, st, result, today, mode) {
    const prev = st || { s: 0, d: null, c: 0, t: 0, l: null };
    if (card.type === 'intro') {
      return { state: Object.assign({}, prev, { x: 1, l: today }), correct: null, changed: true };
    }
    if (result === 'seen') { // 새 테마 문장의 첫 만남: 채점 없이 내일 다시
      return { state: Object.assign({}, prev, { d: addDays(today, 1), l: today }), correct: null, changed: true };
    }
    const good = result === 'known' || result === 'correct';
    const bad = result === 'unknown' || result === 'wrong';
    const next = Object.assign({}, prev, { l: today });

    if (good) {
      const early = mode === 'free' && prev.d != null && prev.d > today;
      if (early || prev.g === 1) return { state: prev, correct: true, changed: false };
      next.s = Math.min(MAX_STAGE, prev.s + 1);
      next.d = addDays(today, intervalFor(next.s, card.reusable));
      next.c = prev.l === today ? Math.max(prev.c, 1) : prev.c + 1;
      next.t = prev.t + 1;
      if (card.deck === 'mistake' && next.c >= 3) next.g = 1; // 서로 다른 날 세 번 연속 → 졸업
      if (card.deck === 'new' && next.t >= 4) next.m = 1; // 네 번 맞히면 내 구문으로
      return { state: next, correct: true, changed: true };
    }
    if (bad) {
      next.s = 1;
      next.d = addDays(today, 1);
      next.c = 0;
      next.g = 0;
      return { state: next, correct: false, changed: true };
    }
    next.d = addDays(today, 1); // 헷갈림: 단계 유지, 내일 다시
    return { state: next, correct: null, changed: true };
  }

  // ---------- 실수 순위 (5.3) ----------
  // 순위 상태: { r: 순위, since: 그 순위가 된 날, w: 최근 틀린 날들 }
  function demote(rank, n) {
    const order = ['1', '2', '3', 'watch'];
    const i = order.indexOf(rank);
    return i < 0 ? rank : order[Math.min(order.length - 1, i + n)];
  }

  function effectiveRank(mistake, rs, studyDays, today) {
    // 세션 JSON이 앱 기록보다 나중이면 JSON의 순위가 기준이다.
    const useApp = rs && isStr(rs.since) && rs.since >= mistake.date && RANKS.includes(rs.r);
    const base = useApp ? rs.r : mistake.rank;
    const since = useApp ? rs.since : mistake.date;
    if (base === 'graduated') return 'graduated';
    const quiet = studyDays.filter((d) => d > since && d <= today).length;
    return demote(base, Math.floor(quiet / 3)); // 세 학습일 연속 안 틀리면 한 단계 내림
  }

  function rankAfterWrong(mistake, rs, studyDays, today) {
    const cur = effectiveRank(mistake, rs, studyDays, today);
    const w = arr(rs && rs.w).concat(today).slice(-6);
    const days = [...new Set(studyDays.concat(today))].sort();
    const windowStart = days[Math.max(0, days.length - 3)];
    const recent = w.filter((d) => d >= windowStart).length;
    let r = cur;
    if (cur === 'graduated') r = '2'; // 졸업 후 다시 틀리면 2순위
    else if (recent >= 2) r = '1'; // 최근 세 학습일 안에 두 번 → 1순위
    return { r, since: today, w };
  }

  // ---------- 세션 구성 (5.1) ----------
  // ctx: { today, states: Map(key→상태), rankOf: (mistakeId)→순위, newToday: 오늘 이미 연 새 카드 수, settings }
  function composeSession(cards, ctx) {
    const cfg = Object.assign({}, DEFAULTS, ctx.settings);
    const today = ctx.today;
    const st = (c) => ctx.states.get(c.key);
    const rankIdx = (c) => Math.max(0, RANKS.indexOf(ctx.rankOf(c.mistakeId)));

    const pools = { mistake: [], mine: [], new: [] };
    for (const c of cards) {
      const s = st(c);
      if (s && s.g === 1) continue;
      if (c.type === 'intro' && s && s.x === 1) continue;
      if (c.deck === 'mistake' && ctx.rankOf(c.mistakeId) === 'graduated') continue;
      const due = isDue(s, today);
      if (!due && isSeen(s)) continue;
      pools[deckOf(c, s)].push({ c, due, dueDate: due ? s.d : '9999' });
    }
    const typeOrd = (c) => TYPE_ORDER[c.type] || 0;
    const byDueThenOrder = (a, b) =>
      (a.due === b.due ? 0 : a.due ? -1 : 1) || (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0) ||
      typeOrd(a.c) - typeOrd(b.c) || a.c.order - b.c.order;
    pools.mistake.sort((a, b) => rankIdx(a.c) - rankIdx(b.c) || byDueThenOrder(a, b));
    pools.mine.sort(byDueThenOrder);
    // 새 테마는 들어온 순서(표현 → 그 표현이 든 문장)를 지킨다.
    pools.new.sort((a, b) => (a.due === b.due ? 0 : a.due ? -1 : 1) || a.c.order - b.c.order || typeOrd(a.c) - typeOrd(b.c));

    const quota = { mistake: cfg.mistake, mine: cfg.mine, new: cfg.fresh };
    const rank1Backlog = pools.mistake.filter((x) => ctx.rankOf(x.c.mistakeId) === '1').length;
    if (rank1Backlog >= 5) {
      const extra = Math.min(cfg.mistakeMax, rank1Backlog) - quota.mistake;
      if (extra > 0) {
        quota.mistake += extra;
        quota.mine = Math.max(0, quota.mine - extra);
      }
    }

    let freshLeft = Math.max(0, cfg.newCap - (ctx.newToday || 0));
    const usedSource = new Set();
    const picked = { mistake: [], mine: [], new: [] };
    const cursor = { mistake: 0, mine: 0, new: 0 };

    function take(deck, n) {
      const pool = pools[deck];
      while (n > 0 && cursor[deck] < pool.length) {
        const { c, due } = pool[cursor[deck]++];
        if (usedSource.has(c.sourceId)) continue; // 한 세션에 같은 문장·실수의 카드는 한 장만
        const fresh = !due && c.type !== 'intro';
        if (fresh) {
          if (freshLeft <= 0) continue;
          freshLeft--;
        }
        usedSource.add(c.sourceId);
        picked[deck].push(c);
        n--;
      }
    }

    for (const deck of ['mistake', 'new', 'mine']) take(deck, quota[deck]);
    for (const deck of ['mine', 'mistake', 'new']) {
      const short = cfg.total - (picked.mistake.length + picked.mine.length + picked.new.length);
      if (short > 0) take(deck, short);
    }
    return interleave([picked.new, picked.mine, picked.mistake], [true, false, false]);
  }

  // 같은 주제가 연달아 나오지 않게 섞는다. keepOrder[i]가 참인 덱(새 테마)은 안의 순서를 지킨다.
  function interleave(lists, keepOrder) {
    const queues = lists.map((l, i) => ({ items: l.slice(), ordered: !keepOrder || !!keepOrder[i] }));
    const out = [];
    let last = null;
    for (;;) {
      const live = queues.filter((q) => q.items.length).sort((a, b) => b.items.length - a.items.length);
      if (!live.length) break;
      let choice = null;
      for (const q of live) {
        const at = q.ordered ? (q.items[0].topic !== last ? 0 : -1) : q.items.findIndex((c) => c.topic !== last);
        if (at >= 0) {
          choice = { q, at };
          break;
        }
      }
      if (!choice) choice = { q: live[0], at: 0 };
      const c = choice.q.items.splice(choice.at, 1)[0];
      out.push(c);
      last = c.topic;
    }
    return out;
  }

  // ---------- 자유 연습 ----------
  function topicRun(cards, topic) {
    const ord = (c) => {
      const i = COMBO_ORDER.indexOf(c.comboType);
      return i < 0 ? COMBO_ORDER.length : i;
    };
    return cards.filter((c) => c.type === 'recall' && c.topic === topic).sort((a, b) => ord(a) - ord(b) || a.order - b.order);
  }

  function huntCards(cards, category) {
    const articleFamily = category === 'article' || category === 'article_extra';
    return cards.filter((c) =>
      (c.deck === 'mistake' && c.category === category) || (articleFamily && c.payload && c.payload.article === true));
  }

  function shuffle(list, rand) {
    const a = list.slice();
    const r = rand || Math.random;
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // ---------- 통계 ----------
  function streak(activeDays, today) {
    const set = new Set(activeDays);
    let day = set.has(today) ? today : addDays(today, -1);
    let n = 0;
    while (set.has(day)) {
      n++;
      day = addDays(day, -1);
    }
    return n;
  }

  function dueCount(cards, states, today) {
    let n = 0;
    for (const c of cards) if (isDue(states.get(c.key), today)) n++;
    return n;
  }

  return {
    INTERVALS, MAX_STAGE, RANKS, COMBO_ORDER, DEFAULTS,
    keyOf, addDays, localDate, norm, stripTok,
    validateFile, buildLibrary, buildCards,
    isSeen, isDue, deckOf, intervalFor, applyAnswer,
    effectiveRank, rankAfterWrong, demote,
    composeSession, interleave, topicRun, huntCards, shuffle,
    streak, dueCount,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OpicCore;
