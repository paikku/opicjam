// opicjam 핵심 로직. 화면·저장소와 무관한 순수 함수만 둔다 (docs/requirements.md 3~6장).
// 브라우저에서는 전역 OpicCore, Node 테스트에서는 module.exports 로 쓴다.
const OpicCore = (() => {
  const INTERVALS = [0, 1, 3, 7, 14, 30];
  const MAX_STAGE = 5;
  const RANKS = ['1', '2', '3', 'watch', 'graduated'];
  const COMBO_ORDER = ['self_intro', 'description', 'routine', 'experience', 'comparison', 'reason', 'roleplay', 'advanced'];
  const DAILY_GOAL = 12;
  const ARTICLE_OPTIONS = ['a', 'an', 'the', '(없음)'];
  const TYPE_ORDER = { intro: 0, build: 1, cloze_choice: 2, pick_correct: 1, find_error: 2 };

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

  const PREP_TARGETS = ['in', 'on', 'at', 'for', 'with', 'from', 'by', 'about'];
  const PREP_ALL = PREP_TARGETS.concat(['to', 'of', 'into', 'during']);

  // 내 문장에서 관사·전치사 자리 하나를 빈칸으로 만든다. 실수 장부에 같은 표현이 있으면 그 자리를 먼저 쓴다.
  const DETERMINERS = ['a', 'an', 'the', 'my', 'your', 'his', 'her', 'our', 'their', 'this', 'that', 'these', 'those', 'some'];

  function grammarCloze(en, words, preferredBigrams, needDeterminer) {
    const re = new RegExp(`\\b(${words.join('|')})\\b(?=\\s+([A-Za-z']+))`, 'gi');
    const hits = [];
    let m;
    while ((m = re.exec(en))) {
      const bigram = `${m[1]} ${m[2]}`.toLowerCase();
      if (needDeterminer && !preferredBigrams.has(bigram) && !DETERMINERS.includes(m[2].toLowerCase())) continue;
      hits.push({ index: m.index, word: m[1], bigram });
    }
    if (!hits.length) return null;
    const hit = hits.find((x) => preferredBigrams.has(x.bigram)) || hits[0];
    return {
      text: `${en.slice(0, hit.index)}___${en.slice(hit.index + hit.word.length)}`,
      answer: hit.word.toLowerCase(),
    };
  }

  function bigramsOf(mistakes, categories, words) {
    const out = new Set();
    for (const m of mistakes) {
      if (!categories.includes(m.category)) continue;
      const re = new RegExp(`\\b(${words.join('|')})\\s+([A-Za-z']+)`, 'gi');
      let hit;
      while ((hit = re.exec(m.right))) out.add(`${hit[1]} ${hit[2]}`.toLowerCase());
    }
    return out;
  }

  // ---------- 문장 조립 카드 ----------
  // 문장을 앞에서부터 덩어리로 자른다. order_split이 있으면 그대로, 없으면 chunks를 기준으로 나눈다.
  function segmentSentence(s) {
    if (s.orderSplit) return s.orderSplit.slice();
    const words = s.en.split(' ');
    const lower = words.map(stripTok);
    const owner = new Array(words.length).fill(-1);
    s.chunks
      .map((c, i) => ({ i, w: c.text.split(' ').map(stripTok) }))
      .sort((a, b) => b.w.length - a.w.length)
      .forEach(({ i, w }) => {
        for (let at = 0; at + w.length <= words.length; at++) {
          if (w.every((x, j) => lower[at + j] === x && owner[at + j] < 0)) {
            for (let j = 0; j < w.length; j++) owner[at + j] = i;
            break;
          }
        }
      });

    let segs = [];
    for (let i = 0; i < words.length;) {
      let j = i;
      while (j < words.length && owner[j] === owner[i]) j++;
      const run = words.slice(i, j);
      if (owner[i] >= 0 || run.length <= 3) segs.push({ w: run, chunk: owner[i] >= 0 });
      else {
        const parts = Math.ceil(run.length / 3);
        const size = Math.ceil(run.length / parts);
        for (let k = 0; k < run.length; k += size) segs.push({ w: run.slice(k, k + size), chunk: false });
      }
      i = j;
    }
    // 한 단어짜리 조각은 옆 덩어리에 붙인다.
    for (let i = 0; i < segs.length && segs.length > 1; i++) {
      if (segs[i].w.length > 1 || segs[i].chunk) continue;
      if (i + 1 < segs.length) segs[i + 1].w = segs[i].w.concat(segs[i + 1].w);
      else segs[i - 1].w = segs[i - 1].w.concat(segs[i].w);
      segs.splice(i, 1);
      i--;
    }
    while (segs.length > 6) {
      let at = 0;
      for (let i = 1; i < segs.length - 1; i++) {
        if (segs[i].w.length + segs[i + 1].w.length < segs[at].w.length + segs[at + 1].w.length) at = i;
      }
      segs[at].w = segs[at].w.concat(segs[at + 1].w);
      segs.splice(at + 1, 1);
    }
    if (segs.length === 1 && words.length > 1) {
      const half = Math.ceil(words.length / 2);
      segs = [{ w: words.slice(0, half) }, { w: words.slice(half) }];
    }
    return segs.map((x) => x.w.join(' '));
  }

  const capFirst = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const lowFirst = (t) => (/^I\b/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));

  // 덩어리 하나를 '내가 자주 틀리는 모양'으로 바꾼 오답들. 뜻이 모호해지지 않는 변형만 쓴다.
  function trapVariants(seg, nextWord, prepTraps) {
    const w = seg.split(' ');
    const out = [];
    const rebuilt = (i, replacement) => {
      const copy = w.slice();
      const wasCap = /^[A-Z]/.test(copy[i]);
      if (replacement == null) copy.splice(i, 1);
      else copy[i] = wasCap ? capFirst(replacement) : replacement;
      if (replacement == null && wasCap && copy[i]) copy[i] = capFirst(copy[i]);
      return copy.join(' ');
    };
    for (let i = 0; i < w.length; i++) {
      const t = stripTok(w[i]);
      if (t !== w[i].toLowerCase()) continue; // 문장부호가 붙은 단어는 건드리지 않는다
      const nxt = stripTok(i + 1 < w.length ? w[i + 1] : nextWord || '');
      if (!nxt) continue;
      if (t === 'a' || t === 'an') {
        out.push({ text: rebuilt(i, null), tag: 'article' });
        out.push({ text: rebuilt(i, t === 'a' ? 'an' : 'a'), tag: 'article' });
      } else if (t === 'the' && !/s$/.test(nxt)) {
        out.push({ text: rebuilt(i, null), tag: 'article' });
      } else if (prepTraps.has(`${t} ${nxt}`)) {
        out.push({ text: rebuilt(i, prepTraps.get(`${t} ${nxt}`)), tag: 'preposition' });
      }
    }
    return out.filter((v) => v.text && v.text.toLowerCase() !== seg.toLowerCase());
  }

  // 전치사 실수 장부에서 "맞는 전치사 + 다음 단어" → "틀리게 썼던 전치사"를 뽑는다.
  function prepTrapsOf(mistakes) {
    const traps = new Map();
    for (const m of mistakes) {
      if (m.category !== 'preposition') continue;
      const wrong = m.wrong.split(' ').map(stripTok);
      const right = m.right.split(' ').map(stripTok);
      if (wrong.length !== right.length) continue;
      for (let i = 0; i + 1 < right.length; i++) {
        if (wrong[i] !== right[i] && PREP_ALL.includes(wrong[i]) && PREP_ALL.includes(right[i])) traps.set(`${right[i]} ${right[i + 1]}`, wrong[i]);
      }
    }
    return traps;
  }

  // opts.grammar: { article, preposition } — 그 실수가 1~2순위일 때만 내 문장마다 문법 빈칸 카드를 만든다 (4.2).
  function buildCards(lib, opts) {
    const grammar = (opts && opts.grammar) || {};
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

    const mistakes = [...lib.mistakes.values()];
    const articleBigrams = bigramsOf(mistakes, ['article'], ['a', 'an', 'the']);
    const prepBigrams = bigramsOf(mistakes, ['preposition'], PREP_TARGETS);
    const prepTraps = prepTrapsOf(mistakes);
    const segsOf = new Map(live.map((x) => [x.id, segmentSentence(x)]));
    const segPool = [];
    for (const x of live) {
      segsOf.get(x.id).forEach((text, at) => segPool.push({ text, lc: text.toLowerCase(), topic: x.topic, sentenceId: x.id, first: stripTok(text.split(' ')[0]), words: text.split(' ').length, at }));
    }

    // 조립 카드의 한 단계: 맞는 덩어리 + 오답 둘 (함정 변형 하나, 다른 덩어리 하나)
    function buildSteps(x) {
      const segs = segsOf.get(x.id);
      return segs.map((answer, k) => {
        const isLast = k === segs.length - 1;
        const tail = (answer.match(/[.?!,]+$/) || [''])[0];
        const shape = (t) => {
          let v = t.replace(/[.?!,]+$/, '');
          v = k === 0 ? capFirst(v) : lowFirst(v);
          return v + tail;
        };
        const taken = new Set([answer.toLowerCase()]);
        const picked = [];
        const add = (text, tag) => {
          const v = shape(text);
          if (!v || taken.has(v.toLowerCase()) || picked.length >= 2) return;
          taken.add(v.toLowerCase());
          picked.push({ text: v, tag: tag || null });
        };
        const nextWord = isLast ? '' : segs[k + 1].split(' ')[0];
        const traps = trapVariants(answer, nextWord, prepTraps)
          .map((v) => ({ v, tie: hash(`${x.id}|${k}|${v.text}`) })).sort((a, b) => a.tie - b.tie);
        if (traps.length) add(traps[0].v.text, traps[0].v.tag);

        const answerFirst = stripTok(answer.split(' ')[0]);
        const answerWords = answer.split(' ').length;
        segPool
          .filter((p) => p.lc !== answer.toLowerCase() && !(p.sentenceId === x.id && p.at < k))
          .map((p) => ({
            p,
            score: (p.sentenceId === x.id ? 0 : p.first === answerFirst ? 1 : p.topic === x.topic ? 2 : 3) * 10 + Math.min(Math.abs(p.words - answerWords), 5),
            tie: hash(`${x.id}|${k}|${p.lc}`),
          }))
          .sort((a, b) => a.score - b.score || a.tie - b.tie)
          .slice(0, 6)
          .forEach(({ p }) => add(p.text));
        if (traps.length > 1) add(traps[1].v.text, traps[1].v.tag);
        const given = k === 0 && segs.length >= 3 && !picked.some((o) => o.tag);
        return { answer, options: picked, given };
      }).filter((step) => step.options.length > 0 || segs.length === 1);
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
      const steps = buildSteps(s);
      if (steps.length === segsOf.get(s.id).length) {
        push(s, 'build', 'build', s.deck, s.topic, bucket, { ko: s.ko, en: s.en, note: s.note, steps }, base);
      }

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

      if (grammar.article) {
        const ac = grammarCloze(s.en, ['a', 'an', 'the'], articleBigrams);
        if (ac) {
          push(s, 'article', 'cloze_choice', s.deck, s.topic, bucket,
            { text: ac.text, answer: ac.answer, options: ARTICLE_OPTIONS.slice(), fixedOrder: true, ko: s.ko, en: s.en, note: s.note, grammar: 'article' },
            base);
        }
      }
      if (grammar.preposition) {
        const pc = grammarCloze(s.en, PREP_TARGETS, prepBigrams, true);
        if (pc) {
          const options = ['in', 'on', 'at'].includes(pc.answer) ? ['in', 'on', 'at'] : ['in', 'on', 'at', pc.answer];
          push(s, 'prep', 'cloze_choice', s.deck, s.topic, bucket,
            { text: pc.text, answer: pc.answer, options, fixedOrder: true, ko: s.ko, en: s.en, note: s.note, grammar: 'preposition' },
            base);
        }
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
  //             l: 마지막으로 푼 날, w: 누적 오답, lw: 마지막으로 틀린 날,
  //             g: 졸업(실수 덱), m: 내 구문으로 이동(새 테마 덱), x: 표현 익히기 봄 }
  const isSeen = (st) => !!st && (st.d != null || st.x === 1);
  const isDue = (st, today) => !!st && st.d != null && st.d <= today && st.g !== 1;
  const deckOf = (card, st) => (card.deck === 'new' && st && st.m === 1 ? 'mine' : card.deck);

  function intervalFor(stage, reusable) {
    const idx = reusable ? Math.max(1, stage - 1) : stage; // 돌려 쓰는 덩어리는 한 단계 짧게
    return INTERVALS[Math.min(Math.max(idx, 0), MAX_STAGE)];
  }

  // result: known | correct | unsure | unknown | wrong | seen
  // mode 'free': 아직 복습일이 안 된 카드는 맞혀도 단계가 안 오른다(미리 연습). 틀리면 언제나 반영된다.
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
      next.w = (prev.w || 0) + 1;
      next.lw = today;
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

  // ---------- 끝없는 출제 ----------
  // 다섯 장마다 실수 2 · 내 구문 2 · 새 테마 1 의 비율로 낸다. 해당 덱에 낼 것이 없으면 다른 덱에서 채운다.
  const SLOTS = ['mistake', 'mine', 'mistake', 'new', 'mine'];
  const RANK_BONUS = [6, 4, 2, 1, 0];

  function streamGroup(card, st) {
    if (card.deck === 'mistake' || (card.payload && card.payload.grammar)) return 'mistake';
    return deckOf(card, st);
  }

  // ctx: { today, states, rankOf(mistakeId), categoryRank(category), n: 이번에 낸 장수,
  //        recent: 최근에 낸 sourceId들, reask: [{ id, at }], shown: Map(카드 id → 이번에 낸 횟수),
  //        lastTopic, linked: 1~2순위 실수와 엮인 문장 id Set, rand }
  // 돌려주는 값: { card, reason: 'again' | 'due' | 'fresh' | 'ahead' } 또는 카드가 하나도 없으면 null
  function pickNext(cards, ctx) {
    const today = ctx.today;
    const n = ctx.n || 0;
    const rand = ctx.rand || Math.random;
    const states = ctx.states;
    const byId = new Map(cards.map((c) => [c.id, c]));

    // 1) 방금 틀린 카드는 몇 장 뒤에 다시 낸다.
    const again = arr(ctx.reask).filter((r) => r.at <= n && byId.has(r.id)).sort((a, b) => a.at - b.at)[0];
    if (again) return { card: byId.get(again.id), reason: 'again' };

    const sourceCount = new Set(cards.map((c) => c.sourceId)).size;
    const span = Math.min(6, Math.floor(sourceCount / 2));
    const recent = new Set(span ? arr(ctx.recent).slice(-span) : []);
    const waiting = new Set(arr(ctx.reask).map((r) => r.id));
    const linked = ctx.linked || new Set();
    const shown = ctx.shown || new Map();
    const weekAgo = addDays(today, -7);
    const rankIdxOf = (c) => {
      const r = c.mistakeId ? ctx.rankOf(c.mistakeId) : ctx.categoryRank ? ctx.categoryRank(c.payload.grammar) : 'watch';
      return Math.max(0, RANKS.indexOf(r));
    };

    const groups = { mistake: [], mine: [], new: [] };
    for (const c of cards) {
      if (recent.has(c.sourceId) || waiting.has(c.id)) continue;
      const st = states.get(c.key);
      if (st && st.g === 1) continue;
      const group = streamGroup(c, st);
      const rIdx = group === 'mistake' ? rankIdxOf(c) : 0;
      if (c.deck === 'mistake' && rIdx === RANKS.indexOf('graduated')) continue;

      let tier;
      let sort;
      if (isDue(st, today)) {
        tier = 0; // 복습일이 된 카드: 순위 높은 실수, 오래 밀린 것부터
        sort = rIdx * 1e9 + Number(st.d.replace(/-/g, ''));
      } else if (!isSeen(st)) {
        // 새 테마 문장은 조립 카드를 먼저 만난 뒤에 다른 유형이 나온다.
        if (c.deck === 'new' && c.type !== 'intro' && c.type !== 'build' && !isSeen(states.get(keyOf(`${c.sentenceId}#build`)))) continue;
        tier = 1; // 처음 보는 카드
        sort = c.deck === 'new'
          ? c.order * 10 + (TYPE_ORDER[c.type] || 0)
          : rIdx * 1e10 + (linked.has(c.sentenceId) ? 0 : 5e9) + (hash(c.id + today) % 4e9);
      } else {
        if (c.type === 'intro') continue;
        tier = 2; // 미리 연습: 약한 카드부터. 이번에 이미 낸 카드는 뒤로 민다.
        const weakness = (st.w || 0) * 2 + (MAX_STAGE - (st.s || 0)) + (st.lw && st.lw >= weekAgo ? 4 : 0) + RANK_BONUS[rIdx] * (group === 'mistake' ? 1 : 0);
        sort = (shown.get(c.id) || 0) * 100 - weakness - rand() * 2;
      }
      groups[group].push({ c, tier, sort });
    }

    const want = SLOTS[n % SLOTS.length];
    for (const g of [want, 'mistake', 'mine', 'new']) {
      const list = groups[g];
      if (!list.length) continue;
      list.sort((a, b) => a.tier - b.tier || a.sort - b.sort);
      const best = list[0];
      const other = list.slice(0, 6).find((x) => x.tier === best.tier && x.c.topic !== ctx.lastTopic);
      const pick = best.c.topic === ctx.lastTopic && other ? other : best;
      return { card: pick.c, reason: ['due', 'fresh', 'ahead'][pick.tier] };
    }

    // 카드가 아주 적어서 전부 '방금 낸 것'일 때: 직전 카드만 피해서 아무거나.
    const last = arr(ctx.recent).slice(-1)[0];
    const rest = cards.filter((c) => !(c.type === 'intro' && isSeen(states.get(c.key))));
    if (!rest.length) return null;
    const notLast = rest.filter((c) => c.sourceId !== last);
    const pool = notLast.length ? notLast : rest;
    return { card: pool[Math.floor(rand() * pool.length)], reason: 'ahead' };
  }

  // ---------- 자유 연습 ----------
  function topicRun(cards, topic) {
    const ord = (c) => {
      const i = COMBO_ORDER.indexOf(c.comboType);
      return i < 0 ? COMBO_ORDER.length : i;
    };
    return cards.filter((c) => c.type === 'build' && c.topic === topic).sort((a, b) => ord(a) - ord(b) || a.order - b.order);
  }

  function huntCards(cards, category) {
    const articleFamily = category === 'article' || category === 'article_extra';
    return cards.filter((c) =>
      (c.deck === 'mistake' && c.category === category) || (c.payload && c.payload.grammar === (articleFamily ? 'article' : category)));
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
    INTERVALS, MAX_STAGE, RANKS, COMBO_ORDER, DAILY_GOAL,
    keyOf, addDays, localDate, norm, stripTok,
    validateFile, buildLibrary, buildCards, segmentSentence, trapVariants,
    isSeen, isDue, deckOf, intervalFor, applyAnswer,
    effectiveRank, rankAfterWrong, demote,
    pickNext, streamGroup, topicRun, huntCards, shuffle,
    streak, dueCount,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OpicCore;
