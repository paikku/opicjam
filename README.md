# opicjam

Claude 음성 세션으로 하는 오픽 말하기 연습을 보조하는 개인용 탭 복습 앱.

- 앱: https://claude.ai/artifact/L42R5DsKd7x2kwn2rtbJ6h (본인만 열 수 있는 claude.ai 아티팩트)
- 요구사항: [docs/requirements.md](docs/requirements.md) — 13장이 현재 구조
- 세션 JSON 규격(앱이 실제로 읽는 형식): [docs/session-json.md](docs/session-json.md)
- 오픽 프로젝트 쪽 설정: [docs/project-instructions.md](docs/project-instructions.md)

## 구조

```
오픽 프로젝트의 Claude ──(세션 JSON 쓰기)──▶ 아티팩트 저장소 ◀── 앱 페이지 (폰에서 열기)
```

앱은 한 장짜리 웹페이지이고, 데이터는 그 페이지에 딸린 저장소에 있다. 서버·APK·가져오기 단계가 없다.

## 개발

```bash
node --test web/test/core.test.mjs   # 핵심 로직 테스트
node web/build.mjs                   # web/src → web/dist/opicjam.html
node web/test/preview.mjs            # 스크린샷 모듈: 샘플 세션으로 앱을 풀면서 화면마다 찍는다 (web/dist/shots/sheet.png)
```

- `web/src/core.js` — 세션 JSON 병합, 문장 조립 카드와 함정 생성, 간격 복습, 실수 순위, 출제 순서, 주제 말하기 계획 (순수 함수)
- `web/src/app.js` — 화면과 저장소 연결
- 게시: `web/dist/opicjam.html` 을 위 아티팩트 주소로 다시 게시한다. 선언하는 기능은 `db`, `tts`, `user`.
