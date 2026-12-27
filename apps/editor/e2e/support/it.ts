// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
// biome-ignore-all lint/correctness/noEmptyPattern: Playwright 는 쓰지 않는 fixture 자리에도 구조 분해를 요구한다
/**
 * 로그인한 화면의 테스트가 쓰는 `it`. 여기서 가져오면 `page` 가 새 작가 `author` 로 로그인해 있다.
 *
 * 테스트마다 작가가 다르므로 서로의 책이 섞이지 않는다.
 */

import process from "node:process";
import { test as base, type Page } from "@playwright/test";
import { type Author, createAuthor, signedInState } from "./authors.js";
import type { Stack } from "./stack/index.js";

/** `globalSetup.ts` 가 띄운 백엔드. */
export type StackAddress = Omit<Stack, "stop">;

const VARIABLE = "SIGNED_IN_STACK";

export function shareStack({ convexUrl, adminKey, blobOrigin }: StackAddress): void {
  // biome-ignore lint/style/noProcessEnv: Playwright 의 worker 프로세스에 값을 넘기는 길이다
  process.env[VARIABLE] = JSON.stringify({ convexUrl, adminKey, blobOrigin });
}

function sharedStack(): StackAddress {
  // biome-ignore lint/style/noProcessEnv: 위와 같다
  const text = process.env[VARIABLE];
  if (text === undefined) {
    throw new Error("백엔드가 없다. `pnpm --filter @epub/editor test:browser` 로 돌린다");
  }
  return JSON.parse(text) as StackAddress;
}

interface TestFixtures {
  author: Author;
  /** 두 번째 작가. */
  stranger: Author;
  /** 이 작가로 로그인한 다른 브라우저를 연다. */
  openAs: (author: Author) => Promise<Page>;
}

export const it = base.extend<TestFixtures, { stack: StackAddress }>({
  stack: [
    async ({}, use) => {
      await use(sharedStack());
    },
    { scope: "worker" },
  ],
  author: async ({ stack }, use) => {
    await use(await createAuthor(stack));
  },
  stranger: async ({ stack }, use) => {
    await use(await createAuthor(stack));
  },
  storageState: async ({ author, stack, baseURL }, use) => {
    await use(signedInState(author, { appOrigin: originOf(baseURL), ...stack }));
  },
  openAs: async ({ browser, contextOptions, stack, baseURL }, use) => {
    const opened: Page[] = [];
    await use(async (author) => {
      const context = await browser.newContext({
        ...contextOptions,
        ...(baseURL !== undefined && { baseURL }),
        storageState: signedInState(author, { appOrigin: originOf(baseURL), ...stack }),
      });
      const page = await context.newPage();
      opened.push(page);
      return page;
    });
    await Promise.all(opened.map(async (page) => await page.context().close()));
  },
});

function originOf(address: string | undefined): string {
  if (address === undefined) {
    throw new Error("playwright.config.ts 에 baseURL 이 없다");
  }
  return new URL(address).origin;
}
