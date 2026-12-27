# ADR-0013 — 미리보기와 에셋은 편집기와 다른 사이트(eTLD+1)에서 서빙한다

- **상태**: 수용됨. 결정 1과 2를 2026-12-27 에 고쳤다(아래 「바뀐 것」). 에셋 출처는 `assets.<eTLD+1>` 이 아니라 비공개 Vercel Blob 의 도메인이다(ADR-0020). 응답 헤더와 정책 파일은 우리가 붙이지 않는다
- **날짜**: 2026-06-05, 고침 2026-12-28
- **관련**: ADR-0020 · ADR-0027 · `docs/ARCHITECTURE.md` §6 · §8.2 · §11 · §15 #27 · #44 · `docs/SCREENS.md` §11

## 맥락

미리보기는 작가가 쓴(또는 가져온) 내용을 렌더한다. 서버 검증을 우회한 악성 문서가 스크립트를 실행하거나 추적 픽셀을 심으면 편집기 세션이 위험하다. 업로드한 이미지가 HTML 로도 해석되는 폴리글롯 파일일 수도 있다. 같은 사이트의 다른 경로로는 쿠키 범위와 CSP 가 이 공격을 막지 못한다.

## 결정

1. **미리보기는 진짜로 분리된 Vercel 프로젝트**(`apps/preview`, 별도 배포)다. rewrite 나 경로 분리가 아니다. 주소는 `epub-workspace-preview.vercel.app` 이고 편집기는 `epub-editor-eight.vercel.app` 이다. `vercel.app` 은 [Public Suffix List](https://publicsuffix.org/list/public_suffix_list.dat) 에 있어 프로젝트마다 다른 사이트다. 편집기에 도메인을 붙여도 미리보기는 `vercel.app` 에 둔다. 도메인을 사지 않아도 된다.
2. **미리보기 페이지에는 우리 스크립트 하나만 있다.** 편집기가 `postMessage` 로 보낸 XHTML 을 받아 본문을 바꿔 넣는 일만 한다.
   - 편집기의 iframe 은 `sandbox="allow-scripts"` 다. `allow-same-origin` 을 함께 주지 않는다. 그래서 프레임의 출처는 `null` 이고 쿠키와 저장소를 읽지 못한다.
   - 스크립트는 보낸 창이 `parent` 일 때만 받는다. 받은 글을 `DOMParser` 의 `application/xhtml+xml` 로 읽어 노드만 옮겨 넣는다. 이렇게 넣은 `<script>` 는 돌지 않고, 이벤트 속성은 CSP 가 막는다.
   - 스크립트는 링크를 누르는 것을 막는다. 같은 문서 안의 각주만 직접 밀어 준다.
   - 본문의 `<meta>`, `<link>`, `<iframe>`, `<object>`, `<embed>` 와 `name` 속성은 빼고 넣는다. CSP 는 `<meta http-equiv="refresh">` 로 프레임이 옮겨 가는 것과 `<link rel="preconnect">` 로 밖에 연결하는 것을 막지 않는다. WebKit 은 `<iframe srcdoc>` 안에 글로 적은 `<link>` 로도 연결했다. `name="body"` 가 남으면 `document.body` 를 가려 다음 글을 그리지 못한다.
   - 스크립트는 `type="module"` 이 아니다. 출처가 `null` 인 문서에서 모듈은 CORS 에 막힌다.
   - 미리보기의 CSP 는 `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src <에셋 출처>; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors <편집기 출처>` 다.
3. **편집기의 CSP 에 `frame-src <미리보기 출처>` 를 적는다.** 프레임의 출처가 `null` 이라 편집기는 `postMessage` 의 받는 곳을 `"*"` 로 적을 수밖에 없다. 프레임이 다른 사이트로 옮겨 가면 원고를 그 사이트에 보내게 된다. `frame-src` 가 옮겨 가는 것을 막는다.
4. **에셋은 비공개 Blob 저장소의 출처 하나에서만 읽는다**(ADR-0020). `img-src` 에 `*.blob.vercel-storage.com` 으로 넓혀 적지 않는다.

## 근거

- 쿠키 범위와 CSP 는 출처가 다른 사이트일 때만 넓은 XSS 계열을 막는다.
- 좁은 `img-src` 는 검증을 우회한 문서의 추적 픽셀 경로를 닫는다.
- 폴리글롯 파일이 편집기 출처에서 스크립트로 해석되지 않는다.

**실제로 확인한 것**(2026-12-27, Playwright 1.66.1 의 chromium 과 webkit, 로컬 서버 넷). 두 브라우저의 결과가 같았다.

- `<script>`, `onerror`, SVG 안의 `<script>`, `javascript:` 링크, 폼, 안쪽 iframe, `@import`, 다른 출처의 이미지를 담은 문서를 넣었다. 아무 스크립트도 돌지 않았고 허용한 이미지 출처 말고는 요청이 없었다.
- 링크를 막지 않고 `frame-src` 도 없으면, 링크를 누른 뒤 프레임이 다른 사이트로 옮겨 갔고 다음에 보낸 원고를 그 사이트가 받았다. 링크를 막거나 `frame-src` 를 적으면 둘 가운데 하나만으로도 요청이 0건이었다. 둘 다 둔다.
- 문단 700개(약 1.6만 어절)를 다시 넣는 데 9~22 ms 걸렸고 밀어 둔 자리가 그대로였다. XHTML 을 만드는 시간은 빠져 있다.

## 바뀐 것

**프로젝트 이름**(2026-12-28). 처음에는 `epub-preview` 로 지으려 했다. `epub-preview.vercel.app` 은 이미 남의 EPUB 뷰어가 쓰고 있어, 그대로 적었으면 편집기가 원고를 그 사이트에 보냈다. 그래서 `epub-workspace-preview` 로 바꾸고, 주소가 우리 프로젝트에 배정된 것을 확인한 뒤 적었다. 주소를 바꿀 때도 먼저 배정된 것을 확인한다. 프로젝트를 지우면 남이 그 주소를 가져갈 수 있으므로 편집기에서 먼저 뺀다.

처음 결정은 iframe 에 `allow-scripts` 를 주지 않고 `script-src 'none'` 으로 두는 것이었다. 그러면 다른 출처의 문서에 브라우저가 만든 본문을 넣을 방법이 없다. 남는 길은 둘이고 모두 나쁘다.

- **`srcdoc` 과 빈 `sandbox`.** 스크립트가 없어도 된다. 고칠 때마다 문서를 새로 불러와 화면이 깜빡이고 밀어 둔 자리를 잃는다. 편집기의 CSP 를 물려받아 미리보기만 좁힐 수 없다.
- **서버로 보내 되받기.** 원고가 타이핑마다 서버를 다녀온다. 미리보기가 서버를 거치지 않는다는 원칙(`docs/ARCHITECTURE.md` §1)에 어긋난다.

또 처음에는 `preview.<eTLD+1>` 을 쓰기로 했는데 `editor.<eTLD+1>` 과 같은 사이트라 이 ADR 의 제목과 맞지 않았다.

## 받아들이는 대가

- 배포 단위가 하나 늘고, 두 프로젝트의 CSP 에 서로의 주소를 적는다. 주소가 바뀌면 함께 고친다.
- 미리보기 출처에서 스크립트가 돈다. 그 스크립트에 결함이 있어도 읽을 세션이 없고 `connect-src 'none'` 이라 요청을 보내지 못한다.
- 폰트를 쓰게 되면(`docs/ARCHITECTURE.md` §14 D21) `font-src` 에 에셋 출처를 더한다.

## 메모

- 원 스펙(`git show ebdf459:docs/superpowers/specs/2026-06-05-epub-editor-core-design.md`) §7 보안 표 한 줄은 폰트에 `Content-Disposition: attachment` 를 붙인다고 적었다. 같은 스펙 §5.7 과 결정 #44 가 이를 뒤집었으므로 이 ADR 은 뒤의 것을 따른다.
