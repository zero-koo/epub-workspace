# ADR-0017 — 마이그레이션은 평범한 SQL 파일이고 Drizzle 은 실행기로만 쓴다

- **상태**: 대체됨(ADR-0018)
- **날짜**: 2026-06-05
- **관련**: `docs/ARCHITECTURE.md` §5 · Phase 1 계획(`git show ebdf459:docs/superpowers/plans/2026-06-05-epub-editor-phase-1-foundation.md`)

## 맥락

TypeScript 프로젝트에서 흔한 길은 ORM 의 스키마 DSL 로 테이블을 정의하고 마이그레이션을 생성하는 것이다. 이 프로젝트의 스키마는 RLS 정책, `FORCE ROW LEVEL SECURITY`, 비정규화 트리거, 역할과 권한이 중심이고, 이것들은 SQL 고유 기능이라 DSL 로 옮기면 가려지거나 표현되지 않는다.

## 결정

**마이그레이션은 `packages/project-store/migrations/` 의 번호 붙은 SQL 파일이다.** `drizzle-kit` 은 실행기와 타입 추론 도구로만 쓰고 쿼리 DSL 로는 쓰지 않는다. `project-store` 의 쿼리는 `pg` 로 직접 쓴다.

## 근거

- RLS 와 트리거가 리뷰어 눈에 SQL 그대로 보인다.
- ORM 이 정책이나 트리거를 우회하는 쿼리를 만들 여지가 없다.

## 받아들이는 대가

- 타입과 스키마가 저절로 맞춰지지 않는다. `shared-types` 의 도메인 타입과 SQL 을 사람이 맞춘다.
