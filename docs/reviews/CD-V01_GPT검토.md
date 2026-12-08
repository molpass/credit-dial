# CD-V01 GPT 검토

- 검토 담당: Codex(GPT) · 읽기 전용 · 규칙 파일 `AGENTS.md`
- Codex 버전: codex-cli 0.169.0
- 지적 번호는 이 저장소에서 G1부터 시작한다.
- 요약: 1회차 지적 10건 · 고침 10건. 2회차 확인 결과 해결 8건 · 해결 안 됨 2건, 새 지적 4건. 2회차에서 고침 5건(G10 · G11 ~ G14) · 동의하지 않음 1건(G1의 남은 부분). 미해결 1건(G1의 남은 부분 · 결정 필요 사항).

## 지적 표

| 번호 | 회차 | 내용 | Code 판단 | 근거 | 고친 커밋 | 테스트 | 2회차 확인 |
|---|---|---|---|---|---|---|---|
| G1 | 1 | Runway 기본 월 제공량 2,250이 응답의 요금제 제공량보다 우선한다 | 고침 | `effectiveLimit`가 설정 값을 먼저 썼고 기본값이 설정에 저장돼 있었다. Standard(625) 응답이 2,250으로 계산됨을 테스트로 확인 | e2bf4c2 | `cards.test.ts` "uses the allowance Runway reports for another plan when the user typed none" · "falls back to the Runway Pro allowance only when the response has none" | 해결 안 됨(이전 버전이 저장한 2,250이 남은 설정). Code 판단: 동의하지 않음 · 아래 참고 |
| G2 | 1 | 조사 스크립트의 `--call`이 아무 도구나 호출할 수 있다 | 고침 | 인수가 검증 없이 `callTool`로 갔다. 공급자 자신의 조회만 실행하는 `--balance`로 바꿈 | e2bf4c2 | 단위 테스트 없음 · `runway --balance` 실행 출력으로 확인(호출 도구 `show_plans_and_credits` 하나) | 해결 |
| G3 | 1 | 조회가 진행 중일 때 키를 저장하면 그 공급자를 다시 조회하지 않는다 | 고침 | `refreshAll`이 진행 중인 작업만 돌려줬다 | e2bf4c2 | `engine.test.ts` "queries the provider again when a refresh was already running" | 해결 |
| G4 | 1 | 키를 바꿔도 이전 계정의 값과 알림 전송 기록이 남는다 | 고침 | `setApiKey`가 키만 바꿨다 | e2bf4c2 | `engine.test.ts` "forgets the values and the sent alerts of the previous account" | 해결 |
| G5 | 1 | 초기화일을 모르면 주기 값이 늘 0이라 같은 알림이 다시 나오지 않는다 | 고침 | 지적대로다 | e2bf4c2 | `alerts.test.ts` "sends again without a known reset time once the balance has recovered" | 해결 |
| G6 | 1 | 알림 기준 비교에서 부동소수점 오차로 경계값이 빠진다 | 고침 | `0.29 * 100`이 28.999…임을 테스트로 확인 | e2bf4c2 | `alerts.test.ts` "fires reset soon at exactly 29%" · "fires low at exactly 7%" | 해결(고친 방식의 새 문제는 G11) |
| G7 | 1 | "오늘 초기화"를 남은 시간으로 판단한다 | 고침 | 12시간 미만이면 오늘로 표시했다 | e2bf4c2 | `format.test.ts` "resetLabel compares calendar dates, not hours" 4개 | 해결 |
| G8 | 1 | 월 제공량이 없으면 알려진 초기화일도 표시하지 않는다 | 고침 | 지적대로다 | e2bf4c2 | `format.test.ts` "footerKind" 3개 | 해결 |
| G9 | 1 | 페이지를 넘길 때 창 높이를 다시 맞추지 않는다 | 고침 | 다음 · 이전 버튼이 `draw()`만 불렀다 | e2bf4c2 | 단위 테스트 없음(DOM 측정) · `tools/ui-check/run.mjs` 넘침 검사 통과. 카드가 여러 페이지로 나뉘는 화면은 실제로 확인하지 못함 | 해결 |
| G10 | 1 | 로그인 확인 스크립트가 카드의 잔여 값을 확인하지 않는다 | 고침 | 오류 요소가 없기만 하면 통과했다 | e2bf4c2 · cd7af9a | 스크립트 자체가 검사 도구다 | 해결 안 됨(30초 시간 초과가 통과로 처리됨) → cd7af9a에서 고침 · 확인 안 함 |
| G11 | 2 | 반올림 때문에 기준에 도달하기 전에 알림을 보낸다(7.004%를 7% 이하로 처리) | 고침 | G6을 고친 방식의 문제다. 원래 비율을 기준과 직접 비교(오차 1e-9) | cd7af9a | `alerts.test.ts` "values just outside a threshold" 3개 | 확인 안 함 |
| G12 | 2 | 같은 키를 다시 저장하거나 이미 로그인된 상태에서 로그인을 누르면 같은 주기의 알림이 반복된다 | 고침 | G4를 고치면서 생긴 문제다. 같은 키 · 같은 토큰이면 값과 전송 기록을 유지 | cd7af9a | `engine.test.ts` "keeps the values and the sent alerts when the same key is saved again" · 로그인 경로는 단위 테스트 없음 | 확인 안 함 |
| G13 | 2 | 초기화일을 모르는 계정에서 알림 스위치를 껐다 켜면 잔액이 그대로여도 다시 알린다 | 고침 | G5를 고친 방식의 문제다. 스위치와 조건을 나누고, 조건이 끝난 것이 확인될 때만 전송 기록을 지움 | cd7af9a | `alerts.test.ts` "unknown reset time and the alert switch" 3개 | 확인 안 함 |
| G14 | 2 | 작은 화면에서 대상 카드가 2쪽에 있으면 로그인 확인 스크립트가 카드를 찾지 못한다 | 고침 | 스크립트가 페이지를 이동하지 않았다 | cd7af9a | 스크립트 자체가 검사 도구다 · 카드가 여러 페이지로 나뉘는 화면에서는 실행해 보지 못함 | 확인 안 함 |

### G1의 남은 부분(동의하지 않음)

Codex 지적: 커밋 8e4fe11의 코드로 설정을 저장한 사용자는 `settings.json`에 2,250이 남아 있어 여전히 그 값이 우선한다.

Code 판단: 고치지 않는다. 8e4fe11은 공개된 적이 없는 개발 중 커밋이고, 그 코드로 설정을 저장한 곳은 이 작업 기기 하나다. 이 작업 기기의 계정은 Pro(2,250)라 값이 같다. 첫 공개 버전(0.1.0 · 커밋 cd7af9a)은 기본값을 설정에 저장하지 않는다. 저장된 2,250을 자동으로 지우면 사용자가 직접 2,250을 입력한 경우와 구분할 수 없다.

## 1회차

- 대상 커밋: 8e4fe11
- 실행: 2026-12-09 03:11:57 ~ 03:13:04(1분 7초)
- 명령: `codex exec review --commit 8e4fe11 -o <임시 파일>`

### 결과 원문

Runway 기본 설정은 서비스가 보고한 제공량을 덮어써 잔여율과 알림을 틀리게 만들고, 진단 명령은 조회 전용 MCP 도구 제한을 적용하지 않습니다. 인증 변경 후 갱신과 결제 주기별 알림에도 누락되는 경우가 있습니다.

Full review comments:

- [P1] Runway가 보고한 월 제공량을 기본값으로 사용하세요 — C:/Users/zeone/work/credit-dial/src/providers/runway.ts:47-47
  심각도: 높음. 첫 실행 시 `defaultProviderSettings`가 2,250을 사용자 설정에 넣고, `effectiveLimit`는 이 값을 응답의 `creditsPerMonth`보다 우선합니다. 따라서 월 625크레딧인 Standard 계정에서 100크레딧이 남으면 실제 잔여율은 16%인데 약 4%로 표시되고 기본 부족 알림까지 발송됩니다. 사용자가 명시적으로 재정의하지 않았다면 현재 요금제의 응답 값을 사용하고, 고정 기본값은 응답에도 제공량이 없을 때만 적용하세요. [AGENTS.md:23–24](AGENTS.md#L23-L24)

- [P1] 진단 도구에서도 공급자별 잔여 조회 도구만 호출하세요 — C:/Users/zeone/work/credit-dial/tools/probe/run.cjs:67-70
  심각도: 높음. `--call` 인수가 검증 없이 `session.callTool`로 전달되므로, 진단 명령에서 잔여 조회가 아닌 도구 이름을 지정해도 실제 계정의 OAuth 토큰으로 호출됩니다. 주석의 주의 문구는 호출을 막지 않습니다. 공급자에 등록된 잔여 조회 도구만 허용하거나 진단 명령도 공급자의 `fetchRaw`를 사용하도록 하세요. [AGENTS.md:21](AGENTS.md#L21)

- [P2] 인증이나 설정이 바뀌면 진행 중인 조회 뒤에 다시 조회하세요 — C:/Users/zeone/work/credit-dial/src/main/engine.ts:112-116
  심각도: 보통. 한 공급자의 응답을 기다리는 동안 다른 공급자의 API 키를 저장하면, 저장 직후의 `refreshAll()`은 기존 작업만 반환합니다. 그 공급자가 이미 `noKey`로 조회를 마쳤다면 저장에 성공해도 카드는 계속 키가 없다고 표시되고, 새로 활성화한 공급자도 기존 `active` 목록에 없어 조회되지 않습니다. 설정·인증 변경 요청은 일반 새로 고침과 구분해 현재 작업이 끝난 뒤 변경된 공급자를 다시 조회하세요.

- [P2] 계정을 교체할 때 이전 계정의 캐시와 알림 기록을 지우세요 — C:/Users/zeone/work/credit-dial/src/main/engine.ts:90-94
  심각도: 보통. `setApiKey`는 키만 교체하므로 다른 계정의 키를 넣은 뒤 첫 조회가 실패하면 이전 계정 잔액이 새 계정 카드에 남습니다. 조회가 성공해도 `sent`는 공급자 ID로만 구분하므로 초기화 시각이 같은 두 계정 중 첫 계정에서 보낸 알림이 두 번째 계정에서는 생략됩니다. 키 교체 시 해당 공급자의 잔액과 알림 기록을 함께 무효화하고, 로그아웃 시에도 알림 기록을 제거하세요. [AGENTS.md:23](AGENTS.md#L23)

- [P2] 초기화일을 모르는 계정의 부족 알림을 다시 활성화하세요 — C:/Users/zeone/work/credit-dial/src/core/alerts.ts:56-61
  심각도: 보통. 초기화일을 입력하지 않은 Runway 계정은 모든 결제 주기의 식별자가 `0`입니다. 한 번 부족 알림을 받으면 다음 달에 크레딧이 충전됐다가 다시 부족해져도 저장된 `0`과 일치해 영구적으로 알림이 생략됩니다. 초기화일을 모를 때는 잔액이 정상 범위로 회복된 것을 확인한 뒤 같은 알림을 다시 보낼 수 있도록 하세요. [AGENTS.md:23](AGENTS.md#L23)

- [P2] 알림 임계값에서 부동소수점 오차로 등호가 빠지지 않게 하세요 — C:/Users/zeone/work/credit-dial/src/core/alerts.ts:29-29
  심각도: 보통. 초기화 임박 기준을 29%로 설정하고 100크레딧 중 29가 남으면 JavaScript에서 `0.29 * 100`은 `28.999999999999996`이므로 알림을 보내지 않습니다. 반대로 부족 기준이 7%일 때 `0.07 * 100`은 7보다 커서 부족 알림이 빠집니다. 두 조건 모두 백분율을 비율로 변환해 비교하고 이 경계값들을 테스트하세요. [AGENTS.md:23](AGENTS.md#L23)

- [P2] ‘오늘 초기화’는 남은 시간이 아닌 현지 날짜로 판단하세요 — C:/Users/zeone/work/credit-dial/src/renderer/panel.ts:32-32
  심각도: 보통. 오후 11시에 다음 날 자정 초기화를 조회하면 12시간 미만이라는 이유로 ‘오늘’이라고 표시하고, 오전 1시에 같은 날 오후 11시 초기화를 조회하면 ‘1일 후’라고 표시합니다. 실패한 조회 뒤에 남은 과거 초기화일도 모두 ‘오늘’이 됩니다. 표시하는 날짜와 같은 시간대의 달력 날짜를 비교하고, 지난 초기화 시각은 별도로 처리하세요. [AGENTS.md:23](AGENTS.md#L23)

- [P2] 월 제공량이 없어도 알려진 초기화일은 표시하세요 — C:/Users/zeone/work/credit-dial/src/renderer/panel.ts:95-95
  심각도: 보통. Higgsfield에서 초기화일만 입력하거나 Firecrawl이 `billingPeriodEnd`를 제공하지만 `planCredits`가 0인 경우, 카드에는 유효한 `resetAt`이 있는데도 제공량 미상 문구만 나옵니다. 월 제공량은 잔여율 계산에만 필요하므로 초기화일 표시는 `limit`과 독립적으로 결정하세요.

- [P2] 페이지를 넘길 때 새 카드 높이에 맞춰 패널을 조절하세요 — C:/Users/zeone/work/credit-dial/src/renderer/panel.ts:148-150
  심각도: 보통. 작은 화면에서 첫 페이지 카드에 잔액이 없어 높이가 낮고 다음 페이지에는 잔액·그래프가 있으면, 다음 버튼은 `draw()`만 호출해 창 높이가 첫 페이지 크기에 머뭅니다. 본문 스크롤도 막혀 있어 아래쪽 카드나 탐색 버튼이 잘립니다. 페이지를 바꿀 때 현재 페이지의 실제 높이로 맞춤 계산과 `resize`를 수행하고, 이때 페이지 번호를 첫 페이지로 되돌리지 않도록 하세요.

- [P2] 로그인 UI 테스트에서 해당 카드의 잔액을 직접 확인하세요 — C:/Users/zeone/work/credit-dial/tools/ui-check/auth.mjs:49-51
  심각도: 보통. 로그인 후 검사는 토큰이 저장되고 오류 요소가 없기만 하면 통과합니다. 대상 카드가 화면에 없거나 조회가 진행 중이라 잔액이 아직 없는 경우에도 `hasError()`는 거짓입니다. 반대로 로그아웃 검사에서는 네트워크 오류도 로그인 요구로 인정합니다. 대상 카드가 나타나 조회를 마칠 때까지 기다린 뒤, 로그아웃 시에는 로그인 요구 상태를, 로그인 시에는 실제 잔액 요소를 확인하세요. [AGENTS.md:26](AGENTS.md#L26)

## 2회차

- 대상 커밋: e2bf4c2(1회차 고침)
- 실행: 2026-12-09 03:19:17 ~ 03:20:44(1분 27초)
- 명령: `codex exec -s read-only -o <임시 파일> -`에 지시문(AGENTS.md 2회차 검토 규칙 · `git show e2bf4c2` · 파일을 고치지 않음 · 1회차 지적마다 해결 여부와 근거를 먼저 쓰고 새 문제를 씀)과 1회차 결과 원문을 표준 입력으로 넣었다.
- 2회차 고침 커밋: cd7af9a. 2회차 고침은 Codex에게 다시 보내지 않고 테스트로 확인했다(고치기 전 실패 6개 → 고친 뒤 93개 모두 통과).

### 결과 원문

## 1회차 지적 재검토

| 지적 | 판정 | 근거 |
|---|---|---|
| G1 Runway 월 제공량 | **해결 안 됨** | 새 설정에서는 Standard 계정의 잔여 100, 제공량 625를 16%로 계산합니다. 그러나 구버전에서 다른 설정을 저장하면서 기본값 2,250도 함께 저장한 사용자는 여전히 영향을 받습니다. 설정을 읽을 때 양수인 2,250을 수동 입력값으로 간주하므로 약 4.4%로 계산하고 기본 부족 알림을 보냅니다. 기존 설정에서 자동으로 채워진 값인지 확인할 수 없는 경우, 사용자가 서비스 제공량을 사용할지 선택할 수 있도록 이행 처리가 필요합니다. [settings.ts 67–70행](C:/Users/zeone/work/credit-dial/src/core/settings.ts:67) · [cards.ts 17–19행](C:/Users/zeone/work/credit-dial/src/core/cards.ts:17) |
| G2 진단 도구의 MCP 호출 제한 | **해결** | `--call`로 받은 이름을 실행하는 경로가 없어졌습니다. `--balance`는 선택한 공급자의 `fetchRaw`를 호출하며, Higgsfield는 `balance`, Runway는 `show_plans_and_credits`로 도구 이름을 고정합니다. [run.cjs 62–73행](C:/Users/zeone/work/credit-dial/tools/probe/run.cjs:62) · [higgsfield.ts 25행](C:/Users/zeone/work/credit-dial/src/providers/higgsfield.ts:25) · [runway.ts 52행](C:/Users/zeone/work/credit-dial/src/providers/runway.ts:52) |
| G3 인증·설정 변경 뒤 재조회 | **해결** | Firecrawl 응답을 기다리는 동안 이미 `noKey`로 끝난 ElevenLabs의 키를 저장하면 `refreshAll(true)`가 후속 조회를 예약합니다. 후속 조회는 활성 공급자 목록도 다시 구하므로 그 사이 활성화한 공급자가 포함됩니다. [main.ts 194–213행](C:/Users/zeone/work/credit-dial/src/main/main.ts:194) · [engine.ts 128–148행](C:/Users/zeone/work/credit-dial/src/main/engine.ts:128) |
| G4 계정 교체 시 캐시·알림 기록 | **해결** | 키 교체, 로그인 성공, 로그아웃 때 해당 공급자의 상태와 알림 기록을 지우고 저장합니다. 교체 전에 시작한 조회가 늦게 성공해도 이전 상태 객체의 응답을 버립니다. 따라서 새 계정의 첫 조회가 실패해도 이전 잔액이 되살아나지 않습니다. [engine.ts 94–120행](C:/Users/zeone/work/credit-dial/src/main/engine.ts:94) · [engine.ts 171–177행](C:/Users/zeone/work/credit-dial/src/main/engine.ts:171) |
| G5 초기화일 미상 계정의 부족 알림 | **해결** | 초기화일 없이 잔여율이 5% → 90% → 5%가 되면 90% 조회에서 전송 기록을 지우고 마지막 5%에서 다시 알립니다. 이 순서와 알려진 주기에서의 중복 억제를 각각 검사하는 테스트가 있습니다. [alerts.ts 60–73행](C:/Users/zeone/work/credit-dial/src/core/alerts.ts:60) · [alerts.test.ts 120–132행](C:/Users/zeone/work/credit-dial/tests/alerts.test.ts:120) |
| G6 알림 임계값의 등호 | **해결** | 해당 커밋의 `activeAlerts`를 직접 실행해 정확히 29%에서 초기화 임박 알림, 정확히 7%에서 부족 알림이 반환되는 것을 확인했습니다. 다만 새 반올림 방식은 경계 바깥의 값까지 포함합니다. [alerts.ts 25–45행](C:/Users/zeone/work/credit-dial/src/core/alerts.ts:25) |
| G7 ‘오늘 초기화’ 판정 | **해결** | 현지 연·월·일을 비교하므로 23시에서 다음 날 0시는 ‘1일 후’, 1시에서 같은 날 23시는 ‘오늘’입니다. 이미 지난 시각에는 날짜만 표시합니다. [format.ts 11–18행](C:/Users/zeone/work/credit-dial/src/renderer/format.ts:11) · [panel.ts 25–34행](C:/Users/zeone/work/credit-dial/src/renderer/panel.ts:25) |
| G8 제공량 미상일 때 초기화일 표시 | **해결** | 조회된 잔액과 `resetAt`이 있으면 `limit`이 없어도 초기화일을 표시합니다. 잔액이 0인 경우도 `undefined`와 구분합니다. [format.ts 22–25행](C:/Users/zeone/work/credit-dial/src/renderer/format.ts:22) · [panel.ts 95–99행](C:/Users/zeone/work/credit-dial/src/renderer/panel.ts:95) |
| G9 페이지 전환 시 패널 높이 | **해결** | 페이지 크기를 정할 때 모든 페이지의 높이를 측정합니다. 이전·다음 버튼은 이동한 페이지를 그린 뒤 실제 높이로 `resize`를 호출합니다. 카드 갱신으로 다시 측정할 때도 기존 페이지 번호를 복원합니다. [panel.ts 124–150행](C:/Users/zeone/work/credit-dial/src/renderer/panel.ts:124) · [panel.ts 163–170행](C:/Users/zeone/work/credit-dial/src/renderer/panel.ts:163) |
| G10 로그인 UI 테스트 | **해결 안 됨** | 대상 카드의 잔액과 정확한 로그인 요구 문구를 검사하므로 카드 부재나 네트워크 오류가 성공으로 처리되던 경로는 막혔습니다. 그러나 `settledCard()`는 30초가 지나면 조회 중인 카드도 그대로 반환합니다. 로그인 직후 자동 조회로 잔액이 생긴 다음 테스트가 누른 새로 고침이 지연되면, 이전 잔액이 남아 있어 조회 중에도 통과합니다. 시간 초과는 실패로 처리해야 합니다. [auth.mjs 47–54행](C:/Users/zeone/work/credit-dial/tools/ui-check/auth.mjs:47) · [auth.mjs 74–76행](C:/Users/zeone/work/credit-dial/tools/ui-check/auth.mjs:74) |

## 새로 찾은 문제

1. **보통 · 반올림 때문에 임계값에 도달하기 전에 알림을 보냅니다.** 해당 커밋의 함수에 잔여율 7.004%를 넣으면 부족 기준 7%에서 `low`가 반환됐습니다. 28.996%에서도 초기화 임박 기준 29%를 충족한 것으로 처리됐습니다. 이때 전송 기록까지 남아 실제 경계에 도달했을 때 알림이 생략됩니다. 원래 비율을 `lowPercent / 100`, `resetMinPercent / 100`과 직접 비교하고 경계 바로 바깥의 두 입력도 테스트하세요. [alerts.ts 25행](C:/Users/zeone/work/credit-dial/src/core/alerts.ts:25)

2. **보통 · 같은 인증 정보를 다시 저장하면 같은 주기의 알림이 반복됩니다.** 부족 알림을 받은 뒤 같은 API 키를 다시 저장하면 `forget()`이 잔액과 전송 기록을 지워 다음 조회에서 같은 알림을 보냅니다. OAuth도 기존 토큰으로 연결에 성공하면 로그인 함수가 그대로 반환하므로, 이미 로그인된 계정에서 로그인 버튼을 다시 눌러도 같은 문제가 생깁니다. 동일한 키를 다시 저장했거나 기존 OAuth 세션을 재사용한 경우에는 기록을 유지하세요. [engine.ts 94–95행](C:/Users/zeone/work/credit-dial/src/main/engine.ts:94) · [engine.ts 108–109행](C:/Users/zeone/work/credit-dial/src/main/engine.ts:108) · [mcpOAuth.ts 267–268행](C:/Users/zeone/work/credit-dial/src/main/mcpOAuth.ts:267)

3. **보통 · 초기화일 미상 계정은 잔액이 회복되지 않아도 부족 알림이 다시 활성화됩니다.** 잔여율을 5%로 고정하고 부족 알림을 켬 → 끔 → 켬으로 바꿔 실행하니 첫 번째와 세 번째 조회에서 모두 `low`가 반환됐습니다. 알림을 끄면 `activeAlerts`에서 `low`가 빠지고 그 사실만으로 전송 기록을 삭제하기 때문입니다. 부족 알림의 전송 기록은 유효한 잔여율이 부족 기준을 초과한 조회에서 지우세요. [alerts.ts 63–67행](C:/Users/zeone/work/credit-dial/src/core/alerts.ts:63)

4. **낮음 · 작은 화면에서 로그인 UI 테스트가 정상 계정을 실패로 판정합니다.** 대상 카드가 두 번째 페이지에 있으면 `cardState()`는 현재 페이지에서만 카드를 찾습니다. `settledCard()`는 페이지를 이동하지 않아 정상적으로 조회된 잔액도 30초 동안 찾지 못합니다. 테스트가 대상 공급자의 페이지로 이동한 뒤 카드 상태를 검사하도록 하세요. [auth.mjs 34–37행](C:/Users/zeone/work/credit-dial/tools/ui-check/auth.mjs:34) · [auth.mjs 47–54행](C:/Users/zeone/work/credit-dial/tools/ui-check/auth.mjs:47)

`git show e2bf4c2`와 해당 커밋의 소스를 기준으로 검토했습니다. 알림 경계값과 설정 전환 사례는 메모리에서 직접 실행했습니다. 전체 테스트와 Electron UI는 실행하지 않았습니다.
