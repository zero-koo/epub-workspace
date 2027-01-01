/** 챕터 나누기와 합치기(docs/SCREENS.md §9.2, §10). 본문을 가르고 잇는 규칙은 `packages/chapter` 의 테스트가 본다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, type SeededChapter, seedBook } from "./support/books.js";
import { controlNetwork } from "./support/network.js";
import { test } from "./support/test.js";

const manuscript = (page: Page): Locator => page.getByRole("textbox", { name: "원고" });
const titleField = (page: Page): Locator => page.getByRole("textbox", { name: "챕터 제목" });
const list = (page: Page): Locator => page.getByRole("navigation", { name: "챕터", exact: true });
const links = (page: Page): Locator => list(page).getByRole("link");
const problem = (page: Page): Locator =>
  page.getByRole("alert").filter({ hasText: "챕터를 나누지 않았습니다." });

async function openBook(page: Page, author: Author, chapters: SeededChapter[], index = 0) {
  const { projectId, chapterIds } = await seedBook(author, { chapters });
  const address = (at: number) => `/books/${projectId}/chapters/${chapterIds[at]}`;
  await page.goto(address(index));
  await expect(manuscript(page)).toBeVisible();
  /** 챕터마다 제목과 문단의 글. */
  const saved = async () => {
    const all = await author.convex.query(api.chapters.list, { projectId });
    return await Promise.all(
      all.map(async ({ _id, title }) => [title, ...(await textsOf(author, _id))]),
    );
  };
  return { chapterIds, address, saved };
}

async function textsOf({ convex }: Author, chapterId: Id<"chapters">): Promise<string[]> {
  const { doc } = await convex.query(api.chapters.getBody, { chapterId });
  const { content } = JSON.parse(doc) as { content: { content?: { text: string }[] }[] };
  return content.map((block) => (block.content ?? []).map(({ text }) => text).join(""));
}

/** 커서를 `block` 번째 문단의 `offset` 글자 뒤에 둔다. */
async function placeCaret(page: Page, block: number, offset: number): Promise<void> {
  await expect(async () => {
    await manuscript(page).focus();
    const isKept = await manuscript(page).evaluate(
      async (element, [at, to]) => {
        const node = element.children.item(at)?.firstChild ?? null;
        getSelection()?.collapse(node, to);
        await new Promise((resolve) => setTimeout(resolve, 50));
        return getSelection()?.anchorNode === node && getSelection()?.anchorOffset === to;
      },
      [block, offset] as const,
    );
    expect(isKept).toBe(true);
  }).toPass({ timeout: 10_000 });
}

/** 줄의 메뉴를 키보드로 열어 합친다. */
async function merge(page: Page, title: string): Promise<void> {
  await list(page).getByRole("link", { name: title, exact: true }).press("Shift+F10");
  await page.getByRole("menuitem", { name: "앞 챕터에 합치기" }).press("Enter");
}

/** 키보드로 버전 기록을 열어 메모가 `memo` 인 글을 현재로 복원한다. */
async function restore(page: Page, title: string, memo: string | RegExp): Promise<void> {
  await list(page).getByRole("link", { name: title, exact: true }).press("Shift+F10");
  await page.getByRole("menuitem", { name: "버전 기록" }).press("Enter");
  const history = page.getByRole("dialog", { name: `버전 기록 · ${title}` });
  await expectAccessible(page);
  const option = history.getByRole("option", { name: memo });
  await history.getByRole("listbox", { name: "버전 기록" }).focus();
  await expect(async () => {
    await page.keyboard.press("ArrowDown");
    await expect(option).toHaveAttribute("aria-selected", "true", { timeout: 200 });
  }).toPass();
  const button = history.getByRole("button", { name: "현재로 복원" });
  await expect(button).toBeEnabled();
  await button.press("Enter");
  await expect(history).toBeHidden();
}

test("마우스 없이 커서 자리에서 나누고, 다시 합치고, 나누기 전의 글로 되돌린다", async ({
  page,
  author,
}) => {
  const { address, saved } = await openBook(page, author, [
    { title: "1화", doc: paragraphs("하나", "둘과 셋", "넷") },
    { title: "2화", doc: paragraphs("다섯") },
  ]);
  await placeCaret(page, 1, 2);
  await page.keyboard.press("ControlOrMeta+Enter");

  await expect(titleField(page)).toBeFocused();
  await expect(titleField(page)).toHaveValue("1화 (2)");
  await expect(links(page)).toHaveText(["1화", "1화 (2)", "2화"]);
  await expect(links(page).nth(1)).toHaveAttribute("aria-current", "page");
  expect(await saved()).toEqual([
    ["1화", "하나", "둘과"],
    ["1화 (2)", " 셋", "넷"],
    ["2화", "다섯"],
  ]);
  await expect(page.getByRole("status", { name: "알림" })).toContainText(
    "나누기 전의 글은 앞 챕터의 버전 기록에 있습니다.",
  );
  await expectAccessible(page);

  await merge(page, "1화 (2)");
  await expect(page).toHaveURL(new RegExp(`^[^?]*${address(0)}`, "u"));
  await expect(links(page)).toHaveText(["1화", "2화"]);
  await expect(manuscript(page)).toBeFocused();
  // 커서가 이어진 자리에 있다.
  expect(await page.evaluate(() => getSelection()?.anchorNode?.textContent)).toBe(" 셋");
  expect(await saved()).toEqual([
    ["1화", "하나", "둘과", " 셋", "넷"],
    ["2화", "다섯"],
  ]);

  await restore(page, "1화", "나누기 전의 글");
  await expect(manuscript(page)).toHaveText("하나둘과 셋넷");
});

test("빈 문단의 「+」에서 나누고, 뒤쪽이 제목으로 시작하면 그것이 챕터 제목이다", async ({
  page,
  author,
}) => {
  const { saved } = await openBook(page, author, [
    {
      title: "1화",
      doc: {
        type: "doc",
        content: [
          ...paragraphs("앞").content,
          { type: "paragraph" },
          { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "둘째 밤" }] },
          ...paragraphs("뒤").content,
        ],
      },
    },
  ]);
  await expect(async () => {
    await manuscript(page).focus();
    await manuscript(page).evaluate((element) =>
      getSelection()?.collapse(element.children.item(1), 0),
    );
    await expect(page.getByRole("button", { name: "넣기", exact: true })).toBeVisible({
      timeout: 500,
    });
  }).toPass();
  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "이미지" })).toBeFocused();
  await expectAccessible(page);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");

  await expect(titleField(page)).toHaveValue("둘째 밤");
  await expect(titleField(page)).toBeFocused();
  expect(await saved()).toEqual([
    ["1화", "앞", ""],
    ["둘째 밤", "둘째 밤", "뒤"],
  ]);
});

test("나눌 수 없는 자리면 까닭을 알리고 커서는 그 자리에 있다", async ({ page, author }) => {
  const { saved } = await openBook(page, author, [{ title: "1화", doc: paragraphs("하나", "둘") }]);
  await placeCaret(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(problem(page)).toContainText("커서 앞이나 뒤에 글이 없습니다.");
  await expect(manuscript(page)).toBeFocused();
  await expectAccessible(page);
  await page.getByRole("button", { name: "닫기", exact: true }).press("Enter");
  await expect(problem(page)).toHaveCount(0);
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("영");
  await expect.poll(saved).toEqual([["1화", "영하나", "둘"]]);
});

test("끊긴 동안에는 나누지도 합치지도 않고, 쓴 글이 남아 이어지면 저장된다", async ({
  page,
  author,
  context,
}) => {
  const network = await controlNetwork(context);
  const { saved } = await openBook(
    page,
    author,
    [
      { title: "1화", doc: paragraphs("하나") },
      { title: "2화", doc: paragraphs("둘", "셋") },
    ],
    1,
  );
  await placeCaret(page, 1, 0);
  await network.cut();
  await page.keyboard.type("새 ");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(problem(page)).toContainText("서버와 이어지지 않아 나누지 않았습니다.");
  await merge(page, "2화 저장 안 됨");
  await expect(list(page).getByRole("alert")).toContainText(
    "서버와 이어지지 않아 합치지 않았습니다.",
  );
  await expectAccessible(page);
  await expect(manuscript(page)).toHaveText("둘새 셋");
  await network.restore();
  await expect.poll(saved, { timeout: 20_000 }).toEqual([
    ["1화", "하나"],
    ["2화", "둘", "새 셋"],
  ]);
});

test("다른 탭에서 먼저 저장했으면 나누지도 합치지도 않고 두 글이 모두 남는다", async ({
  page,
  author,
  context,
}) => {
  const network = await controlNetwork(context);
  const { chapterIds, saved } = await openBook(
    page,
    author,
    [
      { title: "1화", doc: paragraphs("하나") },
      { title: "2화", doc: paragraphs("둘", "셋") },
    ],
    1,
  );
  await placeCaret(page, 1, 0);
  await network.cut();
  await page.keyboard.type("새 ");
  await author.convex.mutation(api.chapters.save, {
    ...{ chapterId: chapterIds[1]!, baseVersion: 2 },
    doc: JSON.stringify(paragraphs("다른 탭의 글")),
  });
  await network.restore();
  await expect(page.getByText("이 챕터가 다른 탭이나 기기에서 먼저 저장되었습니다.")).toBeVisible({
    timeout: 20_000,
  });
  const untouched = await saved();

  // 충돌을 고르기 전에는 원고가 멈춰 있을 수 있다. 어느 쪽이든 아무것도 바뀌지 않는다.
  await manuscript(page).press("ControlOrMeta+Enter");
  await merge(page, "2화 저장 안 됨");
  await expect(list(page).getByRole("alert")).toContainText(
    "『2화』에 저장하지 못한 글이 있어 합치지 않았습니다.",
  );
  await expect(manuscript(page)).toHaveText("둘새 셋");
  expect(await saved()).toEqual(untouched);
  expect(untouched).toEqual([
    ["1화", "하나"],
    ["2화", "다른 탭의 글"],
  ]);
});

test("너무 길어 저장할 수 없는 챕터를 나누면 두 쪽이 모두 저장된다", async ({ page, author }) => {
  const [first, second] = ["가".repeat(150_000), "나".repeat(90_000)];
  const added = "다".repeat(20_000);
  const { saved } = await openBook(page, author, [
    { title: "1화", doc: paragraphs(first, second) },
  ]);
  await placeCaret(page, 1, 0);
  await page.keyboard.insertText(added);
  await expect(page.getByText("저장할 수 없습니다.", { exact: true })).toBeVisible();
  await placeCaret(page, 1, 0);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(titleField(page)).toHaveValue("1화 (2)");
  const isWhole = (await saved()).every(([title, text]) =>
    title === "1화" ? text === first : text === added + second,
  );
  expect(isWhole).toBe(true);
  await expect(links(page)).toHaveText(["1화", "1화 (2)"]);

  // 저장된 글이라 이 기기의 글로 되살리라고 묻지 않는다.
  await links(page).first().press("Enter");
  await expect(titleField(page)).toHaveValue("1화");
  await expect(manuscript(page)).toBeVisible();
  await page.reload();
  await expect(manuscript(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "되살리기" })).toHaveCount(0);
});

test("합친 글이 상한을 넘으면 아무것도 바꾸지 않고 까닭을 알린다", async ({ page, author }) => {
  const { address } = await openBook(
    page,
    author,
    [
      { title: "1화", doc: paragraphs("가".repeat(150_000)) },
      { title: "2화", doc: paragraphs("나".repeat(150_000)) },
    ],
    1,
  );
  await merge(page, "2화");
  await expect(list(page).getByRole("alert")).toHaveText(
    "합치면 챕터가 너무 깁니다. 한 챕터는 25만 자까지입니다. 아무것도 바꾸지 않았습니다.",
  );
  await expectAccessible(page);
  await expect(links(page)).toHaveText(["1화", "2화"]);
  await expect(page).toHaveURL(address(1));
  await expect(manuscript(page)).toHaveAttribute("contenteditable", "true");
});

test("다음 챕터를 지금 챕터에 합치면 쓰던 글까지 이어지고 초점은 앞 줄로 간다", async ({
  page,
  author,
}) => {
  const { address, saved } = await openBook(page, author, [
    { title: "1화", doc: paragraphs("하나") },
    { title: "2화", doc: paragraphs("둘") },
    { title: "3화", doc: paragraphs("셋") },
  ]);
  await placeCaret(page, 0, 2);
  await page.keyboard.type("!");
  await merge(page, "2화");
  await expect(links(page)).toHaveText(["1화", "3화"]);
  await expect(links(page).first()).toBeFocused();
  await expect(manuscript(page)).toHaveText("하나!둘");
  await expect(page).toHaveURL(address(0));
  await expect(page.getByText("다른 곳에서 저장한 글을 불러왔습니다.")).toHaveCount(0);
  // 이어 쓴 글도 저장된다.
  await placeCaret(page, 1, 1);
  await page.keyboard.type("?");
  await expect.poll(saved).toEqual([
    ["1화", "하나!", "둘?"],
    ["3화", "셋"],
  ]);

  await restore(page, "1화", "『2화』 합치기 전의 글");
  await expect(manuscript(page)).toHaveText("둘");
  await restore(page, "1화", /(?<!』 )합치기 전의 글/u);
  await expect(manuscript(page)).toHaveText("하나!");
});

test("저장하지 못한 글이 남은 챕터를 다른 곳에서 합쳐도 그 글을 서재에서 되살린다", async ({
  page,
  author,
  context,
}) => {
  const network = await controlNetwork(context);
  const { chapterIds, saved } = await openBook(
    page,
    author,
    [
      { title: "1화", doc: paragraphs("하나") },
      { title: "2화", doc: paragraphs("둘") },
    ],
    1,
  );
  const [into, chapterId] = [chapterIds[0]!, chapterIds[1]!];
  await placeCaret(page, 0, 0);
  await network.cut();
  await page.keyboard.type("못 간 글 ");
  const doc = JSON.stringify(paragraphs("다른 탭의 글"));
  await author.convex.mutation(api.chapters.save, { chapterId, baseVersion: 2, doc });
  await network.restore();
  await expect(page.getByText("이 챕터가 다른 탭이나 기기에서 먼저 저장되었습니다.")).toBeVisible({
    timeout: 20_000,
  });
  await links(page).first().press("Enter");
  await expect(titleField(page)).toHaveValue("1화");
  await expect(manuscript(page)).toBeVisible();

  await author.convex.mutation(api.chapterOps.merge, { chapterId, into });
  await expect(links(page)).toHaveText(["1화"]);
  await expect(manuscript(page)).toHaveText("하나다른 탭의 글");

  await page.goto("/");
  await expect(page.getByText("저장하지 못한 글이 1개 있습니다")).toBeVisible();
  await page.getByRole("button", { name: "보기", exact: true }).press("Enter");
  await page
    .getByRole("dialog", { name: "저장하지 못한 글" })
    .getByRole("button", { name: "새 챕터로 되살리기" })
    .press("Enter");
  await expect(manuscript(page)).toHaveText("못 간 글 둘");
  await expect.poll(saved).toEqual([
    ["1화", "하나", "다른 탭의 글"],
    ["2화", "못 간 글 둘"],
  ]);
});
