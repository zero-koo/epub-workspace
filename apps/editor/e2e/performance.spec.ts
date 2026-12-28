/**
 * 화면의 성능 예산(docs/REQUIREMENTS.md §8, docs/ARCHITECTURE.md §12.1). `pnpm --filter @epub/editor test:performance` 로 돌린다.
 *
 * `PERFORMANCE_BASE` 에 다른 체크아웃을 주면 그 편집기, 함수, 미리보기를 함께 띄워 번갈아 잰다. 재는 코드는 언제나 이 파일이다.
 */

import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import type { ChapterDoc } from "@epub/chapter";
import { type Browser, chromium, expect, type Page } from "@playwright/test";
import { build, preview } from "vite";
import { baseCheckout, enforce } from "../../../fixtures/src/performanceGate.js";
import { PREVIEW_ORIGINS } from "../csp.js";
import { createAuthor, signedInState } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import type { Stack } from "./support/stack/index.js";
import { type StackAddress, test } from "./support/test.js";

const HERE = resolve(import.meta.dirname, "../../..");
const PARAGRAPHS = 200;
const WORDS_IN_PARAGRAPH = 50;
const ROUNDS = 6;
const KEYS = 20;
/** 빠른 타자(분당 600타)의 간격. 그동안 자동 저장도 끼어든다. */
const KEY_DELAY_MS = 100;
const SWITCHES = 8;
const TITLES = ["1화", "2화"] as const;

type Title = (typeof TITLES)[number];

/** 견주는 두 편집기 가운데 하나. */
interface Side {
  page: Page;
  close: () => Promise<void>;
}

/** 프레임이 그린 것. 챕터마다 첫 문단이 다르다. */
interface Painted {
  first: string;
  at: number;
}

declare global {
  // biome-ignore-start lint/style/useVarsOnTop: 전역 변수의 타입은 `var` 로만 적을 수 있다
  var typed: number[];
  var clickedAt: number;
  var painted: Painted[];
  // biome-ignore-end lint/style/useVarsOnTop: 위에서 연 것을 닫는다
}

/** 1만 단어. 첫 문단은 `title` 로 시작한다. */
const longChapter = (title: string): ChapterDoc => {
  const text = new Array(WORDS_IN_PARAGRAPH).fill("별이").join(" ");
  const [, ...rest] = new Array<string>(PARAGRAPHS).fill(text);
  return paragraphs(`${title}${text.slice(title.length)}`, ...rest);
};

/** 모든 문서에 심는다. 화면에 그린 뒤의 시각을 적는다. */
function record(): void {
  const afterPaint = (look: () => void) =>
    requestAnimationFrame(() => {
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = look;
      port2.postMessage(null);
    });
  if (globalThis.top === globalThis.self) {
    globalThis.typed = [];
    addEventListener(
      "keydown",
      ({ timeStamp }) => afterPaint(() => typed.push(performance.now() - timeStamp)),
      true,
    );
    addEventListener(
      "click",
      ({ timeStamp }) => {
        globalThis.clickedAt = performance.timeOrigin + timeStamp;
      },
      true,
    );
    return;
  }
  globalThis.painted = [];
  new MutationObserver(() => {
    const first = document.body?.firstElementChild?.textContent;
    if (first) {
      afterPaint(() => painted.push({ first, at: performance.timeOrigin + performance.now() }));
    }
  }).observe(document, { childList: true, subtree: true });
}

/** `root` 의 미리보기 사이트를 빈 포트에 띄운다. */
async function startPreview(root: string, outDir: string) {
  const app = join(root, "apps/preview");
  await build({ root: app, logLevel: "warn", build: { outDir } });
  return await preview({
    root: app,
    logLevel: "warn",
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0, strictPort: false },
  });
}

async function openSide(
  root: string,
  origin: string,
  stack: StackAddress,
  outDir: string,
): Promise<Side> {
  const site = await startPreview(root, outDir);
  const { port } = site.httpServer.address() as AddressInfo;
  // 요청을 가로채 넘기면 그 시간이 섞인다. 브라우저가 미리보기의 주소를 이 서버로 찾게 한다.
  const { host } = new URL(PREVIEW_ORIGINS.development);
  const browser: Browser = await chromium.launch({
    args: [`--host-resolver-rules=MAP ${host} 127.0.0.1:${port}`],
  });
  const author = await createAuthor(stack);
  const { projectId, chapterIds } = await seedBook(author, {
    chapters: TITLES.map((title) => ({ title, doc: longChapter(title) })),
  });
  const page = await browser.newPage({
    storageState: signedInState(author, { appOrigin: origin, ...stack }),
    viewport: { width: 1440, height: 900 },
  });
  await page.addInitScript(record);
  await page.goto(`${origin}/books/${projectId}/chapters/${chapterIds[0]}`);
  await expect(manuscript(page)).toBeVisible();
  return {
    page,
    close: async () => {
      await browser.close();
      await site.close();
    },
  };
}

const manuscript = (page: Page) => page.getByRole("textbox", { name: "원고" });
const frame = (page: Page) => page.frameLocator('iframe[title="미리보기"]');

/** 가운데 문단의 끝에 `KEYS` 자를 치고, 글자마다 키를 누른 때부터 화면에 그릴 때까지 걸린 시간을 준다. */
async function typeLetters(page: Page): Promise<number[]> {
  const middle = manuscript(page)
    .locator("p")
    .nth(PARAGRAPHS / 2);
  const before = (await middle.textContent()) ?? "";
  await manuscript(page).focus();
  await middle.evaluate((paragraph) => {
    getSelection()?.selectAllChildren(paragraph);
    getSelection()?.collapseToEnd();
    globalThis.typed = [];
  });
  await page.keyboard.type("a".repeat(KEYS), { delay: KEY_DELAY_MS });
  await expect.poll(async () => await page.evaluate(() => typed.length)).toBe(KEYS);
  await expect(middle).toHaveText(before + "a".repeat(KEYS));
  return await page.evaluate(() => typed);
}

/** 목록에서 챕터를 누른 때부터 미리보기에 그 챕터가 그려질 때까지 걸린 시간. */
async function switchTo(page: Page, title: Title): Promise<number> {
  await page
    .getByRole("navigation", { name: "챕터", exact: true })
    .getByRole("link", { name: title })
    .click();
  await expect(frame(page).locator("p").first()).toContainText(title);
  const clicked = await page.evaluate(() => clickedAt);
  const shown = async () =>
    await frame(page)
      .locator("html")
      .evaluate(
        (_, [wanted, after]) =>
          painted.find(({ first, at }) => first.startsWith(wanted) && at > after)?.at ?? null,
        [title, clicked] as const,
      );
  await expect.poll(shown).not.toBeNull();
  return ((await shown()) ?? Number.NaN) - clicked;
}

let head: Side;
let base: Side | null = null;
let stopBase: Stack["stop"] | undefined;

test.beforeAll(async ({ stack, baseURL }, testInfo) => {
  testInfo.setTimeout(300_000);
  head = await openSide(HERE, baseURL ?? "", stack, testInfo.outputPath("preview"));
  const root = baseCheckout();
  if (root === null) {
    return;
  }
  const origin = `http://localhost:${Number(new URL(baseURL ?? "").port) + 1}`;
  const { startStack } = (await import(join(root, "apps/editor/e2e/support/stack/index.ts"))) as {
    startStack: (origin: string) => Promise<Stack>;
  };
  const { stop, ...address } = await startStack(origin);
  stopBase = stop;
  base = await openSide(root, origin, address, testInfo.outputPath("base-preview"));
});

test.afterAll(async () => {
  await head.close();
  await base?.close();
  await stopBase?.();
});

/** 두 편집기를 번갈아 `ROUNDS` 번 잰다. 처음 한 번은 버린다. */
async function measure(look: (page: Page) => Promise<number[]>) {
  const samples = { head: [] as number[], base: base === null ? null : ([] as number[]) };
  for (let round = 0; round <= ROUNDS; round++) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 서로 느리게 하지 않게 하나씩 번갈아 잰다
    const [mine, theirs] = [await look(head.page), base === null ? [] : await look(base.page)];
    if (round > 0) {
      samples.head.push(...mine);
      samples.base?.push(...theirs);
    }
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
  return samples;
}

test("1만 단어 챕터에서 친 글자가 50ms 안에 보인다", async () => {
  test.setTimeout(180_000);
  await enforce({ name: "타이핑", budgetMs: 50 }, await measure(typeLetters));
});

test("챕터를 바꾸면 미리보기가 200ms 안에 보인다", async () => {
  test.setTimeout(180_000);
  for (const page of [head.page, base?.page]) {
    // biome-ignore lint/performance/noAwaitInLoops: 두 편집기에서 차례로 켠다
    await page?.getByRole("button", { name: "미리보기", exact: true }).click();
  }
  const samples = await measure(async (page) => {
    const times: number[] = [];
    for (let count = 0; count < SWITCHES; count++) {
      // biome-ignore lint/performance/noAwaitInLoops: 챕터를 차례로 바꾼다
      times.push(await switchTo(page, TITLES[(count + 1) % TITLES.length] ?? "1화"));
    }
    return times;
  });
  await enforce({ name: "챕터를 바꿀 때 미리보기", budgetMs: 200 }, samples);
});
