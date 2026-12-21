# ADR-0004 — 미리보기와 내보내기는 순수한 `chapter-codec` 하나를 함께 쓴다

- **상태**: 수용됨
- **날짜**: 2026-06-05
- **관련**: `docs/ARCHITECTURE.md` §4 · §9.3 · 원 결정 로그 #22 · #23 · #29 · #31

## 맥락

미리보기는 브라우저에서, 내보내기는 서버에서 챕터를 XHTML 로 바꾼다. 두 구현이 따로 있으면 작가가 미리보기에서 본 것과 리더 앱에서 보는 것이 어긋난다. 처음 설계에는 `chapter-serializer` 한 덩어리가 직렬화, XML 플랫폼 차이, 스키마 버전 이전, 참조 검사까지 맡고 있었다.

## 결정

**ProseMirror JSON ↔ EPUB XHTML 변환은 `chapter-codec` 하나가 맡고, 브라우저와 서버가 같은 코드를 쓴다.** 플랫폼 차이는 주입받는 `xml-adapter`(`node-xml-adapter` / `browser-xml-adapter`)가 흡수한다. 두 어댑터는 같은 `canonicalizeXHTML()` 을 내보내고, 왕복 테스트는 바이트가 아니라 정규형이 같은지를 본다.

축마다 모듈을 나눈다.

- `chapter-codec` — 변환, `normalize`, 순수한 모양 검사 `validateShape`. DB 에 닿지 않는다.
- `xml-adapter` — 플랫폼.
- `chapter-migrations` — 스키마 버전 이전 사슬.
- `chapter-ops` — 서버 함수와 `project-store` 사이의 도메인 층. 순서 바꾸기, 초안 표시, 두 가지 복원, 각주 무결성, 그리고 `assets` 를 조회하는 `validateReferences` 를 맡는다.
- `epub-build` 도 `opf-writer`, `nav-writer`, `epub-zip` 으로 나눈다.

## 근거

- 작가가 미리보기에서 본 것이 내보낸 `.epub` 에 그대로 들어간다.
- 변환, 플랫폼, 버전이 서로 따로 바뀐다. 거대한 모듈 하나가 생기지 않는다.
- 참조 검사는 DB 가 필요하므로 도메인 층에 두어야 `chapter-codec` 이 순수하게 남는다.
- 두 XML 구현의 바이트 일치는 엔티티 이스케이프와 속성 순서 때문에 현실적으로 불가능하다. 정규형 일치는 강제할 수 있다.

## 받아들이는 대가

- `canonicalizeXHTML()` 자체가 틀리면 두 어댑터가 똑같이 틀려도 테스트가 통과한다. 그래서 정답 쌍(golden) 테스트를 따로 둔다(`docs/ARCHITECTURE.md` §12).
- 모양 검사와 참조 검사가 두 단계로 나뉘므로 저장·가져오기 경로마다 두 단계를 모두 거쳐야 한다.
