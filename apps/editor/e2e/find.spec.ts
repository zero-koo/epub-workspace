import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { api } from "@epub/backend/convex/_generated/api.js";
import type { ChapterDoc } from "@epub/chapter";
import { expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, type SeededChapter, seedBook } from "./support/books.js";
import { browserConvex } from "./support/browserConvex.js";
import { seedImage } from "./support/images.js";
import { controlNetwork } from "./support/network.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

const NFC_AND_NFD = join(import.meta.dirname, "../../../fixtures/synthetic/nfc-vs-nfd-hangul.epub");
const MANY = 1000;
const SHOWN = 50;
const LONGEST = 250_000;
const PARAGRAPH = 1000;
/** 입력에서 화면까지의 예산(docs/REQUIREMENTS.md §8). */
const TYPING_BUDGET = 50;

const manuscript = (page: Page): Locator => page.getByRole("textbox", { name: "원고" });
const panel = (page: Page, name: "찾기와 바꾸기" | "통계"): Locator =>
  page.getByRole("region", { name });
const field = (page: Page): Locator => page.getByRole("textbox", { name: "찾는 말" });
const inChapter = (page: Page): Locator => page.getByRole("region", { name: "이 챕터" });
const place = (page: Page): Locator => inChapter(page).getByRole("status");
const titles = (page: Page): Locator =>
  page.getByRole("region", { name: "챕터 제목" }).getByRole("link");
/** 지금 보는 자리. 마크에 걸치면 여러 조각이다. */
const current = (page: Page): Locator => manuscript(page).locator(".bg-found-current");
const railButton = (page: Page, name: "검색" | "통계"): Locator =>
  page.getByRole("button", { name, exact: true });
const statOf = (page: Page, label: string): Locator =>
  panel(page, "통계").getByRole("definition").nth(LABELS.indexOf(label));
const LABELS = ["글자 수(공백 포함)", "글자 수(공백 제외)", "단어 수", "문단 수", "이미지 수"];

async function openBook(page: Page, author: Author, chapters: SeededChapter[], index = 0) {
  const { projectId, chapterIds } = await seedBook(author, { chapters });
  await page.goto(`/books/${projectId}/chapters/${chapterIds[index]}`);
  await expect(manuscript(page)).toBeVisible();
  return { projectId, chapterIds };
}

/** 앱은 브라우저의 이름으로 Mac 을 가린다. Playwright 의 webkit 은 어디서나 Mac 이라고 한다. */
const findShortcut = (browserName: string) =>
  browserName === "webkit" ? "Meta+KeyF" : "Control+KeyF";

/** 입력기로 친다. 묶음마다 마지막 글자로 조합을 끝낸다. */
async function compose(page: Page, words: string[][]): Promise<void> {
  const ime = await page.context().newCDPSession(page);
  for (const steps of words) {
    for (const text of steps) {
      // biome-ignore lint/performance/noAwaitInLoops: 사람이 치는 차례다
      await ime.send("Input.imeSetComposition", {
        ...{ text, selectionStart: text.length, selectionEnd: text.length },
      });
    }
    await ime.send("Input.insertText", { text: steps.at(-1) ?? "" });
  }
}

/** 원고에 한 글자를 넣고 브라우저가 다음 일을 받을 때까지의 시간(ms). 여러 번 잰 가운데 값이다. */
async function typingDelay(page: Page): Promise<number> {
  await manuscript(page).focus();
  return await page.evaluate(async () => {
    const delays: number[] = [];
    for (let key = 0; key < 15; key += 1) {
      const { port1, port2 } = new MessageChannel();
      const isFree = new Promise((resolve) => {
        port1.onmessage = resolve;
      });
      const start = performance.now();
      document.execCommand("insertText", false, "글");
      port2.postMessage(null);
      // biome-ignore lint/performance/noAwaitInLoops: 한 글자씩 친다
      await isFree;
      delays.push(performance.now() - start);
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    return delays.toSorted((a, b) => a - b)[7] ?? Number.POSITIVE_INFINITY;
  });
}

/** 문단 예순 개 가운데 다섯째마다 찾을 말이 있다. */
const twelveMatches = (): ChapterDoc => {
  const [first = "", ...rest] = Array.from({ length: 60 }, (_, index) =>
    index % 5 === 0 ? `${index}번째 봄밤` : `${index}번째 문단`,
  );
  return paragraphs(first, ...rest);
};

/** 폭을 바꾼 뒤 배치가 따라올 때까지 기다린다. */
const expectNotSideways = async (page: Page): Promise<void> =>
  await expect
    .poll(async () => await page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(0);

test("가져온 책의 NFD 본문에서 NFC 로 친 말을 찾고 원래 글자에 표시한다", async ({
  page,
  stack,
}) => {
  test.setTimeout(60_000);
  await page.goto("/");
  const convex = await browserConvex(page, stack.convexUrl);
  const source = await readFile(NFC_AND_NFD);
  const { importId, uploadUrl } = await convex.action(api.imports.requestUpload, {
    byteSize: source.length,
    requestKey: "find",
  });
  expect(await convex.upload(uploadUrl ?? "", source)).toBe(200);
  await convex.action(api.imports.begin, { importId });
  const progress = async () => (await convex.query(api.imports.get, { importId })).progress;
  await expect.poll(progress, { timeout: 20_000 }).toMatchObject({ status: "done" });
  const done = await progress();
  if (done.status !== "done") {
    throw new Error("가져오기가 끝나지 않았다");
  }
  const chapters = await convex.query(api.chapters.list, { projectId: done.projectId });
  // 픽스처의 첫 챕터에는 「각주와 한글」이 NFC 와 NFD 로 한 번씩 있다.
  await page.goto(`/books/${done.projectId}/chapters/${chapters[0]?._id}`);
  await expect(manuscript(page)).toBeVisible();
  await railButton(page, "검색").press("Enter");
  await field(page).fill("한글".normalize("NFC"));
  await expect(place(page)).toHaveText("1 / 2");

  const marked = async () => await current(page).evaluate(({ textContent }) => textContent);
  const seen = [await marked()];
  await field(page).press("Enter");
  await expect(place(page)).toHaveText("2 / 2");
  seen.push(await marked());
  expect(seen).toEqual(["한글".normalize("NFD"), "한글".normalize("NFC")]);
});

test("앞뒤로 옮기면 그 자리가 보이고 몇 번째인지 맞다. 저장된 글은 그대로다", async ({
  page,
  author,
}) => {
  const { chapterIds } = await openBook(page, author, [{ title: "1화", doc: twelveMatches() }]);
  await railButton(page, "검색").press("Enter");
  await field(page).fill("봄밤");
  await expect(place(page)).toHaveText("1 / 12");
  await expect(manuscript(page).locator(".bg-found")).toHaveCount(11);

  const look = async (position: number) => {
    await expect(place(page)).toHaveText(`${position} / 12`);
    await expect(current(page)).toBeInViewport({ ratio: 1 });
    await expect(
      manuscript(page).locator("p", { has: page.locator(".bg-found-current") }),
    ).toHaveText(`${(position - 1) * 5}번째 봄밤`);
  };
  await field(page).press("Enter");
  await look(2);
  await inChapter(page).getByRole("button", { name: "다음" }).press("Enter");
  await look(3);
  await field(page).press("Shift+Enter");
  await look(2);
  await inChapter(page).getByRole("button", { name: "이전" }).press("Enter");
  await look(1);
  await field(page).press("Shift+Enter");
  await look(12);

  const [chapterId] = chapterIds;
  expect(chapterId && (await author.convex.query(api.chapters.currentVersion, { chapterId }))).toBe(
    2,
  );
});

test("챕터 1,000개에서 제목으로 찾아 연다", async ({ page, author }) => {
  test.setTimeout(120_000);
  await openBook(
    page,
    author,
    Array.from({ length: MANY }, (_, index) => ({ title: `${index + 1}화` })),
  );
  await railButton(page, "검색").press("Enter");
  await field(page).fill("화");
  await expect(titles(page)).toHaveCount(5);
  await page.getByRole("button", { name: "더 보기 · 995개 남음" }).press("Enter");
  await expect(titles(page)).toHaveCount(SHOWN);
  await field(page).fill("987");
  await expect(titles(page)).toHaveText(["987화"]);
  await titles(page).press("Enter");
  await expect(page.getByRole("textbox", { name: "챕터 제목" })).toHaveValue("987화");
  await expect(titles(page)).toHaveAttribute("aria-current", "page");
});

test("마우스 없이 찾고, 고치고, 다른 챕터를 연다", async ({ page, author, browserName }) => {
  await openBook(page, author, [
    { title: "1화", doc: paragraphs("봄밤에 만난 사람", "가을") },
    { title: "외전 봄밤", doc: paragraphs("그 봄밤") },
  ]);
  await manuscript(page).focus();
  await page.keyboard.press(findShortcut(browserName));
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("봄밤");
  await expect(place(page)).toHaveText("1 / 1");

  // 닫으면 원고로 돌아가고 커서는 찾은 말 뒤에 있다.
  await page.keyboard.press("Escape");
  await expect(panel(page, "찾기와 바꾸기")).toHaveCount(0);
  await expect(manuscript(page)).toBeFocused();
  await expect(current(page)).toHaveCount(0);
  await page.keyboard.type("!");
  await expect(manuscript(page).locator("p").first()).toHaveText("봄밤!에 만난 사람");

  await page.keyboard.press(findShortcut(browserName));
  await page.keyboard.type("봄밤");
  await titles(page).press("Enter");
  await expect(manuscript(page)).toHaveText("그 봄밤");
  // 새 원고에서도 이어서 찾는다.
  await expect(place(page)).toHaveText("1 / 1");
  await page.keyboard.press(findShortcut(browserName));
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(manuscript(page)).toBeFocused();
  // Safari 에서 TipTap 은 원고에 초점을 곧바로 주고 다음 프레임에 한 번 더 준다. 그 전에 누르면 초점을 도로 가져간다.
  await page.evaluate(() => new Promise(requestAnimationFrame));

  await railButton(page, "통계").press("Enter");
  await expect(statOf(page, "단어 수")).toHaveText("2");
  await page.keyboard.press("Escape");
  await expect(panel(page, "통계")).toHaveCount(0);
  await expect(railButton(page, "통계")).toBeFocused();
});

test("긴 원고에서 닫아도 찾은 자리가 그대로 보인다", async ({ page, author, browserName }) => {
  await openBook(page, author, [{ title: "1화", doc: twelveMatches() }]);
  await manuscript(page).focus();
  await page.keyboard.press(findShortcut(browserName));
  await page.keyboard.type("봄밤");
  await page.keyboard.press("Shift+Enter");
  await expect(place(page)).toHaveText("12 / 12");
  await page.keyboard.press("Escape");
  await expect(manuscript(page)).toBeFocused();
  await expect(manuscript(page).getByText("55번째 봄밤")).toBeInViewport({ ratio: 1 });
});

test("입력 칸에서 조합해 쳐도 첫 자리부터 본다", async ({ page, author, browserName }) => {
  test.skip(browserName !== "chromium", "입력기를 흉내 내는 길이 chromium 에만 있다");
  await openBook(page, author, [
    { title: "1화", doc: paragraphs("봄밤 하나", "봄밤 둘", "봄밤 셋") },
  ]);
  await railButton(page, "검색").press("Enter");
  await expect(field(page)).toBeFocused();
  await compose(page, [
    ["ㅂ", "보", "봄"],
    ["ㅂ", "바", "밤"],
  ]);
  await expect(field(page)).toHaveValue("봄밤");
  await expect(place(page)).toHaveText("1 / 3");
});

test("누른 버튼에 초점을 주지 않는 Safari 에서도 닫으면 그 버튼으로 돌아간다", async ({
  page,
  author,
}) => {
  await openBook(page, author, [{ title: "1화", doc: paragraphs("하나") }]);
  await manuscript(page).focus();
  await railButton(page, "통계").dispatchEvent("pointerdown");
  await railButton(page, "통계").dispatchEvent("click");
  await expect(panel(page, "통계")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(railButton(page, "통계")).toBeFocused();
});

test("다음 챕터의 본문이 오지 않은 동안 앞 챕터의 결과를 보이지 않는다", async ({
  context,
  page,
  author,
}) => {
  const network = await controlNetwork(context);
  await openBook(page, author, [
    { title: "1화", doc: paragraphs("화요일의 화") },
    { title: "2화", doc: paragraphs("화") },
  ]);
  await railButton(page, "검색").press("Enter");
  await field(page).fill("화");
  await expect(place(page)).toHaveText("1 / 2");
  await network.cut();
  await titles(page).nth(1).press("Enter");
  await expect(inChapter(page)).toContainText("본문이 열리면 찾습니다.");
  await network.restore();
  await expect(place(page)).toHaveText("1 / 1", { timeout: 20_000 });
});

test("통계가 상태 줄과 같고, 쓰는 대로 바뀐다", async ({ page, author }) => {
  const { projectId, chapterIds } = await seedBook(author, { chapters: [{ title: "1화" }] });
  const [chapterId] = chapterIds;
  if (chapterId === undefined) {
    throw new Error("챕터가 없다");
  }
  const src = await seedImage(author, projectId);
  const doc: ChapterDoc = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "봄 밤" }] },
      { type: "paragraph" },
      { type: "image", attrs: { src, alt: "그림" }, content: [{ type: "text", text: "𠮷" }] },
    ],
  };
  await author.convex.mutation(api.chapters.save, {
    ...{ chapterId, doc: JSON.stringify(doc), baseVersion: 1 },
  });
  await page.goto(`/books/${projectId}/chapters/${chapterId}`);
  await expect(manuscript(page)).toBeVisible();
  await railButton(page, "통계").press("Enter");
  const numbers = panel(page, "통계").getByRole("definition");
  await expect(numbers).toHaveText(["4", "3", "3", "1", "1"]);
  await expect(panel(page, "통계")).toContainText("한 챕터는 25만 자까지입니다");
  await expect(page.getByRole("contentinfo")).toContainText("4자");

  await manuscript(page).focus();
  await page.keyboard.type("새 ");
  await expect(numbers).toHaveText(["6", "4", "4", "1", "1"]);
  await expect(page.getByRole("contentinfo")).toContainText("6자");
});

test("25만 자 챕터에서 통계와 찾기를 열어 두고 쳐도 입력이 밀리지 않는다", async ({
  page,
  author,
}, testInfo) => {
  test.setTimeout(60_000);
  const line = "가나다 라마바사아 ".repeat(PARAGRAPH / 10);
  const [first, ...rest] = Array.from({ length: LONGEST / PARAGRAPH - 1 }, () => line);
  await openBook(page, author, [{ title: "1화", doc: paragraphs(first ?? line, ...rest) }]);
  const characters = LONGEST - PARAGRAPH;
  const closed = await typingDelay(page);

  await railButton(page, "통계").press("Enter");
  const withStats = await typingDelay(page);
  await expect(statOf(page, "글자 수(공백 포함)")).toHaveText(
    (characters + 30).toLocaleString("ko-KR"),
  );

  await railButton(page, "검색").press("Enter");
  await field(page).fill("라마바");
  await expect(place(page)).toHaveText(/ \/ 24,900$/u);
  await field(page).press("Enter");
  await expect(current(page)).toBeInViewport({ ratio: 1 });
  const withFind = await typingDelay(page);

  await panel(page, "찾기와 바꾸기").getByRole("textbox", { name: "바꿀 말" }).fill("라마다");
  await expect(
    panel(page, "찾기와 바꾸기").getByRole("button", { name: "24,900곳 바꾸기" }),
  ).toBeEnabled();
  const withReplacement = await typingDelay(page);

  testInfo.annotations.push({
    type: "입력 지연(ms)",
    description: JSON.stringify({ closed, withStats, withFind, withReplacement }),
  });
  expect(withStats).toBeLessThan(TYPING_BUDGET);
  expect(withFind).toBeLessThan(TYPING_BUDGET);
  expect(withReplacement).toBeLessThan(TYPING_BUDGET);
});

test("찾기를 열어 둔 채 찾는 말을 조합해 쳐도 글자가 깨지지 않는다", async ({
  page,
  author,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "입력기를 흉내 내는 길이 chromium 에만 있다");
  await openBook(page, author, [{ title: "1화", doc: paragraphs("봄 그리고 봄") }]);
  await railButton(page, "검색").press("Enter");
  await field(page).fill("하");
  await expect(place(page)).toHaveText("찾는 말이 없습니다.");
  await manuscript(page).focus();
  await compose(page, [
    ["ㅎ", "하", "한"],
    ["ㅎ", "하"],
  ]);
  await expect(manuscript(page)).toHaveText("한하봄 그리고 봄");
  await expect(place(page)).toHaveText("1 / 1");
  await expect(current(page)).toHaveText("하");
});

test("본문을 열 수 없는 챕터에서도 제목으로 찾아 다른 챕터를 연다", async ({ page, author }) => {
  const { projectId, chapterIds } = await seedBook(author, {
    chapters: [{ title: "1화" }, { title: "2화", doc: paragraphs("하나") }],
  });
  const [gone] = chapterIds;
  if (gone === undefined) {
    throw new Error("챕터가 없다");
  }
  await author.convex.mutation(api.chapters.remove, { chapterId: gone });
  await page.goto(`/books/${projectId}/chapters/${gone}`);
  await railButton(page, "검색").press("Enter");
  await field(page).fill("외전");
  await expect(inChapter(page)).toContainText("본문이 열리면 찾습니다.");
  await expect(titles(page)).toHaveCount(0);
  await field(page).fill("2화");
  await titles(page).press("Enter");
  await expect(manuscript(page)).toHaveText("하나");
  await expect(place(page)).toHaveText("찾는 말이 없습니다.");
});

test("폭 세 가지와 두 화면색에서 접근성 위반이 없고 가로로 밀리지 않는다", async ({
  page,
  author,
}) => {
  test.setTimeout(90_000);
  await openBook(page, author, [
    { title: `아주 긴 제목 봄밤 ${"봄".repeat(80)}`, doc: twelveMatches() },
    { title: "봄밤", doc: paragraphs("하나") },
  ]);
  await railButton(page, "검색").press("Enter");
  await field(page).fill("봄밤");
  await field(page).press("Enter");
  await expect(place(page)).toHaveText("2 / 12");
  await atEachWidth(page, async () => {
    await expectNotSideways(page);
    await expect(current(page)).toBeVisible();
    await expectAccessible(page);
  });
  await railButton(page, "통계").press("Enter");
  await atEachWidth(page, async () => {
    await expect(panel(page, "통계")).toBeVisible();
    await expectNotSideways(page);
    await expectAccessible(page);
  });
});

test("좁은 창에서는 서랍에서 찾기를 열고, 닫으면 서랍을 연 버튼으로 간다", async ({
  page,
  author,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await openBook(page, author, [{ title: "1화", doc: twelveMatches() }]);
  await page.getByRole("button", { name: "챕터", exact: true }).press("Enter");
  await railButton(page, "검색").press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await field(page).fill("봄밤");
  await field(page).press("Shift+Enter");
  await expect(place(page)).toHaveText("12 / 12");
  await expect(current(page)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "챕터", exact: true })).toBeFocused();
});
