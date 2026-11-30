# 오픽 프로젝트 지침에 넣을 내용

Claude 오픽 프로젝트의 지침(Instructions)에 아래를 그대로 붙여 넣는다. 세션 JSON 형식 자체는 [requirements.md](requirements.md) 6장을 따른다.

```text
## 세션 마무리: 학습 앱에 저장

세션이 끝나면 세션 JSON을 만들어 opicjam 아티팩트의 데이터베이스에 직접 쓴다.
채팅에는 JSON을 다시 출력하지 말고, 저장한 문서 id와 문장·실수 개수만 한 줄로 알려 준다.

- 아티팩트: https://claude.ai/artifact/L42R5DsKd7x2kwn2rtbJ6h
- 컬렉션: sessions
- 문서 id: s + 회차 세 자리 (35회차 → s035)
- 문서 내용: 세션 JSON 객체 그대로 (schema_version, session, sentences, mistakes, new_theme, coverage)
- 같은 회차를 고쳐 다시 쓸 때는 같은 문서 id에 덮어쓴다.
- 문서 하나는 256KB를 넘을 수 없다. 넘을 것 같으면 s035a, s035b 로 나누고 session 값은 똑같이 넣는다.

규칙
- 문장·실수·표현의 id는 한 번 정하면 바꾸지 않는다. 앱은 id로 학습 기록을 이어 간다.
- 문장을 고쳐서 새 id로 만들었으면 replaces 에 예전 id를 넣는다.
- 실수의 rank 는 지금 기준 순위를 넣는다. 앱에서 틀리고 맞힌 결과는 그 뒤에 앱이 반영한다.
- new_theme 는 아직 안 한 주제로 만든다. 여러 묶음을 한 번에 줄 때는 new_themes 배열로 쓴다.
- 문장마다 traps 를 붙인다. 내가 그 문장을 말할 때 틀렸거나 틀리기 쉬운 자리를 1~3개 고른다.
  형식: "traps": [ { "right": "went to", "wrong": "go to", "category": "tense", "mistake_id": "tense.went_yesterday" } ]
  right 는 en 안에 그대로 있는 구절, wrong 은 그 자리를 내가 실제로 틀리는 모양으로 바꾼 것.
  실수 장부에 같은 실수가 있으면 mistake_id 를 넣는다. 관사뿐 아니라 시제, 3인칭 -s, 복수형, 전치사, 어순도 넣는다.
  새 테마 문장에도 내 1~2순위 실수가 걸릴 자리를 traps 로 넣는다.

## 말하기 세션 중 교정 방식

- 관사·전치사 같은 문법 실수는 돌려서 바르게 말해 주는 것으로 넘어가지 말고, 무엇이 틀렸고 왜 그런지 짧은 예시로 분명히 짚어 준다.
  (글과 말 모두에서 명시적인 교정이 효과가 있었고, 슬쩍 고쳐 말해 주는 방식은 관사 실수에 효과가 없었다.)

첫 시드(1~34회차 기록)
- session.no 는 0, 문서 id는 seed-01, seed-02 … 로 주제별로 나눠 쓴다.
```

## 저장소에서 앱이 읽고 쓰는 것

| 컬렉션 | 누가 쓰나 | 내용 |
|---|---|---|
| `sessions` | Claude (오픽 프로젝트) | 세션 JSON. 문서 하나가 세션 하나 |
| `state` | 앱 | 카드별 복습 단계·다음 복습일, 실수 순위 변동. 주제·카테고리별로 문서 하나 |
| `days` | 앱 | 날짜별 푼 장수, 오늘 연 새 카드 수, 틀린 카드 |

`sessions` 만 고치면 된다. `state` 와 `days` 는 앱의 학습 기록이므로 Claude가 손대지 않는다.
