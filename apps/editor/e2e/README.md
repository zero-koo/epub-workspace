# 브라우저 테스트

```sh
pnpm install
pnpm --filter @epub/editor test:browser
```

두 번째 명령 하나가 나머지를 모두 준비한다. 계정과 `.env` 가 필요 없고, 처음에만 브라우저와 로컬 Convex 백엔드(약 60 MB)를 받는다. 받은 압축본은 `apps/editor/.convex/` 에 두고 돌릴 때마다 sha256 을 확인한다.

로컬에서는 chromium 만 돈다. WebKit 은 CI 가 돌린다. macOS 에서는 WebKit 이 켜지고 꺼질 때마다 Dock 에 아이콘이 깜빡인다. WebKit 에서만 나는 문제를 볼 때는 그 테스트 하나만 켠다.

```sh
E2E_WEBKIT=1 pnpm --filter @epub/editor test:browser signed-in --project=webkit -g "테스트 이름"
```

파일을 고르려면 뒤에 붙인다: `pnpm --filter @epub/editor test:browser signed-in`. 다른 워크트리의 테스트와 함께 돌리려면 `E2E_PORT=4174` 처럼 편집기의 포트를 다르게 준다. 나머지는 빈 포트를 쓴다.

리눅스에서는 `flows.spec.ts` 가 고정한 Calibre(약 240 MB)도 받아 `apps/editor/.calibre/` 에 둔다. 푸는 데 `xz` 가, 돌리는 데 `tzdata` 가 있어야 한다. macOS 에서는 받지 않고 우리 파서로 대신 읽는다. epubcheck 와 JRE 는 어디서나 처음에 받아 `packages/epub-validate/.toolchain/` 에 둔다.

속도는 따로 잰다. `PERFORMANCE_BASE` 에 의존성을 설치한 다른 체크아웃을 주면 두 편집기를 번갈아 잰다. 주지 않으면 예산만 본다. base 는 `E2E_PORT` 의 다음 포트를 쓴다. 화면을 찾는 이름은 이 파일의 것을 두 편집기에 함께 쓴다. 「미리보기」 버튼처럼 재는 데 쓰는 이름을 바꾸는 PR 은 `performance.spec.ts` 가 옛 이름과 새 이름을 모두 받게 한다.

```sh
PERFORMANCE_BASE=/절대/경로/base pnpm --filter @epub/editor test:performance
```

## 도는 것

`support/globalSetup.ts` 가 한 번 띄우고 끝나면 끈다. 실제 Convex, Vercel, Blob 에는 닿지 않는다. 띄우는 프로세스에 개발자의 환경 변수와 홈 폴더를 물려주지 않는다.

| 것 | 진짜와 다른 점 |
|---|---|
| 편집기 | 배포하는 것과 같은 빌드다. 셸의 CSP 에서 Blob 의 출처만 가짜 Blob 으로 바꾼다 |
| Convex | 이 컴퓨터에서 도는 백엔드다. 함수를 임시 폴더에 옮기고 `blobStore.ts` 만 `support/stack/functions/blobStore.ts` 로 바꿔 올린다 |
| Blob | `support/stack/blobServer.ts`. 만료, 크기, 덮어쓰기 금지, 헤더는 실제 저장소에서 본 대로 답한다(ADR-0020) |
| 작업자 | 배포하는 것과 같은 묶음을 Node 로 띄운다 |

- **앱 안의 epubcheck 는 돌지 않는다.** Sandbox 가 없어 내보내기의 검증은 언제나 `failed-to-run`(「검사하지 못함」)으로 끝난다. 받은 파일은 `expectValid` 로 테스트가 직접 검사한다.
- **SVG 는 올릴 수 없다.** 작업자가 실제 Blob 의 주소만 받는다(`apps/worker/src/request.ts`). SVG 정화는 `packages/backend/scripts/verify-live.ts` 가 본다.

## 테스트 쓰기

`test` 를 `./support/test.js` 에서 가져오면 `page` 가 새 작가로 로그인해 있다. 로그인하지 않은 화면은 `@playwright/test` 의 것을 그대로 쓴다.

```ts
import { expect } from "@playwright/test";
import { paragraphs, seedBook } from "./support/books.js";
import { test } from "./support/test.js";

test("챕터를 연다", async ({ page, author }) => {
  const { projectId, chapterIds } = await seedBook(author, {
    chapters: [{ title: "1화", doc: paragraphs("첫 문단", "둘째 문단") }],
  });
  await page.goto(`/books/${projectId}/chapters/${chapterIds[0]}`);
});
```

| 하려는 일 | 쓰는 것 |
|---|---|
| 두 번째 작가, 그 작가의 브라우저 | `stranger`, `openAs(stranger)`. `openAs(author)` 는 같은 작가의 다른 기기다 |
| 책과 챕터 심기 | `seedBook(author, { title, chapters })` |
| 이미지 심기 | `seedImage(author, projectId, { kind })` |
| 표지를 책에 붙이기 | `seedCover(author, projectId, bytes)`. 색을 정한 표지는 `stripedCover(...hexes)` 로 만든다 |
| 표지가 없는 책의 색과 도형을 정해 심기 | `seedBookLooking` |
| 그 밖의 준비 | `author.convex` 로 공개 함수를 부른다 |
| 네트워크 끊기 | `controlNetwork(context)` 를 페이지를 열기 전에 부르고 `cut()`, `restore()`. `context.setOffline` 은 이미 열린 WebSocket 을 끊지 않아 Convex 의 구독이 산다 |
| 두 화면색에서 axe | `expectAccessible(page)`. 나타나는 효과를 끄고 잰다 |
| 폭 세 가지(1280, 768, 320) | `atEachWidth(page, async (width) => { … })` |
| 두 화면색과 폭 세 가지에서 axe 와 가로 넘침을 한꺼번에 | `expectSoundScreen(page)` |
| 키보드로만 초점 옮기기 | `tabTo(page, locator)`. webkit 에서는 링크도 거치게 `Alt+Tab` 을 누른다 |
| 질의나 뮤테이션 하나를 실패시키기 | `failFunction(page, "projects:list")` 를 페이지를 열기 전에 부르고 `repair()` |
| 내보낸 책을 epubcheck 로 검사하기 | `expectValid(name, epub)` |
| 진짜 미리보기 사이트 띄우기 | `startPreviewSite(root, outDir)` |
| 파일 끌어 놓기 | `support/dropFile.ts` |
| 저장하지 못한 글을 남기고 탭 닫기 | `closeWhileWriting(context, network, { address, text })` |
| 화면 없이 브라우저에서 함수 부르기 | `browserConvex(page, stack.convexUrl)` |

테스트마다 작가가 다르므로 나란히 돌아도 섞이지 않는다. 로그인은 `packages/backend/scripts/verify-live.ts` 처럼 관리자 키로 세션을 만드는 것이고, 배포되는 함수에는 테스트용 로그인이 없다.

- **`expectAccessible` 은 Base UI 의 초점 지킴이(`[data-base-ui-focus-guard]`)를 뺀다.** Safari 의 VoiceOver 커서를 창 안에 두려고 webkit 에서 이름 없는 `role="button"` 을 일부러 붙인 빈 칸이라, 창이나 메뉴를 연 채 재면 `aria-command-name` 에 걸린다. 규칙은 켜 두고 이 요소만 빼며, 비어 있지 않으면 실패한다.
- **Mac 의 Playwright webkit 에서 `click()` 이 시간을 넘길 수 있다.** 그때는 `press("Enter")` 를 쓰거나 CI 의 컨테이너에서 본다.

도우미는 `support/` 에만 둔다.
