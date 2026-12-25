# ADR-0010 — 챕터 동시성은 단조 증가 `version` 으로 하는 낙관적 동시성이며 CRDT 가 아니다

- **상태**: 수용됨. SQL 과 RLS 표현은 Convex mutation 으로 읽는다. `version` 은 `chapterVersions` 에 있다(ADR-0018)
- **날짜**: 2026-06-05
- **관련**: `docs/ARCHITECTURE.md` §9 · §15 #13 · #17 · #40

## 맥락

MVP 는 작가 한 명이 쓴다. 다만 같은 작가가 탭이나 기기 둘에서 같은 챕터를 열 수 있고, 브라우저가 저장 전에 비정상 종료될 수 있다. CRDT 는 실시간 공동 집필을 풀지만 MVP 에는 과하다. `updated_at` 을 동시성 토큰으로 쓰면 같은 밀리초 저장이 조용히 쓰기를 잃는다.

## 결정

1. **`chapters.version bigint` 를 낙관적 동시성 토큰으로 쓴다.** 저장은 `UPDATE … SET version = version + 1 WHERE id = ? AND version = :base_version` 이고, 0행이면 409(오래된 저장)를 돌려준다. `updated_at` 은 사람에게 보여주는 용도뿐이다.
2. **IndexedDB 복구 버퍼.** 저장 전 문서를 ProseMirror 트랜잭션(편집)마다 기반 `version` 과 함께 IndexedDB 에 비춘다. 다시 열 때 복구 제안 여부는 순수 함수 `shouldOfferRestore` 가 고정된 7행 결정표(`docs/ARCHITECTURE.md` §9.2)대로 정한다.

## 근거

- MVP 는 작가 한 명이다. CRDT 는 실시간 공동 집필이 들어올 때만 필요하다.
- `version` 은 UPDATE 안에서 원자적으로 오르므로 같은 밀리초 경합이 없다.
- 결정표를 고정해 두면 테스트가 스펙에서 바로 나온다.

## 받아들이는 대가

- 두 탭에서 같은 챕터를 고치면 나중 쪽이 409 를 받고 직접 합쳐야 한다.

## 이 결정을 뒤집어야 할 신호

- 실시간 공동 집필 하위 프로젝트가 시작되는 경우. `chapters.version` 열, 저장소 모양(테이블 구조), RLS 는 남고 저장 엔드포인트가 바뀐다.
