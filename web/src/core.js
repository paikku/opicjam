// opicjam 핵심 로직. 화면·저장소와 무관한 순수 함수만 둔다 (docs/requirements.md 3~6장).
// 브라우저에서는 전역 OpicCore, Node 테스트에서는 module.exports 로 쓴다.
const OpicCore = (() => {
  const INTERVALS = [0, 1, 3, 7, 14, 30];
  const MAX_STAGE = 5;
  const RANKS = ['1', '2', '3', 'watch', 'graduated'];
  const COMBO_ORDER = ['self_intro', 'description', 'routine', 'experience', 'comparison', 'reason', 'roleplay', 'advanced'];
  const TYPE_ORDER = { intro: 0, build: 1, pick_correct: 1, find_error: 2, cloze_choice: 3 };

  // ---------- 작은 도구 ----------
  const arr = (v) => (Array.isArray(v) ? v : []);
  const isStr = (v) => typeof v === 'string' && v.trim() !== '';
  const norm = (s) => String(s).replace(/\s+/g, ' ').trim();
  // 저장소 문서 이름·필드 이름으로 쓸 수 있는 글자만 남긴다.
  // bucketKey: 상태 문서 이름용(주제·카테고리). 겹쳐도 해가 없어서 단순 치환만 한다.
  // keyOf: 카드·실수의 키. 영문 id는 그대로 치환하고, 한글 등이 섞이면 뒤에 해시를 붙여 서로 겹치지 않게 한다.
  const bucketKey = (name) => String(name).replace(/[^A-Za-z0-9_-]/g, '_');
  const keyOf = (id) => {
    const text = String(id);
    const safe = bucketKey(text);
    return /[^\x20-\x7E]/.test(text) ? `${safe}-${hash(text).toString(36)}` : safe;
  };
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
        // Claude가 이 문장에 붙여 준 함정: 문장 속 right 자리를 wrong 으로 바꾼 오답 보기가 된다.
        traps: arr(s.traps)
          .filter((t) => t && isStr(t.right) && isStr(t.wrong) && norm(t.right).toLowerCase() !== norm(t.wrong).toLowerCase() && en.toLowerCase().includes(norm(t.right).toLowerCase()))
          .map((t) => ({ right: norm(t.right), wrong: norm(t.wrong), category: isStr(t.category) ? t.category : 'other', mistakeId: isStr(t.mistake_id) ? t.mistake_id : null })),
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
  const PREPS = ['in', 'on', 'at', 'for', 'with', 'from', 'by', 'about', 'to', 'of', 'into', 'during'];
  // 이 단어 앞에서 덩어리를 끊을 수 있다 (구가 시작되는 자리).
  const BREAK_BEFORE = PREPS.concat([
    'a', 'an', 'the', 'my', 'our', 'their', 'because', 'and', 'but', 'so', 'when', 'while', 'if', 'that', 'after', 'before',
    'near', 'around', 'every', 'once', 'twice', 'usually', 'always', 'sometimes', 'often', 'these', 'last', 'next',
  ]);
  const NO_BREAK_AFTER = PREPS.concat(['once', 'twice', 'such', 'quite', 'half', 'what', 'every', 'these', 'last', 'next', 'near', 'around']);
  const ARTICLE_LIKE = ['a', 'an', 'the', 'my', 'our', 'their', 'his', 'her', 'your'];

  // 네 단어 이상인 조각을 구가 시작되는 자리에서 둘로 나눈다. 양쪽에 두 단어 이상 남을 때만.
  function splitLong(words) {
    if (words.length <= 3) return [words];
    let best = -1;
    let bestCost = 0;
    for (let i = 2; i <= words.length - 2; i++) {
      const t = stripTok(words[i]);
      const afterComma = /,$/.test(words[i - 1]);
      if (!afterComma) {
        if (!BREAK_BEFORE.includes(t)) continue;
        if (ARTICLE_LIKE.includes(t) && NO_BREAK_AFTER.includes(stripTok(words[i - 1]))) continue; // "to | the bank", "once | a month" 처럼 끊지 않는다
      }
      const cost = Math.abs(i - words.length / 2) - (afterComma ? 100 : 0); // 쉼표 뒤가 가장 좋은 자리
      if (best < 0 || cost < bestCost) {
        best = i;
        bestCost = cost;
      }
    }
    if (best < 0) {
      if (words.length < 6) return [words];
      best = Math.ceil(words.length / 2); // 끊을 자리를 못 찾은 긴 조각은 가운데서 나눈다
    }
    return splitLong(words.slice(0, best)).concat(splitLong(words.slice(best)));
  }

  // 문장을 앞에서부터 덩어리로 자른다. order_split이 있으면 그 경계를 지키고 긴 조각만 더 나눈다.
  // 없으면 chunks와 함정 자리를 한 덩어리로 묶고(쪼개지 않는다), 나머지를 구 단위로 나눈다.
  function segmentSentence(s) {
    const words = s.en.split(' ');
    let segs = [];
    if (s.orderSplit) {
      segs = s.orderSplit.map((part) => ({ w: part.split(' '), chunk: true, keep: false }));
    } else {
      const lower = words.map(stripTok);
      const owner = new Array(words.length).fill(-1);
      arr(s.chunks).map((c) => c.text).concat(arr(s.traps).map((t) => t.right))
        .map((text, i) => ({ i, w: text.split(' ').map(stripTok) }))
        .sort((x, y) => y.w.length - x.w.length)
        .forEach(({ i, w }) => {
          for (let at = 0; at + w.length <= words.length; at++) {
            if (w.every((x, j) => lower[at + j] === x && owner[at + j] < 0)) {
              for (let j = 0; j < w.length; j++) owner[at + j] = i;
              break;
            }
          }
        });
      for (let i = 0; i < words.length;) {
        let j = i;
        while (j < words.length && owner[j] === owner[i]) j++;
        segs.push({ w: words.slice(i, j), chunk: owner[i] >= 0, keep: owner[i] >= 0 });
        i = j;
      }
    }
    segs = segs.flatMap((seg) => (seg.keep ? [seg] : splitLong(seg.w).map((w) => ({ w, chunk: seg.chunk }))));
    // 한 단어짜리 조각은 옆 덩어리에 붙인다.
    for (let i = 0; i < segs.length && segs.length > 1; i++) {
      if (segs[i].w.length > 1 || segs[i].chunk) continue;
      if (i + 1 < segs.length) segs[i + 1].w = segs[i].w.concat(segs[i + 1].w);
      else segs[i - 1].w = segs[i - 1].w.concat(segs[i].w);
      segs.splice(i, 1);
      i--;
    }
    while (segs.length > 8) {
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
    // 함정 자리가 덩어리 경계에 걸쳐 있으면 그 덩어리들을 합친다.
    // 함정은 한 덩어리 안에 있어야 오답 보기로 만들 수 있다 (order_split이 그 자리를 갈라놓은 경우 포함).
    for (const t of arr(s.traps)) {
      const want = t.right.split(' ').map(stripTok);
      const flat = segs.flatMap((seg, si) => seg.w.map((w) => ({ si, tok: stripTok(w) })));
      for (let at = 0; at + want.length <= flat.length; at++) {
        if (!want.every((x, j) => flat[at + j].tok === x)) continue;
        const from = flat[at].si;
        const to = flat[at + want.length - 1].si;
        if (to > from) {
          segs[from].w = segs.slice(from, to + 1).flatMap((x) => x.w);
          segs.splice(from + 1, to - from);
        }
        break;
      }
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
        if (wrong[i] !== right[i] && PREPS.includes(wrong[i]) && PREPS.includes(right[i])) traps.set(`${right[i]} ${right[i + 1]}`, wrong[i]);
      }
    }
    return traps;
  }

  // 문장 하나 → 조립 카드 한 장. 실수 하나 → 둘 중 맞는 것 / 틀린 곳 탭하기 / 빈칸 고르기.
  function buildCards(lib) {
    const cards = [];
    const live = [...lib.sentences.values()].filter((s) => !s.archived);
    const prepTraps = prepTrapsOf([...lib.mistakes.values()]);
    const segsOf = new Map(live.map((x) => [x.id, segmentSentence(x)]));
    const segPool = [];
    for (const x of live) {
      segsOf.get(x.id).forEach((text, at) => segPool.push({
        text, lc: text.toLowerCase(), topic: x.topic, sentenceId: x.id,
        first: stripTok(text.split(' ')[0]), words: text.split(' ').length, at,
      }));
    }

    function push(source, suffix, type, deck, topic, bucket, payload, extra) {
      const id = `${source.id}#${suffix}`;
      cards.push(Object.assign({
        id, key: keyOf(id), type, deck, topic, bucket, payload,
        sentenceId: null, mistakeId: null, order: source.order || 0,
      }, extra));
    }

    // 조립 카드의 한 단계: 맞는 덩어리 + 오답 최대 셋 (함정 변형과 다른 덩어리를 번갈아)
    function buildSteps(x) {
      const segs = segsOf.get(x.id);
      return segs.map((answer, k) => {
        const tail = (answer.match(/[.?!,]+$/) || [''])[0];
        const shape = (t) => {
          const v = t.replace(/[.?!,]+$/, '');
          return (k === 0 ? capFirst(v) : lowFirst(v)) + tail;
        };
        const taken = new Set([answer.toLowerCase()]);
        const picked = [];
        const add = (text, tag, mistakeId) => {
          const v = shape(text);
          if (!v || taken.has(v.toLowerCase()) || picked.length >= 3) return;
          taken.add(v.toLowerCase());
          picked.push({ text: v, tag: tag || null, mistakeId: mistakeId || null });
        };
        for (const t of x.traps) {
          const at = answer.toLowerCase().indexOf(t.right.toLowerCase());
          if (at >= 0) add(answer.slice(0, at) + t.wrong + answer.slice(at + t.right.length), t.category, t.mistakeId);
        }
        const nextWord = k === segs.length - 1 ? '' : segs[k + 1].split(' ')[0];
        const traps = trapVariants(answer, nextWord, prepTraps)
          .map((v) => ({ v, tie: hash(`${x.id}|${k}|${v.text}`) })).sort((p, q) => p.tie - q.tie).map((t) => t.v);
        const answerFirst = stripTok(answer.split(' ')[0]);
        const answerWords = answer.split(' ').length;
        const others = segPool
          .filter((p) => p.lc !== answer.toLowerCase() && !(p.sentenceId === x.id && p.at < k))
          .map((p) => ({
            p,
            score: (p.sentenceId === x.id ? 0 : p.first === answerFirst ? 1 : p.topic === x.topic ? 2 : 3) * 10 + Math.min(Math.abs(p.words - answerWords), 5),
            tie: hash(`${x.id}|${k}|${p.lc}`),
          }))
          .sort((p, q) => p.score - q.score || p.tie - q.tie)
          .slice(0, 8)
          .map((o) => o.p.text);

        if (traps[0]) add(traps[0].text, traps[0].tag);
        if (others[0]) add(others[0]);
        if (traps[1]) add(traps[1].text, traps[1].tag);
        for (const text of others.slice(1)) add(text);
        return { answer, options: picked };
      });
    }

    for (const e of lib.expressions.values()) {
      push(e, 'intro', 'intro', 'new', e.topic, `t_${bucketKey(e.topic)}`,
        { chunk: e.chunk, ko: e.ko, exampleEn: e.exampleEn, exampleKo: e.exampleKo, speak: e.exampleEn || e.chunk },
        { sourceId: e.id });
    }

    for (const s of live) {
      const steps = buildSteps(s);
      if (steps.some((step) => !step.options.length)) continue; // 보기를 만들 다른 문장이 아직 없다
      const traps = [...new Set(steps.flatMap((step) => step.options.map((o) => o.tag).filter(Boolean)))];
      push(s, 'build', 'build', s.deck, s.topic, `t_${bucketKey(s.topic)}`,
        { ko: s.ko, en: s.en, note: s.note, steps, traps },
        { sentenceId: s.id, sourceId: s.id, comboType: s.comboType });
    }

    for (const m of lib.mistakes.values()) {
      if (m.category === 'pronunciation') continue; // 발음은 카드로 만들지 않고 목록에만 보인다.
      const bucket = `m_${bucketKey(m.category)}`;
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

  const intervalFor = (stage) => INTERVALS[Math.min(Math.max(stage, 0), MAX_STAGE)];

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
      next.d = addDays(today, intervalFor(next.s));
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
  // 순위 상태: { r: 순위, since: 그 순위가 된 날, w: 최근 틀린 날들, ok: 그 뒤로 맞힌 날들 }
  function demote(rank, n) {
    const order = ['1', '2', '3', 'watch'];
    const i = order.indexOf(rank);
    return i < 0 ? rank : order[Math.min(order.length - 1, i + n)];
  }

  const appRank = (mistake, rs) => !!rs && isStr(rs.since) && rs.since >= mistake.date && RANKS.includes(rs.r);

  // 세션 JSON이 앱 기록보다 나중이면 JSON의 순위가 기준이다.
  // 그 뒤로 '맞힌 날'(함정을 피했거나 실수 카드를 맞힌 날)이 사흘 쌓일 때마다 한 단계 내린다.
  function effectiveRank(mistake, rs) {
    if (!appRank(mistake, rs)) return mistake.rank;
    if (rs.r === 'graduated') return 'graduated';
    const okDays = new Set(arr(rs.ok).filter((d) => d > rs.since)).size;
    return demote(rs.r, Math.floor(okDays / 3));
  }

  function rankAfterWrong(mistake, rs, studyDays, today) {
    const cur = effectiveRank(mistake, rs);
    const w = arr(rs && rs.w).concat(today).slice(-6);
    const days = [...new Set(studyDays.concat(today))].sort();
    const windowStart = days[Math.max(0, days.length - 3)];
    const recent = w.filter((d) => d >= windowStart).length;
    let r = cur;
    if (cur === 'graduated') r = '2'; // 졸업 후 다시 틀리면 2순위
    else if (recent >= 2) r = '1'; // 최근 세 학습일 안에 두 번 → 1순위
    return { r, since: today, w, ok: [] };
  }

  function rankAfterRight(mistake, rs, today) {
    const base = appRank(mistake, rs) ? rs : { r: mistake.rank, since: mistake.date, w: [], ok: [] };
    return { r: base.r, since: base.since, w: arr(base.w), ok: [...new Set(arr(base.ok).concat(today))].slice(-12) };
  }

  // ---------- 출제 ----------
  // 순서: 방금 틀린 카드(열 장 뒤 한 번) → 복습일이 된 카드 → 처음 보는 카드.
  // 복습일이 안 된 카드를 다시 내지는 않는다. 같은 날의 재탕은 남는 게 적다.
  // 다섯 장마다 실수 2 · 내 구문 2 · 새 테마 1 의 비율이고, 그 덱에 낼 것이 없으면 다른 덱에서 채운다.
  const SLOTS = ['mistake', 'mine', 'mistake', 'new', 'mine'];
  const streamGroup = (card, st) => deckOf(card, st);

  function streamPool(cards, ctx) {
    const waiting = new Set(arr(ctx.reask).map((r) => r.id));
    const linked = ctx.linked || new Set();
    const graduated = RANKS.indexOf('graduated');
    const pool = [];
    for (const c of cards) {
      if (waiting.has(c.id)) continue;
      const st = ctx.states.get(c.key);
      if (st && st.g === 1) continue;
      const group = deckOf(c, st);
      const rIdx = c.deck === 'mistake' ? Math.max(0, RANKS.indexOf(ctx.rankOf(c.mistakeId))) : 0;
      if (c.deck === 'mistake' && rIdx === graduated) continue;
      if (isDue(st, ctx.today)) {
        pool.push({ c, group, tier: 0, sort: rIdx * 1e9 + Number(st.d.replace(/-/g, '')) }); // 순위 높은 실수, 오래 밀린 것부터
      } else if (!isSeen(st)) {
        const sort = c.deck === 'new'
          ? c.order * 10 + (TYPE_ORDER[c.type] || 0) // 새 테마는 들어온 순서대로
          : rIdx * 1e10 + (linked.has(c.sentenceId) ? 0 : 5e9) + (hash(c.id + ctx.today) % 4e9);
        pool.push({ c, group, tier: 1, sort });
      }
    }
    return pool;
  }

  // 오늘 남은 양: { due: 복습할 카드, fresh: 처음 보는 카드 }
  function streamCounts(cards, ctx) {
    const pool = streamPool(cards, Object.assign({}, ctx, { reask: [] }));
    return { due: pool.filter((x) => x.tier === 0).length, fresh: pool.filter((x) => x.tier === 1).length };
  }

  // ctx: { today, states, rankOf(mistakeId), n: 이번에 낸 장수, recent: 최근에 낸 sourceId들,
  //        reask: [{ id, at }], lastTopic, linked: 1~2순위 실수와 엮인 문장 id Set }
  // 돌려주는 값: { card, reason: 'again' | 'due' | 'fresh' } 또는 낼 카드가 없으면 null
  function pickNext(cards, ctx) {
    const n = ctx.n || 0;
    const byId = new Map(cards.map((c) => [c.id, c]));
    const reask = arr(ctx.reask).filter((r) => byId.has(r.id)).sort((a, b) => a.at - b.at);
    if (reask.length && reask[0].at <= n) return { card: byId.get(reask[0].id), reason: 'again' };

    const pool = streamPool(cards, ctx);
    if (!pool.length) return reask.length ? { card: byId.get(reask[0].id), reason: 'again' } : null;

    const tier = pool.some((x) => x.tier === 0) ? 0 : 1;
    let cands = pool.filter((x) => x.tier === tier);
    const span = Math.min(6, Math.floor(new Set(cards.map((c) => c.sourceId)).size / 2));
    const recent = arr(ctx.recent).slice(-span || arr(ctx.recent).length);
    const apart = cands.filter((x) => !(span && recent.includes(x.c.sourceId)));
    const notLast = cands.filter((x) => x.c.sourceId !== arr(ctx.recent).slice(-1)[0]);
    cands = apart.length ? apart : notLast.length ? notLast : cands;

    for (const g of [SLOTS[n % SLOTS.length], 'mistake', 'mine', 'new']) {
      const list = cands.filter((x) => x.group === g).sort((a, b) => a.sort - b.sort);
      if (!list.length) continue;
      const other = list.slice(0, 6).find((x) => x.c.topic !== ctx.lastTopic);
      const pick = list[0].c.topic === ctx.lastTopic && other ? other : list[0];
      return { card: pick.c, reason: tier === 0 ? 'due' : 'fresh' };
    }
    return null;
  }

  // ---------- 자유 연습 ----------
  function topicRun(cards, topic) {
    const ord = (c) => {
      const i = COMBO_ORDER.indexOf(c.comboType);
      return i < 0 ? COMBO_ORDER.length : i;
    };
    return cards.filter((c) => c.type === 'build' && c.topic === topic).sort((a, b) => ord(a) - ord(b) || a.order - b.order);
  }

  // 주제 말하기: 이미 맞히는 문장(마지막 답이 정답)만 모아, 같은 답변을 시간을 줄여 가며 세 번 말한다.
  const TALK_MIN = 3;
  const talkReady = (card, states) => {
    const st = states.get(card.key);
    return !!st && (st.c || 0) >= 1;
  };
  function talkTopics(cards, states) {
    const out = new Map();
    for (const c of cards) {
      if (c.type !== 'build') continue;
      const row = out.get(c.topic) || { total: 0, ready: 0 };
      row.total += 1;
      if (talkReady(c, states)) row.ready += 1;
      out.set(c.topic, row);
    }
    return out;
  }
  function talkPlan(cards, states, topic) {
    const list = topicRun(cards, topic).filter((c) => talkReady(c, states)).slice(0, 8);
    const words = list.reduce((sum, c) => sum + c.payload.en.split(' ').length, 0);
    const base = Math.max(15, Math.round(words * 0.6 + list.length * 2)); // 분당 100단어쯤 + 문장 사이 숨
    return { cards: list, seconds: [base, Math.round(base * 0.75), Math.round(base * 0.5)] };
  }

  function huntCards(cards, category) {
    const articleFamily = category === 'article' || category === 'article_extra';
    return cards.filter((c) =>
      (c.deck === 'mistake' && c.category === category) || (c.type === 'build' && c.payload.traps.includes(articleFamily ? 'article' : category)));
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
    INTERVALS, MAX_STAGE, RANKS, COMBO_ORDER,
    keyOf, bucketKey, addDays, localDate, norm, stripTok,
    validateFile, buildLibrary, buildCards, segmentSentence, trapVariants,
    isSeen, isDue, deckOf, intervalFor, applyAnswer,
    effectiveRank, rankAfterWrong, rankAfterRight, demote,
    pickNext, streamCounts, streamGroup, topicRun, huntCards, talkTopics, talkPlan, TALK_MIN, shuffle,
    streak, dueCount,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = OpicCore;
