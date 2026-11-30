# opicjam 작업 규칙

구조와 명령은 [README.md](README.md), 규칙의 현재 버전은 [docs/requirements.md](docs/requirements.md) 13장.

## 사용자와 의견을 주고받을 때는 스크린샷으로

사용자(2026-11-30 요청): 화면에 대한 제안·변경·확인은 글로 설명하지 말고 스크린샷을 보여 주며 이야기한다.

- 화면을 바꿨거나 바꾸자고 제안할 때마다 스크린샷 모듈을 돌려서 결과 이미지를 사용자에게 보낸다.
  ```bash
  node web/build.mjs && node web/test/preview.mjs
  ```
  `web/dist/shots/sheet.png` 가 모든 화면을 번호·설명과 함께 한 장에 모은 것이고, 같은 폴더에 화면별 PNG가 있다.
- 답글에서는 "3번 화면의 보기 버튼" 처럼 sheet의 번호로 가리킨다.
- 새 화면이나 새 카드 유형을 만들면 `web/test/preview.mjs` 의 `CAPTIONS` 와 흐름에 추가해서 sheet에 나오게 한다.
- 샘플 데이터는 `web/test/sample-session.json`. 사용자의 실제 데이터가 아니라는 점을 보여 줄 때 밝힌다.

## 게시

화면을 고치면 `web/dist/opicjam.html` 을 https://claude.ai/artifact/L42R5DsKd7x2kwn2rtbJ6h 에 다시 게시한다 (`url` 로 지정, 기능 선언은 그대로 둔다).

## 오픽 프로젝트와 주고받는 자리

- 프로젝트(claude.ai 대화)의 지침·메모리는 여기서 읽을 수 없다. 프로젝트가 앱 데이터베이스에 써 준 것만 볼 수 있다.
- `sessions` — 프로젝트가 쓰는 세션 JSON. 실제 데이터 확인은 여기서 한다.
- `meta/schema` — 프로젝트가 읽는 형식 문서. `docs/session-json.md` 를 고치면 이 문서도 같은 내용으로 다시 올린다 (`{ text, updated, source }`).
- `meta/opic-core` — 사용자가 요청하면 프로젝트가 메모리 사본을 써 주는 자리.
- 실제 데이터로 화면을 볼 때: `sessions` 를 폴더로 내려받아 `node web/test/preview.mjs web/dist/shots-real <폴더>`. 내려받은 데이터는 커밋하지 않는다.
