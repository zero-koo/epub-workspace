# ADR-0003 — 텍스트는 Neon Postgres, 바이너리는 Vercel Blob 에 두고 각자 어댑터 하나만 부른다

- **상태**: 일부 대체됨. 텍스트를 Neon Postgres 에 두는 부분은 ADR-0018 이 대신한다. 바이너리를 비공개 Vercel Blob 에 두고 한 모듈만 부르는 부분은 유효하며 ADR-0020 이 잇는다
- **날짜**: 2026-06-05
- **관련**: `docs/ARCHITECTURE.md` §2 · §5.3 · 알려진 부채 D3

## 맥락

Vercel 위에서 돌리기로 했고, 저장소는 Vercel Marketplace 의 Neon Postgres 와 Vercel Blob 을 쓴다. Marketplace 통합은 환경 변수를 자동으로 넣어 주지만 공급자에 묶인다.

## 결정

**모양으로 저장소를 나눈다.** 프로젝트, 챕터(`jsonb`), 메타데이터, 자동 저장 기록, 가져오기·내보내기 상태, 검증 캐시처럼 텍스트·구조 데이터는 Neon Postgres 에 둔다. 표지, 이미지, 폰트, 원본 EPUB, 내보낸 EPUB 같은 바이너리는 비공개 Vercel Blob 에 둔다.

**코드베이스에서 Postgres 를 부르는 곳은 `project-store` 하나, Blob 을 부르는 곳은 `asset-store` 하나다.** `project-store` 는 비즈니스 로직 없는 CRUD 다.

## 근거

- 각 저장소가 잘하는 일만 한다.
- Marketplace 에 묶인 것을 풀어야 할 때 바꿀 곳이 두 모듈뿐이다. 다른 Postgres 나 S3 호환 저장소로 옮겨도 나머지 코드는 그대로다.

## 받아들이는 대가

- Neon 과 Blob 은 저장소마다 단일 리전이다(알려진 부채 D2).
- 두 저장소에 걸친 쓰기는 한 트랜잭션이 아니다. 그래서 업로드는 스테이징 경로와 스위퍼로 정리한다(ADR-0007).

## 이 결정을 뒤집어야 할 신호

- 다중 리전 지연이 문제가 되거나 협업 하위 프로젝트가 읽기 복제본을 요구하는 경우.
