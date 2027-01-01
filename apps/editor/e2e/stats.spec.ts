/** 책 전체의 통계와 내보내기 전에 볼 것(docs/SCREENS.md §9.9). 「이 챕터」는 `find.spec.ts` 가 본다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { expect, type Locator, type Page } from "@playwright/test";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import { seedCover, seedImage } from "./support/images.js";
import { expectSoundScreen, tabTo } from "./support/screen.js";
import { test } from "./support/test.js";

const MANY = 1000;
/** 챕터마다의 글자 수. 웹소설 한 화의 길이다. */
const LENGTH = 5000;
/** 이보다 오래 멈추면 누른 것에 늦게 답한다고 느낀다(ms). */
const LONGEST_PAUSE = 200;

const manuscript = (page: Page): Locator => page.getByRole("textbox", { name: "원고" });
const title = (page: Page): Locator => page.getByRole("textbox", { name: "챕터 제목" });
const panel = (page: Page): Locator => page.getByRole("region", { name: "통계" });
const totals = (page: Page): Locator => panel(page).getByRole("definition");
const bars = (page: Page): Locator =>
  panel(page).getByRole("region", { name: "챕터별 글자 수" }).getByRole("link");
const checks = (page: Page): Locator =>
  panel(page).getByRole("region", { name: "내보내기 전에 볼 것" });
const check = (page: Page, name: RegExp | string): Locator =>
  checks(page).getByRole("button", { name });
const alt = (page: Page): Locator => page.getByRole("textbox", { name: "이미지 설명" });

async function openWholeBook(page: Page): Promise<void> {
  await page.getByRole("button", { name: "통계", exact: true }).press("Enter");
  await panel(page).getByRole("radio", { name: "책 전체" }).click();
}

/** 빈 챕터, 설명이 없는 이미지 둘, 같은 제목이 있고 표지가 없는 책. */
async function seedUnfinished(author: Author) {
  const { projectId, chapterIds } = await seedBook(author, {
    chapters: [
      { title: "1화 돌아온 사람", doc: paragraphs("봄 밤", "비가 그쳤다.") },
      { title: "2화 푸른 문" },
      { title: "3화 편지" },
      { title: "3화 편지", doc: paragraphs("가나다라마바사아자차") },
    ],
  });
  const src = await seedImage(author, projectId);
  const image = (description: string, caption?: string) => ({
    ...{ type: "image", attrs: { src, alt: description } },
    ...(caption !== undefined && { content: [{ type: "text", text: caption }] }),
  });
  const doc = JSON.stringify({
    type: "doc",
    content: [...paragraphs("글").content, image("그림"), image("", "캡션"), image("")],
  });
  await author.convex.mutation(api.chapters.save, {
    ...{ chapterId: chapterIds[2] as Id<"chapters">, doc, baseVersion: 1 },
  });
  return { projectId, chapterIds };
}

const addressOf = (projectId: Id<"projects">, chapterId: Id<"chapters"> | undefined) =>
  `/books/${projectId}/chapters/${chapterId}`;

test("책 전체의 수가 챕터의 합과 같고, 막대를 누르면 그 챕터가 열린다", async ({
  page,
  author,
}) => {
  const { projectId, chapterIds } = await seedUnfinished(author);
  await page.goto(addressOf(projectId, chapterIds[0]));
  await expect(manuscript(page)).toBeVisible();
  await openWholeBook(page);
  await expect(totals(page)).toHaveText(["23", "21", "4", "3"]);
  await expect(bars(page)).toHaveText([/10자$/u, /0자$/u, /3자$/u, /10자$/u]);
  const widths = await bars(page).evaluateAll((links) =>
    links.map((link) => link.querySelector("[style]")?.getBoundingClientRect().width ?? 0),
  );
  expect(widths[0]).toBe(widths[3]);
  expect(widths[1]).toBe(0);
  expect((widths[2] ?? 0) / (widths[0] ?? 1)).toBeCloseTo(0.3, 1);

  await bars(page).nth(3).click();
  await expect(manuscript(page)).toHaveText("가나다라마바사아자차");
  await expect(bars(page).nth(3)).toHaveAttribute("aria-current", "page");
  await expect(bars(page).nth(3)).toBeFocused();
});

test("저장하기 전의 글로 세고, 다른 챕터로 가거나 다시 열어도 맞다", async ({ page, author }) => {
  const { projectId, chapterIds } = await seedUnfinished(author);
  await page.goto(addressOf(projectId, chapterIds[1]));
  await expect(manuscript(page)).toBeVisible();
  await openWholeBook(page);
  await expect(check(page, "빈 챕터")).toHaveText("빈 챕터1개");
  await manuscript(page).focus();
  await page.keyboard.type("새 글");
  await expect(totals(page).first()).toHaveText("26");
  await expect(checks(page)).toContainText("빈 챕터없음");

  await bars(page).first().click();
  await expect(manuscript(page)).toContainText("봄 밤");
  await expect(bars(page).nth(1)).toHaveText(/3자$/u);
  await expect(totals(page).first()).toHaveText("26");

  await page.reload();
  await expect(manuscript(page)).toBeVisible();
  await openWholeBook(page);
  await expect(totals(page)).toHaveText(["26", "23", "4", "3"]);
});

test("볼 것을 누르면 그 자리로 가고, 고치면 목록에서 빠진다", async ({ page, author }) => {
  const { projectId, chapterIds } = await seedUnfinished(author);
  await page.goto(addressOf(projectId, chapterIds[0]));
  await expect(manuscript(page)).toBeVisible();
  await openWholeBook(page);

  await check(page, "빈 챕터").click();
  await checks(page).getByRole("link", { name: "2화 푸른 문" }).click();
  await expect(title(page)).toHaveValue("2화 푸른 문");
  await check(page, "빈 챕터").click();

  // 닫힌 챕터의 이미지면 챕터를 열고 간다.
  await expect(check(page, /^설명이 없는 이미지/u)).toHaveText("설명이 없는 이미지2장");
  await check(page, /^설명이 없는 이미지/u).click();
  await check(page, /2번째 이미지/u).click();
  await expect(title(page)).toHaveValue("3화 편지");
  await expect(manuscript(page)).toBeFocused();
  await expect(alt(page)).toBeInViewport({ ratio: 1 });
  await alt(page).fill("편지 봉투");
  await expect(check(page, /^설명이 없는 이미지/u)).toHaveText("설명이 없는 이미지1장");
  // 열린 챕터의 이미지면 바로 간다.
  await check(page, /3번째 이미지/u).click();
  await expect(alt(page)).toHaveValue("");
  await alt(page).fill("우표");
  await expect(checks(page)).toContainText("설명이 없는 이미지없음");

  await check(page, "같은 제목의 챕터").click();
  await expect(checks(page).getByRole("link")).toHaveText([/3번째 챕터$/u, /4번째 챕터$/u]);
  await checks(page).getByRole("link", { name: "4번째 챕터" }).click();
  await expect(manuscript(page)).toHaveText("가나다라마바사아자차");
  await title(page).fill("4화 비 오는 밤");
  await title(page).press("Enter");
  await expect(checks(page)).toContainText("같은 제목의 챕터없음");

  await check(page, "표지").click();
  await expect(page.getByRole("dialog", { name: "책 정보" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(check(page, "표지")).toBeFocused();
  await seedCover(author, projectId);
  await expect(checks(page)).toContainText("표지있음");
});

test("마우스 없이 책 전체를 보고 설명이 없는 이미지를 고친다", async ({ page, author }) => {
  const { projectId, chapterIds } = await seedUnfinished(author);
  await page.goto(addressOf(projectId, chapterIds[0]));
  await expect(manuscript(page)).toBeVisible();
  await page.getByRole("button", { name: "통계", exact: true }).press("Enter");
  await tabTo(page, panel(page).getByRole("radio", { name: "이 챕터" }));
  await page.keyboard.press("ArrowRight");
  await tabTo(page, check(page, /^설명이 없는 이미지/u));
  await page.keyboard.press("Enter");
  await tabTo(page, check(page, /2번째 이미지/u));
  await page.keyboard.press("Enter");
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.press("Alt+F10");
  await expect(alt(page)).toBeFocused();
  await page.keyboard.type("편지 봉투");
  await expect(check(page, /^설명이 없는 이미지/u)).toHaveText("설명이 없는 이미지1장");
});

test("폭 세 가지와 두 화면색에서 접근성 위반이 없고 가로로 밀리지 않는다", async ({
  page,
  author,
}) => {
  test.setTimeout(90_000);
  const { projectId, chapterIds } = await seedUnfinished(author);
  await author.convex.mutation(api.chapters.rename, {
    ...{ chapterId: chapterIds[1] as Id<"chapters">, title: `아주 긴 제목 ${"봄".repeat(80)}` },
  });
  await page.goto(addressOf(projectId, chapterIds[1]));
  await expect(manuscript(page)).toBeVisible();
  await openWholeBook(page);
  await check(page, "빈 챕터").click();
  await check(page, /^설명이 없는 이미지/u).click();
  await check(page, "같은 제목의 챕터").click();
  await expectSoundScreen(page);
});

test("챕터 1,000개를 세는 동안과 그 뒤에 글을 칠 때 화면이 멈추지 않는다", async ({
  page,
  author,
}, testInfo) => {
  test.setTimeout(240_000);
  const { projectId } = await seedBook(author);
  const line = "가나다 라마바사아 ".repeat(10);
  const long = JSON.stringify(paragraphs(line, ...new Array<string>(49).fill(line)));
  for (let index = 0; index < MANY; index += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: 만든 순서가 책의 순서다
    await author.convex.mutation(api.chapters.create, {
      ...{ projectId, title: `${index + 1}화`, doc: long },
    });
  }
  await page.goto(`/books/${projectId}`);
  await expect(manuscript(page)).toBeVisible();
  await page.getByRole("button", { name: "통계", exact: true }).press("Enter");
  await page.evaluate(() => {
    const pauses: number[] = [];
    Object.assign(globalThis, { pauses });
    let last = performance.now();
    const look = () => {
      const now = performance.now();
      pauses.push(now - last);
      last = now;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  const longestPause = async () =>
    await page.evaluate(() => {
      const { pauses } = globalThis as unknown as { pauses: number[] };
      return Math.round(Math.max(...pauses.splice(0)));
    });
  const start = Date.now();
  await panel(page).getByRole("radio", { name: "책 전체" }).click();
  await expect(totals(page).first()).toHaveText((MANY * LENGTH).toLocaleString("ko-KR"), {
    timeout: 60_000,
  });
  const took = Date.now() - start;
  const counting = await longestPause();
  await expect(totals(page).nth(2)).toHaveText("1,000");
  await expect(bars(page)).toHaveCount(20);
  await panel(page).getByRole("button", { name: "더 보기 · 980개 남음" }).click();
  await expect(bars(page)).toHaveCount(100);

  await longestPause();
  await manuscript(page).focus();
  await page.keyboard.type("봄밤에 만난 사람", { delay: 30 });
  await expect(totals(page).first()).toHaveText((MANY * LENGTH + 9).toLocaleString("ko-KR"));
  const typing = await longestPause();
  testInfo.annotations.push({
    type: "가장 오래 멈춘 시간(ms)",
    description: JSON.stringify({ took, counting, typing }),
  });
  expect(counting).toBeLessThan(LONGEST_PAUSE);
  expect(typing).toBeLessThan(LONGEST_PAUSE);
});
