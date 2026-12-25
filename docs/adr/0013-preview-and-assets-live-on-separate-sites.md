# ADR-0013 — 미리보기와 에셋은 편집기와 다른 사이트(eTLD+1)에서 서빙한다

- **상태**: 수용됨. 에셋 출처는 `assets.<eTLD+1>` 이 아니라 비공개 Vercel Blob 의 도메인이다(ADR-0020). 결정 2의 헤더와 정책 파일은 우리가 붙이지 않는다
- **날짜**: 2026-06-05
- **관련**: `docs/ARCHITECTURE.md` §8.2 · §11 · §15 #27 · #44

## 맥락

미리보기는 작가가 쓴(또는 가져온) 내용을 렌더한다. 서버 검증을 우회한 악성 문서가 스크립트를 실행하거나 추적 픽셀을 심으면 편집기 세션이 위험하다. 업로드한 이미지가 HTML 로도 해석되는 폴리글롯 파일일 수도 있다. 같은 사이트의 다른 경로로는 쿠키 범위와 CSP 가 이 공격을 막지 못한다.

## 결정

1. **미리보기는 진짜로 분리된 Vercel 프로젝트**(별도 배포, 별도 도메인 `preview.<eTLD+1>`)다. rewrite 나 경로 분리가 아니다. iframe 은 `allow-scripts` 없는 `sandbox` 이고, 미리보기 출처의 CSP 는 `default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'self' https://assets.<eTLD+1> data: blob:; font-src 'self' https://assets.<eTLD+1> data: blob:; frame-ancestors https://editor.<eTLD+1>; connect-src 'none'; base-uri 'none'; form-action 'none'` 이다.
2. **에셋은 `assets.<eTLD+1>`** 에서만 서빙한다. 모든 응답에 `X-Content-Type-Options: nosniff` 와 `Cross-Origin-Resource-Policy: cross-origin` 을 붙인다. 폰트는 `Content-Disposition: attachment` 없이 `Access-Control-Allow-Origin: https://preview.<eTLD+1>`(`Vary: Origin`)로 서빙해 `@font-face` 가 동작하게 한다. ACAO 허용 목록은 `assets.<eTLD+1>/.well-known/...` 정책 파일로 감사 가능하게 둔다.

## 근거

- 쿠키 범위와 CSP 는 출처가 다른 사이트일 때만 넓은 XSS 계열을 막는다.
- 좁은 `img-src`/`font-src` 는 검증을 우회한 문서의 추적 픽셀 경로를 닫으면서 미리보기의 `@font-face` 는 살린다.
- 폴리글롯 파일이 편집기 출처에서 스크립트로 해석되지 않는다.

## 받아들이는 대가

- 배포 단위가 셋(편집기, 미리보기, 에셋)이 되고 도메인 운영이 늘어난다.

## 메모

- 원 스펙(`git show ebdf459:docs/superpowers/specs/2026-06-05-epub-editor-core-design.md`) §7 보안 표 한 줄은 폰트에 `Content-Disposition: attachment` 를 붙인다고 적었다. 같은 스펙 §5.7 과 결정 #44 가 이를 뒤집었으므로 이 ADR 은 뒤의 것을 따른다.
