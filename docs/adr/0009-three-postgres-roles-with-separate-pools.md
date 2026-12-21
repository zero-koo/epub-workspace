# ADR-0009 — Postgres 역할은 셋이고 역할마다 연결 풀을 따로 둔다

- **상태**: 수용됨
- **날짜**: 2026-06-05
- **관련**: `docs/ARCHITECTURE.md` §5.2 · ADR-0008 · 원 결정 로그 #34

## 맥락

RLS 를 강제하면 스위퍼, 감사 로그 기록, autovacuum 같은 백그라운드 작업은 사용자 역할로 돌 수 없다. 한 역할을 여러 용도로 쓰면 RLS 우회가 실수로 사용자 경로에 섞인다.

## 결정

**역할을 셋으로 나눈다.**

- `editor_app` — 사용자 데이터 경로. Fluid Compute 서버 함수가 쓴다. RLS `FORCE`, 쿼리마다 `SET LOCAL app.current_user_id`.
- `service_admin` — 스위퍼, 감사 로그 기록기, 소유권 이전 트리거, 백업 복원 도구. `BYPASSRLS`. 외부 네트워크 자격 증명을 갖지 않고 전용 스위퍼·크론 함수 안에서만 쓴다.
- Neon 플랫폼·시스템 역할 — autovacuum, 헬스 체크, 시작 시 풀 설정 점검. 플랫폼 기본값대로 `BYPASSRLS`.

애플리케이션 풀은 `editor_app`, 스위퍼 풀은 `service_admin` 을 쓴다. 한 풀에 역할을 섞지 않는다.

## 근거

- 역할 규율을 명시하면 우발적인 RLS 누수를 막는다.

## 받아들이는 대가

- 연결 문자열이 역할마다 하나씩 필요하다(`DATABASE_URL_EDITOR`, `DATABASE_URL_ADMIN`).
- 스위퍼의 Blob 자격 증명은 아직 정하지 않았다(알려진 부채 D17).
