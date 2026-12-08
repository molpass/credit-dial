# CLAUDE.md — credit-dial 작업 규칙

credit-dial은 윈도우 트레이 앱이다(Electron + TypeScript). AI 서비스 구독의 잔여 크레딧과 초기화일을 보여 준다. 저장소는 공개(MIT)다.

## 따르는 규칙

- 운영 규칙은 memory 저장소(GitHub `molpass/memory`)의 `90_logic.md`를 따른다.
- 모든 글(문서 · 보고 · 커밋 메시지 · 코드 주석)은 memory 저장소 `92_terms.md`(용어 기준표)를 따른다. md 파일을 커밋하기 전에 `node "C:/Users/zeone/work/molpass/memory/tools/check-terms.mjs" <파일.md ...>`을 실행하고 발견 0건일 때만 커밋한다.
- 코드 주석과 `docs/PROVIDERS.md`, `README.md` 본문은 영어로 쓴다(공개 저장소). 그 밖의 문서는 한국어로 쓴다.
- 버전은 "버전"으로 적는다.

## 금지 사항

1. 크레딧을 쓰는 MCP 도구를 호출하지 않는다. `generate_*`, `create_*`, `upscale_*`, `edit_*`처럼 무엇을 만들거나 바꾸는 도구는 테스트에서도 호출하지 않는다. 호출해도 되는 도구는 잔여 조회 도구뿐이다. 도구 목록에서 조회 전용인지 불분명한 도구는 호출하지 않고 보고서에 적는다.
2. 브라우저 쿠키를 읽거나, 웹 앱 화면을 긁어 오거나, 비공개 API를 호출하지 않는다. 공식 API와 공식 MCP 서버만 쓴다.
3. API 키, OAuth 토큰, 계정 이메일, 워크스페이스 이름을 커밋하지 않는다. 테스트용 기록 응답(fixture)에서는 개인 값을 지우고 수치를 바꾼다.
4. 요청받은 범위 밖의 기능을 만들지 않는다.
5. MCP 서버에서 호출하는 도구는 서비스마다 코드에 이름으로 고정한 조회 전용 도구뿐이다(Higgsfield `balance` · `transactions`, Runway `show_plans_and_credits`). 도구 이름을 입력으로 받아 호출하는 코드를 만들지 않는다(CD-V02 6절).
6. 새 공급자는 실제 계정의 응답으로 확인한 뒤에만 넣는다. 확인할 때 비용이 발생하는 API를 호출하지 않는다. 문서로만 확인한 서비스는 `docs/PROVIDERS.md`의 후보 표에 적는다.
7. 다른 앱의 로그인 파일을 읽는 방식, 사용자 정의 MCP 공급자(사용자가 서버 주소와 도구 이름을 입력하는 기능)는 만들지 않는다.
8. 확인 스크립트는 사용자의 실제 설정 · 키 · 로그인을 바꾸지 않는다. 임시 데이터 폴더(`CREDIT_DIAL_DATA_DIR`)에서 실행한다.

비밀 값은 저장소, 문서, 로그, 보고서에 넣지 않는다.

## 구조

| 경로 | 내용 |
|---|---|
| `src/core/` | 순수 함수(초기화일 계산 · 알림 판정 · 설정 정규화 · 카드 값 · 문자열 표). Electron에 기대지 않는다 |
| `src/providers/` | 공급자 모듈. 서비스 하나에 파일 하나. 등록 목록은 `index.ts` 한 곳 |
| `src/main/` | 메인 프로세스(조회 · 비밀 값 저장 · MCP OAuth · 트레이 · 창 · IPC) |
| `src/renderer/` | 패널과 설정 화면. 표시용 값만 받는다 |
| `tests/` | 단위 테스트와 기록 응답(`tests/fixtures/`) |
| `tools/probe/` | 실제 계정 조회 확인 스크립트 |
| `tools/ui-check/` | 임시 데이터 폴더로 앱을 띄워 버튼을 눌러 보는 확인 스크립트 |

- 조회와 비밀 값 처리는 메인 프로세스에서만 한다. 렌더러에는 키와 토큰을 넘기지 않는다.
- 키와 토큰은 Electron `safeStorage`로 암호화해 `%APPDATA%\credit-dial\secrets.json`에 둔다. 평문으로 저장하지 않는다.
- 공급자를 추가하는 방법은 `docs/PROVIDERS.md`에 있다.

## 확인 명령

| 명령 | 내용 |
|---|---|
| `npm test` | 단위 테스트 |
| `npm run typecheck` | 타입 검사 |
| `npm run lint` | 린트 |
| `npm run build` 뒤 `npx electron . --show` | 앱 실행(패널을 바로 연다) |
| `npm run dist` | 설치 파일과 휴대용 실행 파일(`release/`) |

"완료" · "통과"라고 쓰기 전에 위 명령을 실제로 실행하고 출력으로 확인한다. 화면 사진만으로 동작 확인을 통과 처리하지 않는다.

## 커밋 검토(GPT · Codex)

공통 기준은 memory 저장소 `90_logic.md` 운영 규칙 "커밋 검토(GPT · Codex)"다. 구현은 Claude Code, 커밋 검토는 Codex(GPT)가 한다.

1. 1회차 검토: 작업 지시서를 끝내 커밋 · 푸시한 뒤 `codex exec review --commit <해시> -o <임시 파일>`. 파일을 고치는 권한 옵션은 쓰지 않는다.
2. 지적마다 "고침 · 동의하지 않음 · 범위 밖" 가운데 하나로 판단하고 근거를 적는다. 고칠 때는 고치기 전 코드로 실패하는 테스트를 먼저 쓴다.
3. 고친 것을 커밋 · 푸시한다(`<작업 식별자> GPT 검토 1회차 고침`).
4. 2회차 검토: `codex exec -s read-only -o <임시 파일> -`에 지시문과 1회차 결과 원문을 표준 입력으로 넣는다.
5. 2회차에서 남았거나 새로 나온 지적은 한 번 더 판단해 고친다(`<작업 식별자> GPT 검토 2회차 고침`). 3회차는 없다. 남은 지적은 보고서의 결정 필요 사항에 올린다.
6. 결과는 `docs/reviews/<작업 식별자>_GPT검토.md`에 둔다. 지적 번호는 G1부터 작업을 넘어 이어서 쓴다.

Codex 규칙 파일은 `AGENTS.md`다.

## memory 저장소 공유

- 기기와 세션(Chat · Code) 사이에서 진행 상황을 공유하는 곳은 memory 저장소(GitHub `molpass/memory`)다. 이 저장소의 안내 문서는 memory `26_credit-dial.md`다.
- 상세 기준 문서는 이 저장소의 `PROGRESS.md` · `HANDOFF.md` · `docs/reports/`다. memory 저장소는 다른 기기와 세션이 처음 읽는 요약이다. 두 곳이 어긋나지 않게 한다.
- 작업을 시작할 때 memory 저장소를 풀하고 `02_recent.md`의 credit-dial 항목을 읽는다. `PROGRESS.md`와 다르면 그 차이를 보고서에 적는다.
- 작업 지시서 하나를 끝내고 보고서를 커밋 · 푸시했을 때, PM이 "중단"이라고 했을 때, 다른 기기로 옮기기 전에는 memory 저장소를 마감한다. 마감 절차는 memory 저장소 `.claude/commands/마감.md`를 기준으로 한다.
- 같은 기기에서 다른 Code 세션이 memory 저장소를 고치고 있을 수 있다. 고치기 직전에 풀하고 고친 직후에 푸시한다.
- 값(커밋 해시 · 테스트 수치)은 `PROGRESS.md`와 보고서에서 옮긴다. 기억으로 적지 않는다. 비밀 값은 memory 저장소에도 넣지 않는다.
