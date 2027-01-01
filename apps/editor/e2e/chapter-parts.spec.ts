/** 챕터를 부로 묶기(docs/SCREENS.md §10). 목차를 고치는 규칙은 `packages/backend/tests/parts.test.ts` 가 본다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import { expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, type SeededBook, seedBook } from "./support/books.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

/** 부의 이름과 그 안의 챕터. 이름이 `null` 이면 첫 부의 앞이다. */
type Block = [name: string | null, ...chapters: string[]];

const MANY_PARTS = 20;
const MANY_IN_PART = 50;

const listOf = (page: Page): Locator => page.getByRole("navigation", { name: "챕터", exact: true });
const linkOf = (page: Page, title: string): Locator =>
  listOf(page).getByRole("link", { name: title, exact: true });
const partOf = (page: Page, title: string): Locator =>
  listOf(page).getByRole("button", { name: new RegExp(`^${title} 챕터 `, "u") });
const statusOf = (page: Page): Locator => listOf(page).getByRole("status");
/** 보이는 줄마다 글. 부는 이름과 챕터 수다. */
const lines = (page: Page): Locator =>
  listOf(page).locator("li :is(a, button[aria-expanded]:not([aria-haspopup]))");
/** 부의 줄의 글. 보이는 수와 읽어 주는 수가 이어진다. */
const partLine = (title: string, count: number) => `${title}${count}챕터 ${count}개`;
const lineOf = (focusable: Locator): Locator => focusable.locator("xpath=ancestor::li");
/** 이름 뒤에 단축키가 붙는다. */
const itemOf = (page: Page, name: string): Locator =>
  page.getByRole("menuitem", { name: new RegExp(`^${name}`, "u") });
const nameField = (page: Page): Locator => page.getByRole("textbox", { name: "부 이름" });

/** 책을 심고 `current` 번째 챕터를 연다. */
async function openBook(
  page: Page,
  author: Author,
  blocks: Block[],
  current = 0,
): Promise<SeededBook> {
  const book = await seedBook(author, {
    chapters: blocks.flatMap(([, ...titles]) =>
      titles.map((title) => ({ title, doc: paragraphs(`${title}의 글`) })),
    ),
  });
  const { projectId, chapterIds } = book;
  let at = 0;
  for (const [title, ...titles] of blocks) {
    const from = chapterIds[titles.length === 0 ? chapterIds.length : at];
    at += titles.length;
    if (title !== null) {
      // biome-ignore lint/performance/noAwaitInLoops: 부는 그 챕터부터 책의 끝까지를 담아 앞에서부터 만든다
      await author.convex.mutation(api.parts.create, {
        ...{ projectId, title },
        ...(from !== undefined && { from }),
      });
    }
  }
  await page.goto(`/books/${projectId}/chapters/${chapterIds[current]}`);
  await expect(linkOf(page, blocks.flatMap(([, ...titles]) => titles)[current]!)).toBeVisible();
  return book;
}

/** 서버에 남은 짜임. 부면 이름이 앞에 온다. */
async function saved({ convex }: Author, { projectId }: SeededBook): Promise<string[]> {
  const [chapters, outline] = await Promise.all([
    convex.query(api.chapters.list, { projectId }),
    convex.query(api.parts.list, { projectId }),
  ]);
  const titleOf = (id: string) => chapters.find(({ _id }) => _id === id)?.title;
  return outline.map((item) =>
    "partId" in item
      ? `${item.title}: ${item.chapterIds.map(titleOf).join(" ")}`.trimEnd()
      : `${titleOf(item.chapterId)}`,
  );
}

async function chooseNew(page: Page, name: string): Promise<void> {
  await listOf(page).getByRole("button", { name: "새로 만들기" }).press("Enter");
  await itemOf(page, name).press("Enter");
}

async function chooseFrom(page: Page, line: Locator, ...names: string[]): Promise<void> {
  await line.press("Shift+F10");
  for (const name of names) {
    // biome-ignore lint/performance/noAwaitInLoops: 앞의 것을 골라야 다음 메뉴가 열린다
    await itemOf(page, name).press("Enter");
  }
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** `source` 줄을 잡아 `target` 줄의 높이에서 `ratio` 인 곳까지 끈다. 놓지는 않는다. */
async function dragTo(page: Page, source: Locator, target: Locator, ratio: number): Promise<void> {
  const [from, to] = await Promise.all([
    lineOf(source).boundingBox(),
    lineOf(target).boundingBox(),
  ]);
  const x = from!.x + 40;
  await page.mouse.move(x, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, from!.y + from!.height / 2 + 8, { steps: 4 });
  await page.mouse.move(x, to!.y + to!.height * ratio, { steps: 8 });
}

const TWO_PARTS: Block[] = [
  [null, "서문"],
  ["1부", "1화", "2화"],
  ["2부", "3화"],
];

test("부를 만들고, 이름을 바꾸고, 없애도 챕터는 남는다", async ({ page, author }) => {
  const book = await openBook(page, author, [[null, "1화", "2화", "3화"]]);

  await chooseNew(page, "새 부");
  await expect(nameField(page)).toHaveValue("1부");
  await expectAccessible(page);
  await nameField(page).fill("뒷이야기");
  await nameField(page).press("Enter");
  await expect(lines(page)).toHaveText(["1화", "2화", "3화", partLine("뒷이야기", 0)]);

  await chooseFrom(page, linkOf(page, "2화"), "여기부터 새 부");
  await expect(nameField(page)).toHaveValue("2부");
  await nameField(page).press("Enter");
  const grouped = ["1화", partLine("2부", 2), "2화", "3화", partLine("뒷이야기", 0)];
  await expect(lines(page)).toHaveText(grouped);

  await partOf(page, "2부").press("F2");
  await expect(nameField(page)).toHaveValue("2부");
  await nameField(page).fill("겨울");
  await nameField(page).press("Enter");
  await expect(partOf(page, "겨울")).toBeFocused();
  await expect
    .poll(async () => await saved(author, book))
    .toEqual(["1화", "겨울: 2화 3화", "뒷이야기:"]);
  await page.reload();
  await expect(partOf(page, "겨울")).toBeVisible();

  await chooseFrom(page, partOf(page, "겨울"), "부 없애기");
  await expect(lines(page)).toHaveText(["1화", "2화", "3화", partLine("뒷이야기", 0)]);
  await expect(linkOf(page, "2화")).toBeFocused();
  await expect(statusOf(page)).toHaveText("『겨울』을 없앴습니다. 챕터는 그대로 있습니다");
  await chooseFrom(page, partOf(page, "뒷이야기"), "부 없애기");
  await expect(lines(page)).toHaveText(["1화", "2화", "3화"]);
  await expect.poll(async () => await saved(author, book)).toEqual([]);
});

test("새 챕터는 지금 챕터가 있는 부의 끝에, 부의 메뉴로는 그 부의 끝에 만든다", async ({
  page,
  author,
}) => {
  const book = await openBook(page, author, TWO_PARTS, 1);
  await chooseNew(page, "새 챕터");
  await expect(lines(page)).toHaveText([
    ...["서문", partLine("1부", 3), "1화", "2화", "5화", partLine("2부", 1), "3화"],
  ]);
  await chooseFrom(page, partOf(page, "2부"), "이 부에 새 챕터");
  await expect(linkOf(page, "6화")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("textbox", { name: "챕터 제목" })).toBeFocused();
  expect(await saved(author, book)).toEqual(["서문", "1부: 1화 2화 5화", "2부: 3화 6화"]);
});

test("챕터를 끌어 부에 넣고, 다른 부로 옮기고, 밖으로 꺼낸다", async ({ page, author }) => {
  const book = await openBook(page, author, TWO_PARTS);
  const dropLine = page.getByTestId("drop-line");

  await dragTo(page, linkOf(page, "서문"), linkOf(page, "1화"), 0.8);
  // 부 안에 놓이는 선은 챕터만큼 들어간다.
  const inner = (await lineOf(linkOf(page, "1화")).boundingBox())!;
  await expect.poll(async () => (await dropLine.boundingBox())?.x).toBe(inner.x);
  await page.mouse.up();
  await expect(lines(page)).toHaveText([
    ...[partLine("1부", 3), "1화", "서문", "2화", partLine("2부", 1), "3화"],
  ]);
  await expect(statusOf(page)).toHaveText("서문, 『1부』 3개 가운데 2번째로 옮겼습니다");

  await dragTo(page, linkOf(page, "1화"), partOf(page, "2부"), 0.8);
  await page.mouse.up();
  await expect
    .poll(async () => await saved(author, book))
    .toEqual(["1부: 서문 2화", "2부: 1화 3화"]);

  // 접은 부의 이름에 놓으면 그 부의 끝에 들고 접힌 채로 있다.
  await partOf(page, "2부").click();
  await expect(linkOf(page, "3화")).toHaveCount(0);
  await dragTo(page, linkOf(page, "2화"), partOf(page, "2부"), 0.8);
  await expect(lineOf(partOf(page, "2부"))).toHaveCSS("outline-style", "solid");
  await expect(dropLine).toHaveCount(0);
  await page.mouse.up();
  await expect
    .poll(async () => await saved(author, book))
    .toEqual(["1부: 서문", "2부: 1화 3화 2화"]);
  await expect(partOf(page, "2부")).toHaveAttribute("aria-expanded", "false");

  await dragTo(page, linkOf(page, "서문"), partOf(page, "2부"), 6);
  await page.mouse.up();
  await expect
    .poll(async () => await saved(author, book))
    .toEqual(["1부:", "2부: 1화 3화 2화", "서문"]);
});

test("부를 끌면 챕터째 옮겨진다", async ({ page, author }) => {
  const book = await openBook(page, author, TWO_PARTS);
  await dragTo(page, partOf(page, "2부"), linkOf(page, "서문"), 0.2);
  await page.mouse.up();
  await expect(lines(page)).toHaveText([
    ...[partLine("2부", 1), "3화", "서문", partLine("1부", 2), "1화", "2화"],
  ]);
  await expect(statusOf(page)).toHaveText("2부, 3줄 가운데 1번째로 옮겼습니다");
  await expect
    .poll(async () => await saved(author, book))
    .toEqual(["2부: 3화", "서문", "1부: 1화 2화"]);
});

test("마우스 없이 부 사이를 오가고, 접고 펴고, 메뉴로 옮긴다", async ({ page, author }) => {
  const book = await openBook(page, author, TWO_PARTS);
  const preface = linkOf(page, "서문");
  await preface.press("Alt+ArrowDown");
  await expect(statusOf(page)).toHaveText("서문, 『1부』 3개 가운데 1번째로 옮겼습니다");
  await expect(preface).toBeFocused();
  for (const _ of [1, 2, 3, 4]) {
    // biome-ignore lint/performance/noAwaitInLoops: 사람이 누르는 차례다
    await page.keyboard.press("Alt+ArrowDown");
  }
  await expect(preface).toBeFocused();
  await expect
    .poll(async () => await saved(author, book))
    .toEqual(["1부: 1화 2화", "2부: 서문 3화"]);

  await page.keyboard.press("ArrowLeft");
  await expect(partOf(page, "2부")).toBeFocused();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(partOf(page, "2부")).toBeFocused();
  await expect
    .poll(async () => await saved(author, book))
    .toEqual(["2부: 서문 3화", "1부: 1화 2화"]);

  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await expect(partOf(page, "1부")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(partOf(page, "1부")).toHaveAttribute("aria-expanded", "false");
  await expect(lines(page)).toHaveText([partLine("2부", 2), "서문", "3화", partLine("1부", 2)]);
  await page.keyboard.press("ArrowUp");
  await expect(linkOf(page, "3화")).toBeFocused();

  // 접힌 부로 옮기면 펴서 옮긴 줄을 보인다.
  await chooseFrom(page, linkOf(page, "3화"), "다른 부로 옮기기", "1부");
  await expect(linkOf(page, "3화")).toBeFocused();
  await expect(lines(page)).toHaveText([
    ...[partLine("2부", 1), "서문", partLine("1부", 3), "1화", "2화", "3화"],
  ]);
  await chooseFrom(page, linkOf(page, "1화"), "다른 부로 옮기기", "부 밖으로");
  await expect(linkOf(page, "1화")).toBeFocused();
  await expect
    .poll(async () => await saved(author, book))
    .toEqual(["2부: 서문", "1부: 2화 3화", "1화"]);
});

test("접은 부는 새로고침해도 접혀 있고, 지금 챕터의 줄은 보인다", async ({ page, author }) => {
  const { projectId, chapterIds } = await openBook(page, author, TWO_PARTS);
  await partOf(page, "1부").click();
  await partOf(page, "2부").click();
  await page.reload();
  await expect(lines(page)).toHaveText(["서문", partLine("1부", 2), partLine("2부", 1)]);

  await page.goto(`/books/${projectId}/chapters/${chapterIds[2]}`);
  await expect(linkOf(page, "2화")).toHaveAttribute("aria-current", "page");
  await expect(lines(page)).toHaveText(["서문", partLine("1부", 2), "2화", partLine("2부", 1)]);
  await expect(partOf(page, "1부")).toHaveAttribute("aria-expanded", "false");
});

test("나누고, 합치고, 지워도 부가 따라간다", async ({ page, author }) => {
  const book = await openBook(page, author, TWO_PARTS, 2);
  const manuscript = page.getByRole("textbox", { name: "원고" });
  await expect(async () => {
    await manuscript.focus();
    await manuscript.evaluate((element) =>
      getSelection()?.collapse(element.querySelector("p")?.firstChild ?? null, 2),
    );
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(linkOf(page, "2화 (2)")).toBeVisible({ timeout: 2000 });
  }).toPass();
  expect(await saved(author, book)).toEqual(["서문", "1부: 1화 2화 2화 (2)", "2부: 3화"]);

  await chooseFrom(page, linkOf(page, "2화 (2)"), "앞 챕터에 합치기");
  await expect(partOf(page, "1부")).toHaveAccessibleName("1부 챕터 2개");
  // 다른 부의 첫 챕터도 앞 챕터에 합친다. 빈 부는 남는다.
  await chooseFrom(page, linkOf(page, "3화"), "앞 챕터에 합치기");
  await expect
    .poll(async () => await saved(author, book))
    .toEqual(["서문", "1부: 1화 2화", "2부:"]);

  await chooseFrom(page, linkOf(page, "1화"), "지우기");
  await page.getByRole("button", { name: "챕터 지우기" }).press("Enter");
  await expect.poll(async () => await saved(author, book)).toEqual(["서문", "1부: 2화", "2부:"]);
});

test("서버가 거절하면 부가 제자리로 돌아오고 알린다", async ({ page, author }) => {
  await page.routeWebSocket(/\/sync$/u, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const sent = JSON.parse(String(message));
      if (sent.type === "Mutation" && sent.udfPath === "parts:move") {
        sent.args[0].after = { partId: "없는 부" };
      }
      server.send(JSON.stringify(sent));
    });
  });
  const before = ["서문", partLine("1부", 2), "1화", "2화", partLine("2부", 1), "3화"];
  await openBook(page, author, TWO_PARTS);
  await partOf(page, "2부").press("Alt+ArrowUp");
  await expect(listOf(page).getByRole("alert")).toHaveText("순서를 바꾸지 못했습니다.");
  await expect(lines(page)).toHaveText(before);
});

test("부가 있는 1,000개 챕터에서도 보이는 줄만 그리고 끝에서 끝으로 간다", async ({
  page,
  author,
}) => {
  test.slow();
  const blocks = Array.from(
    { length: MANY_PARTS },
    (_, part): Block => [
      `${part + 1}부`,
      ...Array.from(
        { length: MANY_IN_PART },
        (__, index) => `${part * MANY_IN_PART + index + 1}화`,
      ),
    ],
  );
  await openBook(page, author, blocks, 700);
  const rows = listOf(page).getByRole("listitem");
  await expect(linkOf(page, "701화")).toBeInViewport({ ratio: 1 });
  await expect(lineOf(linkOf(page, "701화"))).toHaveAttribute("aria-setsize", String(MANY_IN_PART));
  await expect(lineOf(linkOf(page, "701화"))).toHaveAttribute("aria-posinset", "1");
  expect(await rows.count()).toBeLessThan(100);

  await linkOf(page, "701화").press("End");
  await expect(linkOf(page, "1000화")).toBeFocused();
  await expect(linkOf(page, "1000화")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Home");
  await expect(partOf(page, "1부")).toBeFocused();
  await expect(partOf(page, "1부")).toBeInViewport({ ratio: 1 });
  expect(await rows.count()).toBeLessThan(100);
});

test("밝은 화면과 어두운 화면에서 부와 메뉴까지 접근성 위반이 없다", async ({ page, author }) => {
  await openBook(page, author, [...TWO_PARTS, ["빈 부"]], 1);
  await partOf(page, "2부").click();
  await expectAccessible(page);
  await partOf(page, "1부").press("Shift+F10");
  await expect(page.getByRole("menu")).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await linkOf(page, "2화").press("Shift+F10");
  await itemOf(page, "다른 부로 옮기기").press("Enter");
  await expect(page.getByRole("menu")).toHaveCount(2);
  await expectAccessible(page);
});

test("폭 1280, 768, 320 에서 긴 이름이 밀리지 않고, 좁으면 서랍에서 옮긴다", async ({
  page,
  author,
}) => {
  const book = await openBook(page, author, [
    ["아주 긴 부의 이름 ".repeat(20).trim(), "아주 긴 제목 ".repeat(20).trim()],
    ["2부", "2화"],
  ]);
  await atEachWidth(page, async (width) => {
    if (width === 320) {
      await page.getByRole("button", { name: "챕터", exact: true }).press("Enter");
    }
    const list = page.locator("ul", { has: page.locator("[data-line]") });
    await expect(list).toBeVisible();
    expect(
      await list.evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(0);
    await expectAccessible(page);
    if (width === 320) {
      await page.getByRole("link", { name: "2화", exact: true }).press("Alt+ArrowUp");
      await expect.poll(async () => (await saved(author, book)).at(-2)).toBe("2화");
    }
  });
});
