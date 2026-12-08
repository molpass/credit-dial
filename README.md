# Credit Dial

A small Windows tray app that shows how many credits are left on your AI subscriptions and when they reset.

It is an unofficial tool. It is not affiliated with, endorsed by, or supported by Higgsfield, Runway, ElevenLabs or Firecrawl.

![Panel](docs/images/panel.png)

*Sample values.*

## Features

- One card per service: plan, remaining amount, share of the monthly allowance left, days until the reset and its date, and the time of the last check.
- Runway plan credits and purchased credits are shown separately.
- Checks when you open the panel, when you press **Refresh**, and every 30 minutes (configurable, can be turned off).
- Windows notifications, once per billing cycle:
  - **Reset soon** — 3 days or less to the reset and 30% or more still unused.
  - **Plan credits used up** — Runway plan credits are 0 and purchased credits are now being spent.
  - **Running low** — 10% or less left.
- English and Korean. Light and dark themes follow Windows.
- Keys and tokens are encrypted with Windows DPAPI (Electron `safeStorage`) and never leave the main process.

## Supported services

| Service | How it connects | Reported by the service | You type in |
|---|---|---|---|
| Higgsfield | Official MCP server, browser login | Remaining credits, plan | Monthly allowance, reset date, cycle |
| Runway | Official MCP server, browser login | Plan and purchased credits, plan, monthly allowance of the plan | Reset date (allowance can be overridden) |
| ElevenLabs | Official API, API key | Remaining characters, allowance, reset time | Nothing |
| Firecrawl | Official API, API key | Remaining credits, plan credits, end of billing period | Nothing |

Only official APIs and official MCP servers are used. The app calls one read-only balance tool per MCP server and never calls a tool that generates anything.

## Install

Windows 10 and 11 only.

1. Download a file from the [Releases](https://github.com/molpass/credit-dial/releases) page:
   - `CreditDial-Setup-<version>.exe` — installer.
   - `CreditDial-Portable-<version>.exe` — runs without installing.
2. Run it. The app is **not code-signed**, so Windows SmartScreen shows "Windows protected your PC". Click **More info**, then **Run anyway**.
3. A dial icon appears in the tray (it may be under the **^** overflow arrow). Click it to open the panel.

## Set up

Open **Settings** from the panel or from the tray icon's right-click menu. Each service has its own tab.

**Higgsfield, Runway**

1. Press **Log in**. Your browser opens the service's own login page.
2. Approve the connection. The browser shows "Login complete" and the card fills in.
3. Type in what the service does not report:
   - Higgsfield: monthly allowance, a past or future reset date, and the cycle. Annual Higgsfield plans reset every 30 days, not on the same day each month.
   - Runway: a reset date (the day your plan started). The allowance defaults to the one Runway reports for your plan.

**ElevenLabs, Firecrawl**

1. Press **Where to get a key** to open the service's API-key page and create a key. For ElevenLabs the key needs the **User: Read** permission and nothing else; without it the card says the key was rejected.
2. Paste it into the field and press **Save key**. An ElevenLabs key starts with `sk_`; the key *ID* shown in the key list is not the key.

## Limits

- Higgsfield and Runway do not report the reset date, and Higgsfield does not report the monthly allowance. Until you type them in, the card shows the remaining amount only and no "reset soon" alert can fire.
- Runway does not issue a refresh token. The login lasts about 30 days; after that the card says "Login required".
- Runway publishes the reset day but not the time. The app assumes 00:00 UTC.
- ElevenLabs rolls unused credits over (up to twice the monthly allowance), so its "reset soon" alert is off by default.
- On an annual Firecrawl plan the API reports the end of the yearly billing period, so the card shows that date.
- No auto-update, no code signing, no macOS or Linux build.

## Where data is stored

`%APPDATA%\credit-dial\` — `settings.json` (settings), `state.json` (last values), `secrets.json` (keys and tokens, encrypted for your Windows account). Deleting the folder resets the app.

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

AI 서비스 구독의 잔여 크레딧과 초기화일을 보여 주는 윈도우 트레이 앱입니다. 비공식 도구이며 Higgsfield · Runway · ElevenLabs · Firecrawl과 제휴 관계가 없습니다.

## 기능

- 서비스마다 카드 하나: 요금제, 잔여량, 월 제공량 대비 잔여 비율, 초기화까지 남은 일수와 날짜, 마지막 조회 시각.
- Runway는 요금제 크레딧과 구매 크레딧을 따로 표시합니다.
- 패널을 열 때, "새로 고침"을 누를 때, 그리고 30분마다 조회합니다(주기를 바꾸거나 끌 수 있습니다).
- 윈도우 알림(결제 주기마다 한 번): 초기화 임박(3일 이하 남았고 30% 이상 남음) · 요금제 크레딧 소진(Runway) · 잔여 부족(10% 이하).
- 영어와 한국어. 밝은 테마와 어두운 테마는 윈도우 설정을 따릅니다.
- 키와 토큰은 윈도우 DPAPI(Electron `safeStorage`)로 암호화해 저장합니다.

## 지원 서비스

| 서비스 | 연결 방법 | 서비스가 알려 주는 값 | 직접 입력하는 값 |
|---|---|---|---|
| Higgsfield | 공식 MCP 서버 · 브라우저 로그인 | 잔여 크레딧 · 요금제 | 월 제공량 · 초기화 기준일 · 주기 |
| Runway | 공식 MCP 서버 · 브라우저 로그인 | 요금제 크레딧 · 구매 크레딧 · 요금제 · 요금제의 월 제공량 | 초기화 기준일(월 제공량은 바꿔 적을 수 있음) |
| ElevenLabs | 공식 API · API 키 | 잔여 글자 수 · 제공량 · 초기화 시각 | 없음 |
| Firecrawl | 공식 API · API 키 | 잔여 크레딧 · 요금제 크레딧 · 결제 기간의 끝 | 없음 |

## 설치

윈도우 10 · 11 전용입니다.

1. [Releases](https://github.com/molpass/credit-dial/releases)에서 `CreditDial-Setup-<버전>.exe`(설치 파일) 또는 `CreditDial-Portable-<버전>.exe`(설치 없이 실행)를 받습니다.
2. 실행합니다. 코드 서명이 없어 윈도우 SmartScreen이 "Windows의 PC 보호" 경고를 보여 줍니다. "추가 정보"를 누른 뒤 "실행"을 누릅니다.
3. 트레이에 다이얼 모양 아이콘이 생깁니다(숨겨진 아이콘 표시 "^" 안에 있을 수 있습니다). 아이콘을 누르면 패널이 열립니다.

## 설정

패널의 "설정" 또는 트레이 아이콘의 오른쪽 버튼 메뉴에서 엽니다.

- Higgsfield · Runway: "로그인"을 누르면 브라우저에 해당 서비스의 로그인 화면이 열립니다. 승인하면 카드에 값이 나옵니다. 그다음 월 제공량과 초기화 기준일을 입력합니다. Higgsfield 연간 요금제는 매달 같은 날이 아니라 30일마다 초기화합니다.
- ElevenLabs · Firecrawl: "키 발급 페이지"에서 키를 만들어 붙여 넣고 "키 저장"을 누릅니다. ElevenLabs 키는 `sk_`로 시작합니다. 키 목록에 보이는 키 ID는 키가 아닙니다. ElevenLabs 키에는 "User: Read" 권한이 있어야 합니다(다른 권한은 필요 없습니다).

## 한계

- Higgsfield와 Runway는 초기화일을 알려 주지 않고, Higgsfield는 월 제공량도 알려 주지 않습니다. 입력하기 전에는 잔여량만 표시합니다.
- Runway는 갱신 토큰을 주지 않아 약 30일마다 다시 로그인해야 합니다.
- Runway의 초기화 시각은 공개돼 있지 않아 00:00 UTC로 가정합니다.
- ElevenLabs는 쓰지 않은 크레딧을 이월하므로 "초기화 임박" 알림이 기본으로 꺼져 있습니다.
- Firecrawl 연간 요금제에서는 API가 연간 결제 기간의 끝을 알려 주므로 카드에 그 날짜가 나옵니다.
- 자동 업데이트, 코드 서명, macOS · 리눅스 버전은 없습니다.

## 데이터 위치

`%APPDATA%\credit-dial\`에 설정(`settings.json`), 마지막 값(`state.json`), 암호화한 키와 토큰(`secrets.json`)을 둡니다. 이 폴더를 지우면 앱이 처음 상태로 돌아갑니다.
