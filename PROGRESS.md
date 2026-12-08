# PROGRESS

- 마지막 작업 기기: 집 데스크탑(`C:\Users\zeone\work\credit-dial`) · 2026-12-09
- 버전: 0.2.0(Release 초안 · 공개 전) · 버전 0.1.0 초안도 그대로 있다

## 현재 상태

| 항목 | 상태 |
|---|---|
| 작업 지시서 | `docs/orders/CD-V02_작업지시서_2026-12-09.md` |
| 사전 조사 | Higgsfield `transactions` 조회 전용 확인 · Runway에 결제 기준일을 주는 도구 없음 · API 키 후보 9개 문서 확인 · 실제 계정 확인 0개(키 없음) |
| 자동 산출 | Higgsfield 지급 기록 · Runway 초기화 관측 · Firecrawl 월 단위 추정 · 값의 출처 표시 |
| 서비스 선택 | 처음 실행 화면 · 추가와 빼기 · 카드 순서 · 버전 0.1 설정 이전 |
| 새 공급자 | 넣지 않음(실제 계정으로 확인한 서비스가 없다). 선불 잔액 카드 형식과 금액 기준 알림은 구현돼 있다 |
| 보고서 | `docs/reports/CD-V02_보고_2026-12-09.md` |

## 남은 일

1. PM 확인: 버전 0.2 설치 뒤 카드 4개, 서비스 선택 화면, 트레이 아이콘 누르기, 알림 누르기.
2. PM 결정: 보고서의 결정 필요 사항.
3. API 키 공급자 추가: PM이 키를 주면 `docs/PROVIDERS.md`의 후보 표에서 시작한다.
4. Release `v0.2.0` 공개(PM).
## 문서

| 파일 | 내용 |
|---|---|
| `CLAUDE.md` | 작업 규칙 · 금지 사항 · 커밋 검토 · memory 저장소 공유 |
| `AGENTS.md` | Codex 검토 규칙 |
| `HANDOFF.md` | 빌드 · 배포 절차와 주의 사항 |
| `docs/PROVIDERS.md` | 공급자 추가 방법 |
| `docs/reports/` | 사전 조사 · 진행 기록 · 완료 보고 |
| `docs/reviews/` | GPT 검토 결과 |
