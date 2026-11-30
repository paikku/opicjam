# 오픽 탭 학습 앱 — 요구사항 초안

> 상태: 초안 v0.2 (2026-11-30)
> 대상: 개인용 웹앱 (사용자 1명, Galaxy S26 Ultra에서 사용)
> v0.2에서 플랫폼과 데이터 전달 방식이 바뀌었다. 9장·10장과 6.7의 가져오기 방법은 13장이 대신한다.

## 1. 목적

Claude와 음성으로 하는 오픽 말하기 연습을 보조하는 **탭 기반 복습 앱**이다. 말하기는 Claude 세션에서 하고, 이 앱은 폰으로 틈틈이 3~4분씩 탭만으로 다음 세 가지를 한다.

1. **실수 잡기** — 반복해서 틀리는 문법(관사, 시제, 전치사 등)을 고친다.
2. **내 구문 기억하기** — 예전에 직접 만든 유용한 문장과 덩어리를 간격 복습으로 기억한다.
3. **새 테마 넓히기** — 아직 다루지 않은 주제의 문장을 새로 익힌다.

앱은 매 Claude 학습 세션이 끝날 때 나오는 **세션 JSON**(6장)을 가져와서 카드를 자동으로 만들고 갱신한다.

### 목표 시험
- OPIc, 당장 목표 IH, 최종 목표 AL

### 하지 않는 것 (Non-goals)
- 녹음, 음성 인식, AI 채점, 모의고사 — 말하기는 Claude 세션이 담당한다.
- 로그인, 서버, 여러 사용자, 랭킹
- 앱 안에서 문장을 직접 생성하는 AI 호출 (MVP 범위 밖)

## 2. 사용 시나리오

- 걷거나 기다리는 중에 한 손으로 앱을 열고 카드 12장을 3~4분 안에 끝낸다.
- 모든 입력은 탭이다. 타이핑은 없다.
- Claude 세션이 끝나면 Claude가 출력한 JSON을 복사하거나 파일로 받아 앱에 가져온다.
- 앱에서 익힌 새 테마는 다음 Claude 음성 세션에서 말해 보고, 그때 나온 실수는 다시 JSON으로 앱에 들어온다.

```
Claude 음성 세션 ──(세션 JSON)──▶ 앱 가져오기 ──▶ 카드 생성/갱신
        ▲                                              │
        └──── 앱에서 익힌 새 테마를 다음 세션에서 말함 ◀──┘
```

## 3. 덱 구조

모든 카드는 세 덱 중 하나에 속한다. 덱은 별도 테이블이 아니라 카드의 `deck` 값이다.

### 3.1 실수 덱 (`mistake`)
- 출처: 세션 JSON의 `mistakes`, 앱에서 틀린 탭
- 카드 유형: 빈칸 고르기, 둘 중 맞는 것, 틀린 곳 탭하기
- 졸업: 서로 다른 학습일에 세 번 연속 맞히면 `graduated`. 졸업 후 다시 틀리면 `learning`으로 복귀.

### 3.2 내 구문 덱 (`mine`)
- 출처: 세션 JSON의 `sentences`, 새 테마 덱에서 넘어온 카드
- 카드 유형: 떠올리기, 덩어리 빈칸, 덩어리 순서 맞추기
- 문장 전체보다 **덩어리(chunk)** 를 외우는 것이 목적이다. 예: `It's a great way to ___`
- `reusable: true`인 덩어리(여러 주제에 돌려 쓰는 것)는 복습 간격을 한 단계 짧게 잡는다.

### 3.3 새 테마 덱 (`new`)
- 출처: 세션 JSON의 `new_theme` (Claude가 아직 안 한 주제로 만들어 줌)
- 들어오는 순서: 표현 덩어리 → 그 덩어리가 든 문장 → 이어지는 두 문장
- 카드가 4번 맞으면 `mine` 덱으로 이동한다.
- 새 테마 카드에서 틀린 문법은 실수 덱 카드로도 만들어진다(해당 실수 카테고리가 있을 때).

## 4. 카드 유형

모든 카드는 탭으로만 답한다.

| 유형 | `card_type` | 화면 | 답하는 방법 | 주로 쓰는 덱 |
|---|---|---|---|---|
| 떠올리기 | `recall` | 한국어 해석 한 줄 | 탭해서 영어 공개 → [알았음/헷갈림/몰랐음] | mine, new |
| 빈칸 고르기 | `cloze_choice` | 영어 문장에 빈칸 하나 | 보기 2~4개 중 탭 | mistake, mine |
| 둘 중 맞는 것 | `pick_correct` | 문장 두 개 | 맞는 쪽 탭 | mistake |
| 틀린 곳 탭하기 | `find_error` | 틀린 단어가 하나 있는 문장 | 틀린 단어 탭 → 정답 표시 | mistake |
| 덩어리 순서 | `order_chunks` | 섞인 덩어리 3~5개 | 순서대로 탭 | mine, new |
| 표현 익히기 | `intro` | 새 덩어리 + 뜻 + 예문 | [다음] (채점 없음) | new |

### 4.1 공통 규칙
- 모든 카드에 TTS 재생 버튼(영어 문장 읽기)을 둔다. 기기 내장 TTS를 쓴다.
- 답한 뒤 정답 문장과 짧은 메모(`note`)를 보여 준다. 메모는 한 줄을 넘기지 않는다.
- 문법 설명은 용어 대신 짧은 예시로 쓴다.

### 4.2 문장에서 카드 자동 생성
문장 하나(`sentence`)를 가져오면 앱이 아래 카드를 만든다.

- `recall` 1장 — 항상
- `cloze_choice` — `chunks`마다 1장 (덩어리를 빈칸으로, 오답 보기는 같은 주제의 다른 덩어리)
- `cloze_choice` (관사) — 문장에 a/an/the가 있고 실수 장부에 관사 항목이 1~2순위일 때, 관사 자리 하나를 빈칸으로 (보기: a / an / the / 없음)
- `order_chunks` 1장 — `order_split`이 있을 때만

실수 하나(`mistake`)를 가져오면 아래 카드를 만든다.

- `pick_correct` 1장 — `wrong` vs `right`
- `find_error` 1장 — `wrong` 문장, 틀린 토큰은 `error_token`
- `cloze_choice` 1장 — `cloze` 필드가 있을 때

## 5. 학습 규칙

### 5.1 한 번 열었을 때 구성
- 기본 카드 12장.

| 덱 | 기본 장수 |
|---|---|
| mistake | 3 |
| mine | 5 |
| new | 4 |

- 1순위 실수 카드가 5장 이상 밀려 있으면 mistake를 최대 5장까지 늘리고 mine에서 뺀다.
- **새 카드 하루 상한: 8장.** 새 카드는 며칠 뒤 복습량을 늘리므로 상한을 넘기지 않는다.
- 같은 주제 카드가 연속으로 나오지 않게 섞는다.
- 끝나면 "오늘 틀린 것"을 최대 3개만 보여 주고 닫는다.

### 5.2 간격 복습 (단순 Leitner)
- 단계별 간격: `0일 → 1일 → 3일 → 7일 → 14일 → 30일`
- [알았음] 또는 정답: 한 단계 올림
- [헷갈림]: 단계 유지, 다음 날 다시
- [몰랐음] 또는 오답: 1단계(1일)로 내림
- `reusable` 덩어리는 간격을 한 단계 짧게 쓴다.

### 5.3 실수 순위 (기존 학습 기록 규칙과 동일)
- 순위: `1`, `2`, `3`, `watch`(지켜보는 중), `graduated`(졸업)
- 최근 세 학습일 안에 두 번 이상 틀리면 1순위로 올린다.
- 세 학습일 연속 안 틀리면 한 단계 내린다.
- 졸업한 항목이 다시 틀리면 2순위로 복귀한다.
- 1순위는 다섯 개 안팎을 유지한다.
- "학습일" = 앱을 열어 카드를 한 장 이상 푼 날, 또는 세션 JSON의 `date`
- 세션 JSON에 `rank`가 있으면 가져올 때 그 값을 따른다(Claude 세션 기록이 기준). 이후 앱 안의 탭 결과로 갱신한다.

## 6. 세션 JSON (Claude 프로젝트 → 앱)

Claude 오픽 프로젝트에서 매 세션이 끝날 때 아래 형식으로 출력한다. 앱은 이 파일을 가져와 병합한다.

### 6.1 최상위 구조

```json
{
  "schema_version": 1,
  "session": {},
  "sentences": [],
  "mistakes": [],
  "new_theme": null,
  "coverage": []
}
```

### 6.2 `session`

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `no` | int | O | 회차 번호 (첫 시드 가져오기는 0) |
| `date` | string | O | `YYYY-MM-DD` |
| `topics` | string[] | O | 이번 세션에서 다룬 주제 id |
| `next_start` | string | | 다음 세션 시작점 (화면 표시용) |

### 6.3 `sentences[]` — 내가 만든 문장

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `id` | string | O | 고정 id. 예: `bank-desc-01` |
| `ko` | string | O | 한 줄 해석 |
| `en` | string | O | 영어 문장 (최종 버전) |
| `topic` | string | O | 주제 id. 예: `bank` |
| `combo_type` | enum | O | `description` `routine` `comparison` `experience` `roleplay` `advanced` `self_intro` `reason` |
| `chunks` | object[] | | 외울 덩어리. `{ "text": "made a rule to", "reusable": true }` |
| `order_split` | string[] | | 순서 카드용 분할. 이어 붙이면 `en`과 같아야 함 |
| `note` | string | | 한 줄 메모. 예: `call 뒤엔 to 없음` |
| `mistake_ids` | string[] | | 이 문장과 관련된 실수 id |
| `replaces` | string | | 예전 버전 문장 id. 있으면 예전 카드는 보관 처리 |

### 6.4 `mistakes[]` — 실수 장부

| 필드 | 타입 | 필수 | 설명 |
|---|---|---|---|
| `id` | string | O | 고정 id. `카테고리.짧은설명` 예: `article.the_whole_time` |
| `category` | enum | O | `article` `article_extra` `tense` `preposition` `subject_drop` `plural` `third_person_s` `word_order` `word_choice` `frame` `pronunciation` `other` |
| `rank` | enum | O | `1` `2` `3` `watch` `graduated` |
| `wrong` | string | O | 틀리게 말한 문장 |
| `right` | string | O | 고친 문장 |
| `error_token` | string | | `wrong`에서 틀린 단어(틀린 곳 탭하기용). 빠진 단어면 생략 |
| `cloze` | object | | `{ "text": "I didn't have ___ umbrella.", "answer": "an", "options": ["a","an","the","(없음)"] }` |
| `note` | string | | 한 줄 메모 |
| `seen_sessions` | int[] | | 나온 회차 |

`pronunciation` 카테고리는 MVP에서 카드로 만들지 않고 목록 화면에만 표시한다.

### 6.5 `new_theme` — 새 테마 묶음 (선택)

```json
{
  "topic": "gym",
  "title_ko": "헬스·운동",
  "combo_type": "routine",
  "new_word_count": 6,
  "expressions": [
    { "id": "gym-ex-01", "chunk": "work out", "ko": "운동하다", "example_en": "I usually work out after work.", "example_ko": "보통 퇴근하고 운동해요." }
  ],
  "sentences": [ /* 6.3과 같은 형식 */ ]
}
```

- `expressions`는 `intro` 카드가 되고, `sentences`는 `new` 덱 카드가 된다.
- 문장은 사용자의 실제 생활(아이들, 출퇴근, 집 근처 호수 등)에 맞춰 만든다.
- 한 묶음에 표현 5~8개, 문장 10~15개.

### 6.6 `coverage[]` — 빈칸 지도 갱신

```json
{ "topic": "cafe", "combo_type": "comparison", "status": "done" }
```

- `status`: `none` `learning` `done`

### 6.7 가져오기(병합) 규칙
- 같은 `id`가 이미 있으면 **덮어쓰되 학습 상태(단계, 다음 복습일, 연속 정답)는 유지**한다.
- `replaces`가 있으면 예전 문장의 카드를 `archived`로 바꾸고 새 문장 카드를 만든다. 지우지 않는다.
- 같은 JSON을 두 번 가져와도 결과가 같아야 한다(멱등).
- `schema_version`이 모르는 값이면 가져오기를 거부하고 이유를 보여 준다.
- 가져오기 전에 미리보기를 보여 준다: 새 문장 n개, 갱신 n개, 새 실수 n개, 순위 변경 n개.
- 가져오기 방법: 클립보드 붙여넣기, 파일 선택(.json), Android 공유 받기(텍스트/파일).

### 6.8 첫 시드
- 1~34회차 기록을 `session.no = 0`인 JSON 하나로 만들어 처음 한 번 가져온다.
- 형식은 6.1과 같다.

## 7. 빈칸 지도 (주제 × 문제 유형)

- 행: 주제, 열: `description` `routine` `comparison` `experience` `roleplay` `advanced`
- 칸 상태: 비어 있음 / 학습 중 / 완료
- 주제마다 `new_word_count`(새로 외울 단어 수)를 표시한다.
- 다음 새 테마 추천 순서:
  1. 이미 한 주제의 빈 칸(특히 `comparison`) — 새 단어 부담이 적음
  2. `new_word_count`가 적은 새 주제
  3. `advanced` — AL 목표용, 조금씩
- MVP에서 추천은 화면 표시만 한다. 실제 새 테마 문장은 Claude가 만들어 JSON으로 넣는다.

## 8. 화면

1. **홈** — [오늘 학습 시작] 버튼, 연속 학습일, 오늘 남은 카드 수, 1순위 실수 수
2. **학습** — 카드 한 장씩. 한 손 조작(버튼은 화면 아래쪽), 진행 바
3. **결과** — 오늘 틀린 것 최대 3개, [닫기]
4. **실수 장부** — 순위별 목록, 항목별 예시와 나온 회차, 발음 메모
5. **문장 모음** — 주제별 문장(한 줄 해석 / 한 줄 영어), 검색, TTS
6. **빈칸 지도** — 주제 × 유형 표, 다음 추천 테마
7. **가져오기** — 붙여넣기/파일 선택, 미리보기, 확인
8. **설정** — 하루 카드 수, 새 카드 상한, 덱 비율, TTS 속도, 데이터 내보내기(백업용 JSON)

## 9. 기술 스택 (제안)

- Kotlin, Jetpack Compose, Material 3
- Room (로컬 DB), kotlinx.serialization (JSON)
- Android TextToSpeech
- 최소 SDK 26 이상
- 네트워크 권한 없음 (완전 오프라인)

## 10. 데이터 모델 (초안)

```kotlin
@Entity data class Sentence(
    @PrimaryKey val id: String,
    val ko: String, val en: String,
    val topic: String, val comboType: String,
    val note: String?, val archived: Boolean = false,
    val sourceSession: Int
)

@Entity data class Chunk(
    @PrimaryKey(autoGenerate = true) val rowId: Long = 0,
    val sentenceId: String, val text: String, val reusable: Boolean
)

@Entity data class Mistake(
    @PrimaryKey val id: String,
    val category: String, val rank: String,
    val wrong: String, val right: String,
    val errorToken: String?, val clozeJson: String?,
    val note: String?, val seenSessions: String  // JSON 배열
)

@Entity data class Card(
    @PrimaryKey val id: String,          // 예: "bank-desc-01#recall", "article.the_whole_time#pick"
    val deck: String,                    // mistake / mine / new
    val cardType: String,                // recall / cloze_choice / pick_correct / find_error / order_chunks / intro
    val sentenceId: String?, val mistakeId: String?,
    val payloadJson: String,             // 화면에 필요한 값(보기, 정답 등)
    val stage: Int,                      // Leitner 단계 0~5
    val status: String,                  // new / learning / review / graduated / archived
    val dueDate: String?,                // YYYY-MM-DD
    val correctStreak: Int, val totalCorrect: Int
)

@Entity data class Review(
    @PrimaryKey(autoGenerate = true) val rowId: Long = 0,
    val cardId: String, val date: String,
    val result: String                   // known / unsure / unknown / correct / wrong
)

@Entity data class Coverage(
    @PrimaryKey val key: String,         // "$topic:$comboType"
    val topic: String, val comboType: String,
    val status: String, val newWordCount: Int?
)

@Entity data class ImportLog(
    @PrimaryKey(autoGenerate = true) val rowId: Long = 0,
    val sessionNo: Int, val date: String,
    val importedAt: String, val summary: String
)
```

- 카드 id는 `원본id#유형`으로 만들어, 같은 JSON을 다시 가져와도 중복 카드가 생기지 않게 한다.
- 실수 순위 계산은 `Review` 기록과 세션 `date`로 한다.

## 11. 마일스톤

| 단계 | 범위 |
|---|---|
| M1 | JSON 가져오기(붙여넣기), 문장 모음 화면, `recall` 카드, Leitner 복습 |
| M2 | 실수 덱: `pick_correct`, `cloze_choice`, `find_error`, 순위 규칙 |
| M3 | 덱 비율·새 카드 상한, `order_chunks`, 결과 화면, TTS |
| M4 | 새 테마 덱(`intro`, new→mine 이동), 빈칸 지도 |
| M5 | 파일·공유로 가져오기, 백업 내보내기, 설정 |

## 12. 열린 질문

- 앱에서 틀린 결과를 Claude 세션에 다시 알려 줄지 (앱 → Claude 방향 JSON 내보내기). MVP에서는 백업용 내보내기만 둔다.
- 관사 빈칸 카드를 문장마다 자동으로 만들 때 어느 관사를 비울지 — 첫 번째 관사로 시작하고, 실수 장부에 같은 표현이 있으면 그 자리를 우선한다.
- 새 테마 한 묶음을 다 익히기 전에 다음 묶음을 받으면 어떻게 할지 — 미정.

## 13. 구현 구조 (v0.2)

Android 앱 대신 claude.ai 아티팩트(웹페이지)로 만든다. 9장(기술 스택), 10장(데이터 모델), 6.7의 "가져오기 방법"과 미리보기는 이 장이 대신한다. 나머지 규칙은 그대로다.

### 13.1 데이터 흐름
- 오픽 프로젝트의 Claude가 세션이 끝날 때 세션 JSON을 아티팩트 저장소의 `sessions` 컬렉션에 직접 쓴다. 복사·붙여넣기·파일 업로드가 없다.
- 앱은 `sessions`의 모든 문서를 회차 순으로 합쳐 카드를 만든다. 가져오기 단계가 따로 없으므로 같은 문서를 몇 번 읽어도 결과가 같다.
- 학습 기록은 `state`(카드 단계·복습일·실수 순위)와 `days`(날짜별 기록)에 앱이 쓴다.
- 페이지와 저장소는 본인만 볼 수 있다.

### 13.2 학습 구성
학습 과학 문헌을 근거로 2026-11-30에 고친 규칙이다. 근거: 말하기·쓰기로 연습한 쪽이 지연 시험에서 더 낫다(Shintani, Li & Ellis 2013), 하루에 여러 번보다 여러 날에 한 번씩이 오래 간다(Rawson 외 2018), 다 외운 직후의 반복은 효과가 사라진다(Rohrer 외 2005), 같은 답변을 반복해 말하면 유창성이 는다(de Jong & Perfetti 2011).

- **첫 화면이 곧 문제다.** 앱을 열면 바로 카드가 나온다. 영어를 고르기 전에 소리 내어 말해 보는 것은 사용자가 스스로 한다(버튼 없음).
- 다음 카드는 앱이 고른다. 순서는 아래와 같고, 다섯 장마다 실수 2 · 내 구문 2 · 새 테마 1의 비율이다.
  1. 방금 틀린 카드 — 열 장쯤 뒤에 **한 번만** 다시. 그 뒤는 내일의 복습에 맡긴다.
  2. 복습일이 된 카드 — 순위 높은 실수, 오래 밀린 것부터.
  3. 처음 보는 카드 — 복습이 다 끝난 뒤에. 1~2순위 실수와 엮인 문장부터.
- **같은 날 재탕은 하지 않는다.** 복습일이 안 된 카드는 다시 내지 않는다. 복습을 다 풀면 "오늘 복습 끝"을 한 번 보여 주고, 처음 보는 카드까지 다 풀면 멈춘다. 하루 새 카드 상한과 "필수 12장" 눈금은 두지 않는다.
- 더 하고 싶을 때는 **주제 말하기**를 한다. 한 주제에서 마지막 답이 정답이었던 문장(3개 이상, 최대 8개)의 한국어를 보면서 같은 답변을 세 번 소리 내어 말한다. 시간은 100% → 75% → 50%로 줄어든다(첫 회 = 단어 수 × 0.6초 + 문장당 2초, 최소 15초). 끝나면 막힌 문장을 탭하고, 그 문장은 오답 처리되어 다음 날 복습에 나온다.
- **골라서** 탭: 오늘 틀린 것 다시 풀기, 주제 말하기, 주제 통독(한 주제의 문장을 답변 순서대로 조립), 실수 사냥(실수 종류 하나만).
- 실수 순위(5.3을 대신한다): 세션 JSON의 순위가 기준이다. 그 뒤 **맞힌 날**(그 실수의 카드를 맞혔거나, 그 실수와 이어진 함정을 피한 날)이 사흘 쌓일 때마다 한 단계 내린다. 틀리면 맞힌 날 기록이 지워지고, 최근 세 학습일 안에 두 번 틀리면 1순위, 졸업 후 틀리면 2순위. 접하지 않은 날은 세지 않는다.
- 문장 조립의 함정은 종류별로 최근 30번의 결과(피함/걸림)를 남겨 실수 탭에 보여 준다.

### 13.2.1 카드 유형 (4장을 대신한다)
| 유형 | `type` | 덱 | 답하는 방법 |
|---|---|---|---|
| 문장 조립 | `build` | mine, new | 한국어를 보고, 전부 빈칸인 문장을 앞에서부터 덩어리 단위로 채운다. 단계마다 보기 최대 4개. 한 군데라도 틀리면 오답 |
| 둘 중 맞는 것 | `pick_correct` | mistake | 틀린 문장과 고친 문장 중 맞는 쪽 |
| 틀린 곳 탭하기 | `find_error` | mistake | 틀린 단어 탭 |
| 빈칸 고르기 | `cloze_choice` | mistake | 실수 장부의 `cloze`가 있을 때만 |
| 표현 익히기 | `intro` | new | 채점 없음 |

- **문장 카드는 조립 한 가지다.** 떠올리기(`recall`), 덩어리 순서(`order_chunks`), 한두 칸만 뚫는 문장 빈칸(덩어리·관사·전치사)은 없앴다. 문장마다 카드 한 장.
- 덩어리는 `order_split`의 경계를 지키고, 네 단어 이상인 조각은 구가 시작되는 자리(전치사·관사·접속사·시간 표현 앞, 쉼표 뒤)에서 더 나눈다. 최대 8칸.
- 오답 보기에는 **함정**을 넣는다. 먼저 세션 JSON의 `traps`(13.3), 그다음 앱이 만드는 것: 관사를 빼거나 a/an을 바꾼 것, 실수 장부에 있는 전치사 실수. 뜻이 모호해질 수 있는 변형(예: 복수형 앞의 the 빼기)은 만들지 않는다.
- `chunks`와 `traps`의 자리는 한 덩어리로 묶고 쪼개지 않는다.
- 새 테마 문장의 첫 만남은 채점 없이 한국어와 영어를 함께 보여 주고, 다음부터 조립으로 나온다.
- 문장 카드가 한 장이 되면서 `reusable` 덩어리의 간격 단축(5.2)은 쓰지 않는다.
- 실수 사냥의 관사·전치사에는 그 함정이 든 내 문장 조립 카드도 들어간다.

### 13.3 세션 JSON 추가 사항
- `new_themes`(배열)를 받는다. `new_theme` 하나만 줘도 된다. 테마 묶음은 들어온 순서대로 대기한다.
- 문장에 `traps`(배열)를 붙일 수 있다. 이 문장을 말할 때 사용자가 틀리기 쉬운 자리를 Claude가 직접 지정한다. 관사 말고도 시제·3인칭 등 어떤 종류든 된다.
  ```json
  "traps": [ { "right": "went to", "wrong": "go to", "category": "tense", "mistake_id": "tense.went_yesterday" } ]
  ```
  `right`는 `en` 안에 그대로 있는 구절, `wrong`은 그 자리를 틀리게 바꾼 것. `category`는 6.4의 값, `mistake_id`는 실수 장부의 같은 실수가 있을 때만 넣는다(있으면 그 실수의 순위에 반영된다).
- 문서 하나는 256KB 이하. 큰 시드는 여러 문서로 나눈다.

### 13.4 아직 없는 것
- 빈칸 지도, 설정 화면, 백업 내보내기
- 돌발 질문(`questions[]` 필요)
- 시험 날짜에 맞춘 간격 조정 (사용자가 하지 않기로 함)
- 앱의 약한 문장 목록을 Claude 세션으로 보내기
