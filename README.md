# Credit Dial

A small Windows tray app that shows how many credits are left on your AI subscriptions and when they reset.

**Unofficial.** Credit Dial is not affiliated with, endorsed by, or supported by Higgsfield, Runway, ElevenLabs, Firecrawl or any other service. You sign in with your own account; keys and logins are stored on your computer only. The app calls read-only tools and APIs only.

![Panel](docs/images/panel.png)

*Sample values.*

## Features

- You choose the services to show, and their order. A service appears once it is turned on and has a key or a login.
- One card per service: plan, remaining amount, share of the monthly allowance left, days until the reset and its date, and the time of the last check.
- The monthly allowance and the reset date are filled in automatically where the service allows it. Each card says where its values come from: **service** (reported by the service), **observed** (the app saw the credits come back), **estimated** (computed from the billing period), **typed** (you entered it) or **default**. A value you type always wins.
- Runway: the big number and the bar are plan credits; purchased credits are shown on their own line. When the plan credits are 0 and purchased credits are left, the big number is the purchased credits and the line below reads "Plan 0 / 2,250".
- After the reset time, while the plan credits have not come back (below 90% of the allowance), the card says the grant has not come yet; grants can be about a day late. After 48 hours it asks you to check the reset date.
- Checks when you open the panel, when you press **Refresh**, every 30 minutes (configurable, can be turned off), and 30 seconds after Windows wakes from sleep.
- A temporary failure (network, time-out, server error) keeps the last values and the login, shows "Temporary error · trying again", and tries again after 1, 5 and 15 minutes.
- When a login is needed the card shows **Log in**, which opens the browser login directly, and Windows shows one notification.
- Windows notifications, once per billing cycle:
  - **Reset soon** — 3 days or less to the reset and 30% or more still unused. Not sent while the reset date is unknown.
  - **Plan credits used up** — Runway plan credits are 0 and purchased credits are now being spent.
  - **Running low** — 10% or less left. Not sent together with "plan credits used up".
- Once a day the app asks GitHub for the latest release. A newer version shows a link under the cards and in **Settings → About**, and one notification per version. Nothing is downloaded or installed. Turn it off in **Settings → General**. Apart from this check the app connects only to the services you chose.
- English and Korean. Light and dark themes follow Windows. No scroll bars: long lists are split into pages.
- Keys and tokens are encrypted with Windows DPAPI (Electron `safeStorage`) and never leave the main process.

## Supported services

| Service | How it connects | What the app calls (read-only) | Allowance | Reset date |
|---|---|---|---|---|
| Higgsfield | Official MCP server `mcp.higgsfield.ai`, browser login | Tools `balance` and `transactions` | From the newest "Subscription" credit grant | Grant time + cycle (30 days unless two regular grants show another gap) |
| Runway | Official MCP server `mcp.runwayml.com`, browser login | Tool `show_plans_and_credits` | Reported for your plan | Observed when plan credits come back; unknown until then |
| ElevenLabs | Official API, API key | `GET api.elevenlabs.io/v1/user/subscription` | Reported (includes rolled-over credits) | Reported |
| Firecrawl | Official API, API key | `GET api.firecrawl.dev/v2/team/credit-usage` | Reported (plan credits) | Estimated: monthly from the start of the billing period; replaced by an observed reset |

Only official APIs and official MCP servers are used. On an MCP server the app calls the tools named above and nothing else; their names are fixed in the code. It never calls a tool that generates or changes anything. Service names are shown as text; no logos are used.

### Not supported, and why

Usage limits of subscription chat and coding assistants (Claude, ChatGPT and Codex, Gemini, Grok, Suno and similar) are out of scope. They have no official API that a user's own key can query, so reading them means reading browser cookies, calling private endpoints, or opening the login files of other apps. Credit Dial does none of these, now or later. Other open-source projects cover that use, for example **Win-CodexBar** and **OpenUsage**.

Prepaid API balances (a dollar balance instead of a monthly allowance) are prepared in the code, but no such service is included yet: a service is added only after its response was checked with a real account. `docs/PROVIDERS.md` lists the candidates whose documentation was checked.

## Install

Windows 10 and 11 only.

1. Download a file from the [Releases](https://github.com/molpass/credit-dial/releases) page:
   - `CreditDial-Setup-<version>.exe` — installer.
   - `CreditDial-Portable-<version>.exe` — runs without installing.
2. Run it. The app is **not code-signed**, so Windows SmartScreen shows "Windows protected your PC". Click **More info**, then **Run anyway**.
3. A dial icon appears in the tray (it may be under the **^** overflow arrow). Click it to open the panel.

Upgrading from 0.1 or 0.2: quit the old app from the tray menu, then run the new installer. Your services, order, keys, logins and observed reset dates are kept.

## Set up

On the first start the **Services** list opens by itself. Later, open **Settings** from the panel or from the tray icon's right-click menu and choose **Services**.

1. Tick the services you use. Use ▲ ▼ to change the order of the cards.
2. Press **Set up** next to a service.
   - **Higgsfield, Runway** — press **Log in**. Your browser opens the service's own login page. Approve the connection; the browser shows "Login complete".
   - **ElevenLabs, Firecrawl** — press **Where to get a key**, create a key, paste it and press **Save key**. An ElevenLabs key needs the **User: Read** permission and nothing else, and starts with `sk_` (the key *ID* in the key list is not the key).
3. Leave **Monthly credits** and **A reset date** empty to use the automatic values. The text next to each field shows the value in use and its source. Type a value only to correct it.

Unticking a service asks whether its saved key or login should be deleted too.

## Limits

- Higgsfield: the allowance and reset time come from your transaction list. A grant counts as the subscription's when its name contains "Subscription"; other plans or languages may name it differently. The app reads the list back to the newest grant, up to 40 days back and 60 pages of 100 per try; a search cut short goes on from where it stopped at the next try, a day later. It runs beside the checks: the card shows the balance first, "Looking for the credit grant" meanwhile, and the allowance when the grant is found. A grant once found is kept after a new login. If nothing is found the card says "Monthly credits unknown" with a link to the service's settings, where you can type the values.
- Runway does not report the billing day. The reset date stays unknown until the app, while running, sees plan credits return to 90% or more of the allowance (two checks at most 48 hours apart), or until you type it. A date you type is taken as 00:00 UTC.
- Runway does not issue a refresh token. The login lasts about 30 days; after that the card says "Login required".
- Higgsfield renews its login with a refresh token that the server replaces at every renewal. If a renewal reaches the server but its answer is lost (sleep, a dropped network), sending the old token again ends the whole login. Version 0.3 retries such a renewal within seconds, renews one at a time and writes the new token before anything else; if the server still refuses, the card asks for a new login. The refresh token itself does not expire for years.
- Firecrawl: the monthly date on a yearly plan is an estimate based on Firecrawl's billing documentation. Buying credits can look like a reset to the observation.
- ElevenLabs rolls unused credits over (up to twice the monthly allowance), so its allowance includes them and its "reset soon" alert is off by default.
- No auto-update, no code signing, no macOS or Linux build.

## Where data is stored

`%APPDATA%\credit-dial\` — `settings.json` (settings), `state.json` (last values and what the app observed), `secrets.json` (keys and tokens, encrypted for your Windows account), `update.json` (the last version check), `diagnostics.log` (renewals and failed checks: time, service, result and error code only, no keys, tokens or e-mail addresses; at most 1 MB). **Settings → About → Open the diagnostic record folder** opens it. Deleting the folder resets the app.

## Build from source

```
npm install
npm test
npm run build
npx electron . --show      # run from source and open the panel
npm run dist               # installer and portable exe in release/
```

Adding another service: see [docs/PROVIDERS.md](docs/PROVIDERS.md).

## License

MIT

---

# 한국어

AI 서비스 구독의 잔여 크레딧과 초기화일을 보여 주는 윈도우 트레이 앱입니다.

소개 페이지: <https://zeolinex.com/lab-credit-dial/>

![패널](docs/images/panel-ko.png)

비공식 앱입니다. Higgsfield · Runway · ElevenLabs · Firecrawl을 비롯한 어느 서비스 회사와도 제휴 관계가 없습니다. 사용자는 자기 계정으로 로그인하고, 키와 로그인 정보는 사용자의 컴퓨터에만 저장됩니다. 앱은 조회 전용 도구와 API만 호출합니다.

## 기능

- 표시할 서비스와 카드 순서를 사용자가 정합니다. 사용으로 설정했고 키 또는 로그인이 준비된 서비스만 패널에 나옵니다.
- 서비스마다 카드 하나: 요금제, 잔여량, 월 제공량 대비 잔여 비율, 초기화까지 남은 일수와 날짜, 마지막 조회 시각.
- 월 제공량과 초기화일은 서비스가 허용하는 범위에서 자동으로 채웁니다. 카드에 값의 출처를 표시합니다: 서비스 제공 · 관측(앱이 크레딧이 다시 채워진 것을 확인함) · 추정(결제 기간에서 계산함) · 직접 입력 · 기본값. 직접 입력한 값이 항상 우선합니다.
- Runway는 큰 숫자와 막대가 요금제 크레딧 기준이고, 구매 크레딧은 따로 표시합니다. 요금제 크레딧이 0이고 구매 크레딧이 있으면 큰 숫자를 구매 크레딧으로 바꾸고, 그 아래 행에 "요금제 0 / 2,250"을 적습니다.
- 초기화 시각이 지났는데 요금제 크레딧이 다시 채워지지 않았으면(월 제공량의 90% 미만) 카드에 "아직 지급되지 않았습니다. 지급이 하루쯤 늦을 수 있습니다."를 표시합니다. 48시간이 지나도 채워지지 않으면 "초기화일을 확인해 주십시오"로 바꿉니다.
- 패널을 열 때, "새로 고침"을 누를 때, 30분마다(주기를 바꾸거나 끌 수 있습니다), 그리고 절전에서 깨어난 30초 뒤에 조회합니다.
- 일시적 오류(네트워크 · 시간 초과 · 서버 오류)가 나면 이전 값과 로그인을 그대로 두고 "일시적 오류 · 다시 시도 중"을 표시합니다. 1분 · 5분 · 15분 뒤에 다시 시도합니다.
- 로그인이 필요하면 카드에 "로그인" 버튼이 나오고 윈도우 알림을 한 번 보냅니다. 버튼을 누르면 설정 화면을 거치지 않고 브라우저 로그인으로 갑니다.
- 윈도우 알림(결제 주기마다 한 번): 초기화 임박(3일 이하 남았고 30% 이상 남음 · 초기화일을 모르면 보내지 않음) · 요금제 크레딧 소진(Runway) · 잔여 부족(10% 이하 · "요금제 크레딧 소진"과 함께 보내지 않음).
- 하루에 한 번 GitHub에 버전을 조회합니다. 끌 수 있습니다(설정 → 일반). 그 밖에 앱이 접속하는 곳은 사용자가 고른 서비스뿐입니다. 새 버전이 있으면 패널 아래와 설정 → 정보에 링크를 표시하고, 버전마다 알림을 한 번 보냅니다. 자동으로 내려받거나 설치하지 않습니다.
- 영어와 한국어. 밝은 테마와 어두운 테마는 윈도우 설정을 따릅니다. 스크롤 막대가 없고, 긴 목록은 페이지로 나눕니다.
- 키와 토큰은 윈도우 DPAPI(Electron `safeStorage`)로 암호화해 저장합니다.

버전 0.3에서 추가된 표시(카드에서 로그인 · 요금제 크레딧 0 · 지급 대기 · 일시적 오류)의 예시:

![버전 0.3의 새 표시](docs/images/panel-ko-v03.png)

## 지원 서비스

| 서비스 | 연결 방법 | 앱이 호출하는 것(조회 전용) | 월 제공량 | 초기화일 |
|---|---|---|---|---|
| Higgsfield | 공식 MCP 서버 `mcp.higgsfield.ai` · 브라우저 로그인 | 도구 `balance` · `transactions` | 가장 최근의 구독 크레딧 지급 기록 | 지급 시각 + 주기(지급 기록 2개의 간격이 정상 주기가 아니면 30일) |
| Runway | 공식 MCP 서버 `mcp.runwayml.com` · 브라우저 로그인 | 도구 `show_plans_and_credits` | 요금제의 월 제공량(서비스 제공) | 요금제 크레딧이 다시 채워지는 것을 관측 · 그 전에는 미상 |
| ElevenLabs | 공식 API · API 키 | `GET api.elevenlabs.io/v1/user/subscription` | 서비스 제공(이월분 포함) | 서비스 제공 |
| Firecrawl | 공식 API · API 키 | `GET api.firecrawl.dev/v2/team/credit-usage` | 서비스 제공(요금제 크레딧) | 추정: 결제 기간 시작일부터 매달 · 관측 값이 있으면 관측 값 |

공식 API와 공식 MCP 서버만 씁니다. MCP 서버에서는 위 표의 도구만 호출하고, 도구 이름은 코드에 고정돼 있습니다. 무엇을 만들거나 바꾸는 도구는 호출하지 않습니다. 서비스 이름은 글자로만 표시하고 로고는 쓰지 않습니다.

### 지원하지 않는 서비스와 이유

구독형 대화 · 코딩 서비스(Claude · ChatGPT와 Codex · Gemini · Grok · Suno 등)의 사용 한도는 범위 밖입니다. 사용자의 키로 조회할 수 있는 공식 API가 없어서, 읽으려면 브라우저 쿠키를 읽거나 비공개 API를 호출하거나 다른 앱의 로그인 파일을 열어야 합니다. Credit Dial은 지금도 앞으로도 이런 방식을 쓰지 않습니다. 그 용도에는 Win-CodexBar · OpenUsage 같은 다른 오픈소스가 있습니다.

선불 API 잔액(월 제공량이 아니라 금액 잔액)은 코드에 준비돼 있지만 아직 포함된 서비스가 없습니다. 실제 계정의 응답으로 확인한 서비스만 넣습니다. 문서로 확인한 후보는 `docs/PROVIDERS.md`에 있습니다.

## 설치

윈도우 10 · 11 전용입니다.

1. [Releases](https://github.com/molpass/credit-dial/releases)에서 `CreditDial-Setup-<버전>.exe`(설치 파일) 또는 `CreditDial-Portable-<버전>.exe`(설치 없이 실행)를 받습니다.
2. 실행합니다. 코드 서명이 없어 윈도우 SmartScreen이 "Windows의 PC 보호" 경고를 보여 줍니다. "추가 정보"를 누른 뒤 "실행"을 누릅니다.
3. 트레이에 다이얼 모양 아이콘이 생깁니다(숨겨진 아이콘 표시 "^" 안에 있을 수 있습니다). 아이콘을 누르면 패널이 열립니다.

버전 0.1 · 0.2에서 올릴 때: 트레이 메뉴에서 이전 앱을 끝낸 뒤 새 설치 파일을 실행합니다. 서비스 · 순서 · 키 · 로그인 · 관측한 초기화일은 그대로 유지됩니다.

## 설정

처음 실행하면 "서비스" 목록이 열립니다. 그 뒤에는 패널의 "설정" 또는 트레이 아이콘의 오른쪽 버튼 메뉴에서 "서비스"를 엽니다.

1. 쓰는 서비스를 선택합니다. ▲ ▼로 카드 순서를 바꿉니다.
2. 서비스 옆의 "설정"을 누릅니다.
   - Higgsfield · Runway: "로그인"을 누르면 브라우저에 해당 서비스의 로그인 화면이 열립니다. 승인하면 카드에 값이 나옵니다.
   - ElevenLabs · Firecrawl: "키 발급 페이지"에서 키를 만들어 붙여 넣고 "키 저장"을 누릅니다. ElevenLabs 키에는 "User: Read" 권한만 있으면 되고, 키는 `sk_`로 시작합니다(키 목록에 보이는 키 ID는 키가 아닙니다).
3. "월 제공량"과 "초기화 기준일"은 비워 두면 자동 값을 씁니다. 입력란 옆에 현재 쓰는 값과 출처가 나옵니다. 값이 틀릴 때만 입력합니다.

서비스 선택을 해제하면 저장된 키 또는 로그인 정보도 삭제할지 묻습니다.

## 한계

- Higgsfield: 월 제공량과 초기화 시각은 거래 내역에서 얻습니다. 이름에 "Subscription"이 들어간 지급 기록을 구독 지급으로 봅니다. 요금제나 언어에 따라 이름이 다를 수 있습니다. 가장 최근의 지급 기록까지 거슬러 찾습니다(40일 전까지 · 한 번에 최대 60회 조회 · 6,000건). 다 찾지 못하면 다음 시도(하루 뒤)에 멈춘 곳부터 이어서 찾습니다. 찾는 동안에도 카드에 잔여량을 먼저 표시하고 "지급 기록을 찾는 중"을 보여 줍니다. 한 번 찾은 지급 기록은 다시 로그인해도 유지합니다. 찾지 못하면 카드에 "월 제공량 미상"과 그 서비스의 설정으로 가는 링크가 나오고, 설정에서 값을 직접 입력할 수 있습니다.
- Runway는 결제 기준일을 알려 주지 않습니다. 앱이 실행 중일 때 요금제 크레딧이 월 제공량의 90% 이상으로 다시 채워지는 것을 확인하거나(두 조회의 간격 48시간 이하) 날짜를 직접 입력하기 전에는 초기화일이 미상입니다. 직접 입력한 날짜는 00:00 UTC로 계산합니다.
- Runway는 갱신 토큰을 주지 않아 약 30일마다 다시 로그인해야 합니다.
- Higgsfield는 갱신 토큰으로 로그인을 유지합니다. 서버는 갱신할 때마다 갱신 토큰을 새것으로 바꿉니다. 갱신 요청이 서버에 닿았는데 응답을 받지 못한 경우(절전 · 네트워크 끊김) 이전 토큰을 다시 보내면 로그인 전체가 무효가 됩니다. 버전 0.3은 이런 갱신을 몇 초 안에 다시 시도하고, 갱신을 한 번에 하나만 실행하며, 새 토큰을 다음 요청보다 먼저 저장합니다. 그래도 서버가 거부하면 카드에서 다시 로그인하라고 표시합니다. 갱신 토큰 자체의 수명은 몇 년입니다.
- Firecrawl 연간 요금제의 월 단위 날짜는 Firecrawl 결제 문서에 근거한 추정입니다. 크레딧을 구매하면 관측이 초기화로 잘못 볼 수 있습니다.
- ElevenLabs는 쓰지 않은 크레딧을 이월하므로(월 제공량의 2배까지) 제공량에 이월분이 포함되고 "초기화 임박" 알림이 기본으로 꺼져 있습니다.
- 자동 업데이트, 코드 서명, macOS · 리눅스 버전은 없습니다.

## 데이터 위치

`%APPDATA%\credit-dial\`에 설정(`settings.json`), 마지막 값과 관측 값(`state.json`), 암호화한 키와 토큰(`secrets.json`), 마지막 버전 조회(`update.json`), 진단 기록(`diagnostics.log`)을 둡니다. 진단 기록에는 갱신과 실패한 조회의 시각 · 서비스 · 결과 · 오류 코드만 적고, 키 · 토큰 · 이메일은 적지 않습니다(최대 1MB). 설정 → 정보 → "진단 기록 폴더 열기"로 엽니다. 이 폴더를 지우면 앱이 처음 상태로 돌아갑니다.
