# ADR-0027 — 편집기 화면은 Base UI 부품에 Tailwind 를 입히고, 색은 우리 토큰만 쓴다

- **상태**: 수용됨 (오너 위임에 따라 봇이 정함)
- **날짜**: 2026-12-27
- **관련**: ADR-0013 · ADR-0022 · ADR-0024 · `docs/SCREENS.md` · `docs/ARCHITECTURE.md` §2 · §6

## 맥락

스택은 TanStack Start 와 TipTap 까지만 정해져 있었다(`docs/ARCHITECTURE.md` §2). 큰 창, 서랍, 메뉴, 스위치의 키보드와 초점을 WCAG 2.1 AA 로 맞춰야 하고, 스타일 방식과 끌기, 목록, 글꼴도 정해야 한다. 여러 티켓이 함께 돌므로 색과 간격이 저마다 달라지지 않게 막아야 한다. 유료 부품은 쓰지 않는다.

## 결정

버전과 라이선스는 2026-12-27 에 npm 에서 확인했다. 설치할 때 정확한 버전으로 고정한다.

| 일 | 고른 것 | 버전, 라이선스 |
|---|---|---|
| 앱 | TanStack Start 의 [SPA 모드](https://tanstack.com/start/latest/docs/framework/react/guide/spa-mode). 정적 파일만 배포한다 | `@tanstack/react-start` 1.170.3, MIT |
| 창, 서랍, 메뉴, 스위치, 알림 | [Base UI](https://base-ui.com/) | `@base-ui/react` 1.10.0, MIT |
| 스타일 | [Tailwind CSS](https://tailwindcss.com/) 4. 색은 토큰만 | `tailwindcss` 4.3.5, MIT |
| 아이콘 | Lucide | `lucide-react` 1.96.0, ISC |
| 편집기 | TipTap. MIT 인 확장만 쓴다 | `@tiptap/*` 3.35.3, MIT |
| 긴 목록 | TanStack Virtual | `@tanstack/react-virtual` 3.15.4, MIT |
| 끌기 | [Pragmatic drag and drop](https://atlassian.design/components/pragmatic-drag-and-drop/about) | `@atlaskit/pragmatic-drag-and-drop` 4.0.2, Apache-2.0 |
| IndexedDB | idb | `idb` 8.0.4, ISC |
| 두 글 견주기 | jsdiff 의 `diffArrays` | `diff` 9.0.0, BSD-3-Clause |
| 글꼴 | Pretendard, Noto Serif KR. 우리 출처에서 준다 | `pretendard` 1.3.9, `@fontsource-variable/noto-serif-kr` 6.0.0, OFL-1.1 |
| 브라우저 테스트 | Playwright 와 axe | `@playwright/test` 1.66.1 Apache-2.0, `@axe-core/playwright` 4.14.1 MPL-2.0(테스트에만 쓰고 배포하지 않는다) |

1. **서버 렌더링을 하지 않는다.** 로그인 토큰이 브라우저의 `localStorage` 에 있어 서버는 작가를 모른다(ADR-0022). SPA 모드로 빌드한 `dist/client` 를 정적으로 배포하고, 파일이 아닌 주소는 `/_shell.html` 로 보낸다. 서버 함수와 Nitro 를 쓰지 않는다.
2. **Tailwind 의 기본 색을 지운다.** `@theme` 에 `--color-*: initial` 을 적고 `docs/SCREENS.md` §2.1 의 이름만 더한다. 없는 색은 클래스가 만들어지지 않는다. 어두운 화면은 변수의 값만 바꾸고 `dark:` 를 쓰지 않는다.
3. **Base UI 는 `src/ui/` 에서만 부른다.** 화면은 우리 부품(`Button`, `Dialog`, `Drawer`, `Menu`)을 쓴다. 키보드와 문구 규칙을 한 곳에서 지킨다.
4. **TipTap 의 유료 확장을 쓰지 않는다.** 댓글, 버전 스냅샷, 문서 변환, AI 가 여기 든다. 버전 기록은 우리 서버가 한다. 노드와 마크의 이름이 우리 스키마(`docs/ARCHITECTURE.md` §5.4)와 달라 `StarterKit` 을 그대로 쓰지 않고 따로 정의한다.
5. **CSP 는 빌드가 셸의 `<meta>` 에 적는다.** `frame-ancestors` 만 `<meta>` 에서 듣지 않아 `vercel.ts` 의 헤더에 `frame-ancestors 'none'` 을 둔다. 헤더에 `default-src` 나 `script-src` 를 적으면 두 정책이 모두 걸려 셸의 스크립트가 막힌다. 값은 다음과 같고 개발과 운영의 출처는 빌드할 때 고른다.

   | 지시어 | 값 |
   |---|---|
   | `default-src` | `'none'` |
   | `script-src` | `'self'` 와 셸 스크립트의 `sha256` |
   | `style-src` | `'self' 'unsafe-inline'` |
   | `font-src` | `'self'` |
   | `img-src` | `'self' blob: <Blob 저장소의 출처>` |
   | `connect-src` | `'self'`, Convex 의 `https://<배포>.convex.cloud` 와 `wss://<배포>.convex.cloud`, 올리기의 `https://vercel.com/api/blob/`, 내려받기의 `<Blob 저장소의 출처>` |
   | `frame-src` | `<미리보기 출처>`(ADR-0013) |
   | `base-uri`, `form-action`, `object-src` | `'none'` |

   올리기 주소는 `@vercel/blob` 3.0.1 의 기본 API 주소다. 토큰이 `localStorage` 에 있으므로 `connect-src` 를 `https:` 처럼 넓히지 않는다.
6. **끌기에는 언제나 메뉴와 키보드로 하는 같은 일이 있다.** 고른 라이브러리는 마우스와 터치만 맡는다.

## 근거

화면 하나짜리 앱을 레포 밖에서 빌드해 확인했다(2026-12-27, Vite 8.4.6, React 19.3.1).

- SPA 모드의 빌드는 `dist/client` 에 `_shell.html` 과 `assets/` 를 만든다. `index.html` 은 없다. 그래서 `vercel.ts` 의 `outputDirectory` 와 rewrite 를 함께 고쳐야 한다.
- 셸에는 인라인 스크립트가 하나 있고 그 안에 빌드한 시각이 들어간다. 해시가 빌드마다 바뀌므로 CSP 의 `script-src` 를 `vercel.ts` 에 적어 둘 수 없다. 빌드한 뒤 셸의 `<meta>` 에 적었더니 chromium 과 webkit 에서 앱이 뜨고 위반이 없었다. 해시를 틀리게 적으면 두 브라우저 모두 화면이 비었다.
- `<meta>` 에 적은 `frame-src` 도 두 브라우저에서 미리보기 프레임이 다른 사이트로 옮겨 가는 것을 막았다. Convex 와 Blob 의 `connect-src` 는 아직 시험하지 않았다.
- `--color-*: initial` 을 적으면 `text-red-500` 의 CSS 가 나오지 않고 우리 토큰만 나온다.

## 고려한 대안

- **CSS Modules.** 새 의존성이 없다. 색을 아무 값이나 적을 수 있어 토큰을 지키는 검사를 따로 만들어야 한다. 오너의 zk-note 가 Tailwind 4 를 쓰고 있어 익숙한 쪽을 골랐다.
- **Radix, React Aria.** 둘 다 접근성이 좋다. Base UI 는 서랍, 알림, 고르는 칸이 한 패키지에 있고 스타일이 없어 토큰을 입히기 쉽다. 큰 차이는 아니라서 Base UI 가 막히면 `src/ui/` 만 바꾼다.
- **dnd-kit.** `@dnd-kit/core` 는 2024년 12월 뒤로 새 버전이 없고, 뒤를 잇는 `@dnd-kit/react` 는 아직 0.x 다.
- **React Router 나 Vite 만 쓰기.** 셸의 인라인 스크립트가 없어 CSP 가 쉬워진다. 스택을 바꿀 만큼 크지 않다.

## 받아들이는 대가

- 셸에 해시를 적는 빌드 단계를 우리가 갖는다. 틀리면 앱이 열리지 않으므로 빌드한 결과를 브라우저 테스트가 연다.
- Tailwind 클래스가 화면 코드에 길게 남는다. 되풀이되는 것은 `src/ui/` 로 옮긴다.
- `style-src` 에는 `'unsafe-inline'` 을 둔다. TipTap 과 Base UI 가 `<style>` 을 넣는다.

## 이 결정을 뒤집어야 할 신호

- 로그인 토큰이 쿠키로 옮겨 가 서버가 작가를 알게 되는 경우. 첫 화면을 서버에서 그릴 수 있다.
- Base UI 의 서랍이나 메뉴가 접근성 검사를 통과하지 못하고 고쳐지지 않는 경우.
