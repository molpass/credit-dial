# HANDOFF — 빌드 · 배포 절차와 주의 사항

## 준비

- Node.js 22 이상, git. 윈도우 10 · 11.
- `npm install`

## 확인

```
npm test
npm run typecheck
npm run lint
```

세 명령 모두 실패 0이어야 커밋한다.

## 실행

```
npm run build
npx electron . --show
```

`--show`는 시작할 때 패널을 바로 연다. 붙이지 않으면 트레이 아이콘만 생긴다.

앱의 버튼을 눌러 보는 확인(스크립트가 앱을 직접 띄운다):

```
npm run build
node tools/ui-check/run.mjs <화면 사진을 둘 폴더>
node tools/ui-check/run.mjs <화면 사진을 둘 폴더> --real-copy
node tools/ui-check/screenshot.mjs docs/images/panel.png
node tools/ui-check/screenshot.mjs docs/images/panel-ko.png --ko
node tools/ui-check/screenshot.mjs docs/images/panel-ko-v03.png --ko --v03
```

- 스크립트는 환경 변수 `CREDIT_DIAL_DATA_DIR`로 임시 폴더를 데이터 폴더로 지정해 앱을 띄우고, 끝나면 그 프로세스를 끄고 임시 폴더를 지운다. 사용자의 실제 설정 · 키 · 로그인 파일에 쓰지 않고, 사용자가 실행 중인 앱과 창을 공유하지 않는다.
- 인수 없이 실행: 빈 폴더에서 처음 실행 화면, 서비스 선택, 키 입력(지어낸 문자열 · 서비스가 거부한다), 카드 순서 바꾸기, 서비스 빼기와 키 삭제, 탭 4개의 넘침 검사.
- `--real-copy`: 실제 데이터 폴더의 파일 4개(`settings.json` · `secrets.json` · `state.json` · `Local State`)를 임시 폴더에 복사해 실제 값으로 카드와 서비스별 설정 화면을 확인한다. 조회 전용 호출만 한다. 사본에서는 OAuth 토큰을 갱신하지 않는다(`CREDIT_DIAL_NO_TOKEN_REFRESH`). 접근 토큰이 만료된 서비스는 그 실행에서 "로그인 필요"로 나온다.
- `screenshot.mjs`: README용 화면 사진을 예시 값으로 만든다. `--ko`는 한국어, `--v03`은 버전 0.3에서 추가된 표시(카드에서 로그인 · 요금제 크레딧 0 · 지급 대기 · 일시적 오류)의 예시다.
- 로그인과 로그아웃은 스크립트로 확인하지 않는다(브라우저에서 사람이 승인해야 하고, 실제 로그인 정보를 바꾸기 때문이다). 트레이 아이콘 누르기와 알림 누르기도 사람이 눌러 확인한다.
## 배포 파일 만들기

```
npm run dist
```

- `release/CreditDial-Setup-<버전>.exe`(설치 파일)와 `release/CreditDial-Portable-<버전>.exe`(휴대용 실행 파일)가 생긴다.
- `release/`와 `dist/`는 커밋하지 않는다(`.gitignore`).
- 버전은 `package.json`의 `version`이다. 올릴 때 `src/main/mcpOAuth.ts`의 클라이언트 버전 문자열도 같이 본다.

## GitHub Release

1. 태그 `v<버전>`으로 초안(draft) Release를 만든다.
2. `release/`의 실행 파일 2개를 올린다.
3. 공개(publish)는 PM이 한다.

이 기기에는 `gh` CLI가 없다. git 자격 증명 관리자에 저장된 토큰으로 GitHub REST API를 호출해 만든다(토큰은 화면과 로그에 출력하지 않는다).

## 주의 사항

- 코드 서명이 없다. 받은 사람의 윈도우 SmartScreen이 경고를 보여 준다. README에 실행 방법이 있다.
- 사용자 데이터 폴더는 개발 실행 · 조사 스크립트 · 배포본이 모두 `%APPDATA%\credit-dial`을 쓴다. 개발 중에 로그아웃하거나 키를 지우면 설치한 앱에서도 지워진다. 개발 실행을 분리하려면 `CREDIT_DIAL_DATA_DIR`에 다른 폴더를 지정한다.
- 앱은 한 번에 하나만 실행된다(단일 인스턴스). 설치한 앱이 실행 중이면 같은 데이터 폴더를 쓰는 개발 실행은 바로 끝나고 설치한 앱의 패널이 열린다. `CREDIT_DIAL_DATA_DIR`을 지정한 실행은 따로 실행된다.
- 설정 파일 형식은 `schema: 2`다. 버전 0.3에서 `updateCheck`(기본값 켬)를 더했다. 형식 번호는 올리지 않았다. 0.2 파일에는 이 필드가 없고, 읽을 때 기본값으로 채운다. 버전 0.1 파일(`schema` 없음)은 읽을 때 서비스 4개의 사용 여부를 그대로 두고 `order`를 추가한다. 설정 파일이 없고 키 또는 로그인만 있는 기기(버전 0.1에서 저장을 누른 적이 없는 경우)는 키 또는 로그인이 있는 서비스를 사용으로 설정한다.
- 조회 기록에서 얻은 값(Higgsfield 지급 기록 · 관측한 초기화 시각)은 `state.json`의 `last.<서비스>.learned`에 있다. 버전 0.3.1부터 다시 로그인하거나 로그아웃해도 `learned` 전체(지급 기록 · 관측 값 · 멈춘 곳)를 남긴다. 지우는 경우는 서비스 목록에서 서비스를 빼면서 키 또는 로그인 정보도 삭제한 때뿐이다(`Engine.clearSecret(id, true)`). 다른 계정은 더 새 지급 기록 · 요금제 이름 변경 · 잔여가 월 제공량의 2배 초과로 알아내 다시 찾는다. 이 경우 감지한 시점에 `cycleUnsure`를 설정하고(카드 출처 행 끝 "확인 필요"), 새 지급 기록을 찾을 때만 해제한다. `cycleUnsure` 동안 알림은 저장된 월 제공량을 쓰지 않는다. 지급 기록에는 찾기를 시작할 때의 요금제(`cyclePlan`)를 함께 저장한다.
- Higgsfield 지급 기록 찾기(`searchCycle`)는 조회와 따로 백그라운드에서 실행한다. `transactions`의 `cursor`는 목록의 위치(정수)이고 `size`는 최대 100이다(CD-V031 사전 조사). 호출 1회는 약 1초이고 16회 연속 호출에서 제한(429)은 없었다. 한 번에 60회까지 부르고, 다 찾지 못하면 `learned.cycleResume`에 멈춘 곳을 두고 24시간 뒤에 이어서 찾는다. 앱 버전이 바뀌면(`learned.cycleVersion`) 찾지 못한 상태에서 바로 다시 찾는다.
- `safeStorage`의 동기 함수(`isEncryptionAvailable` · `encryptString` · `decryptString`)는 Electron 45에서 사용 중단 경고가 나온다. 동작은 한다. Electron을 올릴 때 비동기 함수로 바꿔야 한다.
- OAuth 리디렉션 주소는 `http://127.0.0.1:47823/callback`으로 고정돼 있다. 포트를 바꾸면 동적 클라이언트 등록을 다시 해야 하므로 사용자가 한 번 로그아웃하고 다시 로그인해야 한다. 다른 프로그램이 47823 포트를 쓰고 있으면 로그인이 실패한다.
- Runway는 갱신 토큰을 주지 않는다. 약 30일마다 다시 로그인해야 한다.
- Higgsfield 인증 서버(Clerk)는 갱신할 때마다 갱신 토큰을 교체하고, 이미 교체된 토큰을 받으면 로그인 전체를 철회한다(CD-V03 사전 조사 · 실험으로 확인). 그래서 갱신은 `McpSession.refresh()` 한 곳에서만 한다. SDK에는 접근 토큰만 넘기고(`StoredOAuthProvider`의 `query` 방식) SDK가 스스로 갱신하거나 토큰을 지우지 못하게 했다. 같은 데이터 폴더로 프로세스 두 개가 동시에 갱신하면 재사용이 된다. `tools/probe/run.cjs`는 실제 데이터 폴더를 쓰므로 설치한 앱이 실행 중일 때 실행하지 않는다. `tools/ui-check/run.mjs --real-copy`는 갱신하지 않는다(`CREDIT_DIAL_NO_TOKEN_REFRESH`).
- `secrets.json`은 임시 파일(`secrets.json.tmp`)에 쓴 뒤 이름을 바꿔 저장한다. 쓰는 도중 앱이 꺼져도 이전 파일이 남는다.
- 진단 기록은 `%APPDATA%\credit-dial\diagnostics.log`(한 줄에 사건 하나 · 최대 1MB · 넘으면 오래된 줄부터 버린다)다. 시각 · 서비스 · 사건(`refresh` · `query` · `login`) · 성공 여부 · 오류 종류 · 오류 코드만 적는다. `src/main/diagnostics.ts`의 `clean()`이 정해진 필드와 짧은 코드 외에는 버린다.
- 새 버전 확인은 `src/main/updates.ts`다. 하루에 한 번 `api.github.com/repos/molpass/credit-dial/releases/latest`를 인증 없이 조회한다(초안 · 사전 공개 제외). 마지막 조회와 알린 버전은 `update.json`에 있다. 설정 → 일반에서 끌 수 있다.
- 일시적 오류(네트워크 · 시간 초과 · HTTP 5xx · 429)는 1분 · 5분 · 15분 뒤 그 서비스만 다시 조회한다(`Engine.scheduleRetry`). 그 뒤는 자동 조회 주기를 따른다.
- "윈도우 시작 시 자동 실행"은 배포본에서만 등록한다. 개발 실행에서는 Electron 실행 파일이 등록되므로 등록하지 않는다. 휴대용 실행 파일은 실행할 때마다 임시 폴더에 풀리므로 자동 실행 등록이 다음 부팅에 동작하지 않을 수 있다(확인하지 못했다). 자동 실행을 쓰려면 설치 파일을 쓴다.
- ElevenLabs는 키가 아닌 값(예: 키 ID)을 보내면 HTTP 401이 아니라 400을 준다. 앱은 400 · 401 · 403을 "키 거부"로 표시한다.
- MCP 서버의 도구 이름(`balance` · `transactions` · `show_plans_and_credits`)이나 응답 형식이 바뀌면 카드에 "응답 형식이 바뀌었습니다"가 나온다. `tools/probe/run.cjs <서비스> --tools`로 도구 목록을 다시 확인한다. 조회 전용 도구만 호출한다.
- 테스트는 시간대를 `Asia/Seoul`로 고정한다(`vitest.config.mts`).
