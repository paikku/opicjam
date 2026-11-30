# opicjam 세션 JSON 규격

앱이 **실제로 읽는 형식**이다. 오픽 프로젝트의 Claude는 세션 JSON을 쓰기 전에 이 문서를 읽는다.
이 문서는 앱 저장소(GitHub `paikku/opicjam`의 `docs/session-json.md`)에서 관리하고, 같은 내용을 앱 데이터베이스 `meta/schema` 문서에 올려 둔다. 앱이 바뀌면 이 문서가 바뀐다.

## 1. 어디에 쓰나
- 컬렉션 `sessions`. 문서 하나가 세션 하나. 문서 id는 `s` + 회차 세 자리(`s035`), 나누면 `s035a`, `s035b`. 첫 시드는 `seed-01` …
- 문서 하나는 256KB 이하.
- `state`, `days`는 앱의 학습 기록이다. 쓰지 않는다. `meta`는 읽기만 한다.

## 2. 합치는 규칙
- 앱은 `sessions`의 모든 문서를 `session.no` 순으로 합친다. **같은 id는 회차가 뒤인 문서가 이긴다.**
- 그래서 그 회차에 새로 생겼거나 바뀐 문장·실수만 보내면 된다. 전체를 다시 보낼 필요가 없다.
- id는 한 번 정하면 바꾸지 않는다. 앱이 id로 학습 기록을 잇는다. **id는 영문·숫자·하이픈만** 쓴다.

## 3. 최상위
```json
{ "schema_version": 1, "session": { "no": 35, "date": "2026-12-01" },
  "sentences": [], "mistakes": [], "new_themes": [], "coverage": [] }
```
- `schema_version`은 숫자 1. 다른 값이면 앱이 그 문서를 통째로 읽지 않는다.
- `session.no`(정수)와 `session.date`(`YYYY-MM-DD`)는 필수. 시드는 `no: 0`.
- `new_theme`(객체 하나)과 `new_themes`(배열) 둘 다 받는다.

## 4. `sentences[]` — 내가 만든 문장
| 필드 | 필수 | 내용 |
|---|---|---|
| `id` | O | 예: `wk-e02`, `bk-p01` |
| `ko` | O | 한국어 해석. 두 문장짜리 항목이어도 된다 |
| `en` | O | 영어 최종본 |
| `topic` | O | 주제 이름. 한글이어도 된다 (`은행`, `걷기`) |
| `combo_type` | O | `self_intro` `description` `routine` `experience` `comparison` `reason` `roleplay` `advanced` |
| `chunks` | | `[{ "text": "made a rule to", "reusable": true }]` — `text`는 `en` 안에 그대로 있어야 한다 |
| `order_split` | | 덩어리로 나눈 배열. 띄어쓰기 하나로 이어 붙이면 `en`과 글자 그대로 같아야 한다. 다르면 무시된다 |
| `traps` | | 아래 4.1 |
| `note` | | 한 줄 메모. 문법 용어 대신 짧은 예시 |
| `mistake_ids` | | 이 문장과 엮인 실수 id. 1~2순위 실수와 엮인 문장이 먼저 나온다 |
| `replaces` | | 문장을 고쳐 새 id로 만들었을 때 예전 id |

**앱이 하는 일:** 문장마다 "조립 카드" 한 장을 만든다. `en`을 덩어리로 잘라 전부 빈칸으로 깔고, 앞에서부터 보기 4개 중 하나를 고르게 한다. 덩어리는 `order_split`(없으면 `chunks`) 경계를 따르고, 4단어 이상인 조각은 앱이 더 나눈다. 한 군데라도 틀리면 그 카드는 오답이다.

### 4.1 `traps` — 틀리기 쉬운 자리
```json
"traps": [ { "right": "a lot of", "wrong": "lot of", "category": "article", "mistake_id": "m-art-a-lot-of" } ]
```
- `right`: `en` 안에 **그대로 있는 구절**. 없으면 그 함정은 버려진다.
- `wrong`: 그 자리를 내가 실제로 틀리는 모양으로 바꾼 것. 조립 카드에서 그 자리의 오답 보기가 된다.
- `category`: 5장의 값. `mistake_id`: 실수 장부에 같은 실수가 있을 때만.
- 문장당 1~3개. 관사·시제·3인칭 -s·복수형·전치사·어순 모두 된다. 새 테마 문장에도 넣는다.
- `mistake_id`가 있으면 그 함정을 피한 날은 그 실수의 "맞힌 날"로, 걸린 날은 "틀린 날"로 센다.
- 관사 함정(a/an 빼기·바꾸기, the 빼기)은 `traps`가 없어도 앱이 스스로 만든다. 그래서 `traps`는 앱이 못 만드는 것(시제, 3인칭, 단어 선택 등)에 쓰는 것이 이득이 크다.

## 5. `mistakes[]` — 실수 장부
| 필드 | 필수 | 내용 |
|---|---|---|
| `id` | O | 예: `m-art-an-umbrella`, 발음은 `p-단어`. 같은 실수가 다시 나오면 새 id를 만들지 말고 같은 id에 `seen_sessions`를 더한다 |
| `category` | O | `article` `article_extra` `tense` `preposition` `subject_drop` `plural` `third_person_s` `word_order` `word_choice` `frame` `pronunciation` `other` |
| `rank` | O | `"1"` `"2"` `"3"` `"watch"` `"graduated"` |
| `wrong` / `right` | O | 틀리게 말한 문장 / 고친 문장 |
| `error_token` | | `wrong` 안의 틀린 단어. 빠진 단어 실수면 생략 |
| `cloze` | | `{ "text": "I didn't have ___ umbrella.", "answer": "an", "options": ["a","an","the","(없음)"] }` — `options`에 `answer`가 들어 있어야 한다 |
| `note` | | 한 줄 |
| `seen_sessions` | | 나온 회차 번호들 |

**앱이 하는 일:** 실수마다 "둘 중 맞는 것"(항상), "틀린 곳 탭하기"(`error_token`이 있을 때), "빈칸 고르기"(`cloze`가 있을 때) 카드를 만든다. `pronunciation`은 카드 없이 목록에만 보인다.

**순위:** JSON의 `rank`가 기준이다. 순위는 실수 묶음(관사 빠짐 등) 단위로 매겨도 된다. 그 뒤 앱에서 그 실수를 맞힌 날이 사흘 쌓일 때마다 앱이 한 단계 내리고, 사흘 안에 두 번 틀리면 1순위로 올린다. 같은 id를 나중 회차 문서에 다시 보내면 그 `rank`로 다시 맞춰진다.

## 6. `new_themes[]` — 새 테마 묶음
```json
{ "topic": "캠핑", "title_ko": "캠핑", "combo_type": "routine", "new_word_count": 6,
  "expressions": [ { "id": "x-camp-01", "chunk": "go camping", "ko": "캠핑 가다",
                     "example_en": "I go camping with my family twice a year.", "example_ko": "1년에 두 번 가족이랑 캠핑 가요." } ],
  "sentences": [ /* 4장과 같은 형식 */ ] }
```
- 표현은 "표현 익히기" 카드로, 문장은 새 테마 조립 카드로 나온다. 새 테마 문장의 첫 만남은 채점 없이 보여 주기만 한다.
- 세션에서 실제로 말한 새 테마 문장은 같은 id로 `sentences`에 넣으면 "내 구문"으로 넘어간다.

## 7. `coverage[]`
`{ "topic": "카페", "combo_type": "comparison", "status": "none|learning|done" }`. 앱에 아직 화면이 없다. 보내도 되고 안 보내도 된다.

## 8. 앱이 조용히 버리는 것
- `schema_version`이 1이 아닌 문서 전체, `session.no`·`session.date`가 없는 문서 전체
- `id`·`ko`·`en`·`topic` 중 하나라도 없는 문장, `id`·`wrong`·`right`가 없는 실수
- `en`과 맞지 않는 `order_split`, `en`에 없는 `traps.right`, `answer`가 `options`에 없는 `cloze`
