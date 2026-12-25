# ADR-0008 — 애플리케이션 소유권 검사 위에 Postgres RLS 를 겹친다

- **상태**: 대체됨(ADR-0019)
- **날짜**: 2026-06-05
- **관련**: `docs/ARCHITECTURE.md` §5.2 · §15 #10 · #20 · #21 · #33 · #34

## 맥락

모든 서버 함수는 `assertOwnership(user, project_id)` 를 부른다. 그러나 WHERE 절 하나를 빠뜨리면 다른 작가의 원고가 새어 나간다. 원고는 민감 개인정보로 다룬다.

## 결정

1. **RLS 를 다층 방어로 켠다.** `projects`, `chapters`, `assets`, `chapter_autosaves`, `imports`, `exports` 에 RLS 를 걸고 `editor_app` 역할에는 `FORCE` 한다.
2. **모든 자식 테이블에 `owner_id` 를 비정규화한다.** `projects.owner_id` 에서 트리거가 채우며, 애플리케이션 코드는 자식 테이블의 `owner_id` 를 직접 쓰지 않는다. 모든 정책이 `owner_id = current_user_id()` 라는 같은 상수 시간 술어가 된다. `deleted_at` 도 같은 트리거 계열이 비정규화한다.
3. **`current_user_id()` 는 설정이 없으면 예외를 던진다.** 요청마다 트랜잭션 시작에서 `SET LOCAL app.current_user_id` 를 한다. Neon 풀러는 편집기 연결에 대해 세션 모드여야 하며, 시작 시 점검이 잘못된 설정을 바로 잡는다.
4. **`WITH CHECK (owner_id = current_user_id())` 와 `owner_id` 변경을 막는 `BEFORE UPDATE` 트리거.** 소유권 이전은 특권 역할 `service_admin` 만 할 수 있다.

## 근거

- WHERE 절을 빠뜨려도 데이터베이스가 거절한다.
- 비정규화가 없으면 모든 정책에 `EXISTS (SELECT 1 FROM projects …)` 조인이 붙는다.
- 조용히 열리는 것이 최악의 RLS 버그다. 설정이 없을 때 0행을 돌려주면 개발·CI 에서 버그가 숨는다.
- `WITH CHECK` 가 없으면 자기 행의 `owner_id` 를 피해자 UUID 로 바꿀 수 있다.

5. **역할을 셋으로 나누고 역할마다 연결 풀을 따로 둔다.** `editor_app`(RLS `FORCE`, 사용자 데이터 경로), `service_admin`(`BYPASSRLS`, 스위퍼·감사 로그 기록기·소유권 이전 트리거·백업 복원 도구, 외부 네트워크 자격 증명 없음), Neon 플랫폼·시스템 역할(autovacuum 등, `BYPASSRLS`). 한 풀에 역할을 섞지 않는다. 백그라운드 작업은 사용자 역할로 돌 수 없고, 역할 규율이 없으면 RLS 우회가 사용자 경로에 섞인다. 세부는 `docs/ARCHITECTURE.md` §5.2.

## 받아들이는 대가

- 트리거가 `owner_id` 의 유일한 원본이다. 트리거를 빼먹은 테이블은 RLS 가 깨진다. RLS 매트릭스 테스트로 막는다.
- 세션 모드 풀링은 트랜잭션 모드보다 연결을 더 쓴다.
- 연결 문자열이 역할마다 하나씩 필요하다(`DATABASE_URL_EDITOR`, `DATABASE_URL_ADMIN`). 스위퍼의 Blob 자격 증명은 아직 정하지 않았다(알려진 부채 D17).
- 소유권 이전이 들어오면 `AFTER UPDATE OF owner_id` 연쇄 트리거가 같은 트랜잭션에서 자식 행을 모두 고쳐야 한다.

## 이 결정을 뒤집어야 할 신호

- Publisher Collaboration 으로 프로젝트 공유가 들어오면 정책은 `EXISTS (SELECT 1 FROM project_acl …)` 로 바뀌고 비정규화 열은 `project_acl_signature` 로 같은 패턴을 따른다. 그때까지 호출자가 단일 소유자 모양에 기대지 않게 한다.
