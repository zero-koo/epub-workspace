import { api } from "@epub/backend/convex/_generated/api.js";
import { expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, type SeededBook, seedBook } from "./support/books.js";
import { failFunction } from "./support/failure.js";
import { controlNetwork } from "./support/network.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

const MANY = 1000;
const MOVED_TO_SECOND = "1화, 3개 가운데 2번째로 옮겼습니다";

const listOf = (page: Page): Locator => page.getByRole("navigation", { name: "챕터", exact: true });
const linksOf = (page: Page): Locator => listOf(page).getByRole("link");
const rowOf = (page: Page, title: string): Locator =>
  listOf(page).getByRole("listitem").filter({ hasText: title });
const linkOf = (page: Page, title: string): Locator => rowOf(page, title).getByRole("link");

/** 이름 뒤에 단축키가 붙는다. */
const itemOf = (page: Page, name: string): Locator =>
  page.getByRole("menuitem", { name: new RegExp(`^${name}`, "u") });

const titles = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ title: `${index + 1}화` }));

const pathOf = ({ projectId, chapterIds }: SeededBook, index = 0) =>
  `/books/${projectId}/chapters/${chapterIds[index]}`;

/** 챕터가 `count` 개인 책의 `index` 번째 챕터를 연다. */
async function openBook(page: Page, author: Author, count = 3, index = 0): Promise<SeededBook> {
  const book = await seedBook(author, { chapters: titles(count) });
  await page.goto(pathOf(book, index));
  await expect(linksOf(page).first()).toBeVisible();
  return book;
}

async function chooseFromMenu(page: Page, title: string, item: string): Promise<void> {
  await rowOf(page, title).getByRole("button", { name: "더 보기" }).press("Enter");
  await itemOf(page, item).press("Enter");
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** 목록의 「+」에서 새 챕터를 만든다. */
async function createChapter(page: Page): Promise<void> {
  await listOf(page).getByRole("button", { name: "새로 만들기" }).press("Enter");
  await itemOf(page, "새 챕터").press("Enter");
}

/** 초점이 있는 줄의 메뉴를 키보드로 연다. */
async function openMenuByKey(page: Page): Promise<void> {
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menuitem").first()).toBeFocused();
}

/** 서버에 남은 순서. */
async function savedTitles({ convex }: Author, { projectId }: SeededBook): Promise<string[]> {
  return (await convex.query(api.chapters.list, { projectId })).map(({ title }) => title);
}

/** 줄을 잡아 끌기 시작한다. 마우스의 x 좌표를 준다. */
async function grab(page: Page, title: string): Promise<number> {
  const { x, y, height } = (await rowOf(page, title).boundingBox())!;
  await page.mouse.move(x + 40, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + height, { steps: 4 });
  return x + 40;
}

/** `source` 줄을 잡아 `target` 줄의 아래쪽 끝에 놓는다. */
async function dragBelow(page: Page, source: string, target: string): Promise<void> {
  const { y, height } = (await rowOf(page, target).boundingBox())!;
  const x = await grab(page, source);
  await page.mouse.move(x, y + height - 4, { steps: 8 });
  await page.mouse.up();
}

test("만들고, 이름을 바꾸고, 초안으로 표시하고, 지운 것이 새로고침 뒤에도 같다", async ({
  page,
  author,
}) => {
  const book = await openBook(page, author);

  await createChapter(page);
  await expect(linkOf(page, "4화")).toHaveAttribute("aria-current", "page");
  await expect(page).not.toHaveURL(pathOf(book));

  await chooseFromMenu(page, "2화", "이름 바꾸기");
  const title = page.getByRole("textbox", { name: "챕터 제목" });
  await expect(title).toHaveValue("2화");
  await title.fill("눈 내리는 밤");
  await title.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await chooseFromMenu(page, "눈 내리는 밤", "초안으로 표시");
  await expect(linkOf(page, "눈 내리는 밤")).toHaveAccessibleName("눈 내리는 밤 초안");

  await chooseFromMenu(page, "3화", "지우기");
  const question = page.getByRole("alertdialog", { name: "『3화』를 지울까요?" });
  await expect(question).toContainText("본문과 버전 기록이 함께 지워지고 되살릴 수 없습니다.");
  await question.getByRole("button", { name: "챕터 지우기" }).press("Enter");

  const expected = ["1화", "눈 내리는 밤초안", "4화"];
  await expect(linksOf(page)).toHaveText(expected);
  await expect.poll(async () => await savedTitles(author, book)).toHaveLength(expected.length);
  await page.reload();
  await expect(linksOf(page)).toHaveText(expected);

  await chooseFromMenu(page, "눈 내리는 밤", "초안 표시 지우기");
  await expect(linkOf(page, "눈 내리는 밤")).toHaveAccessibleName("눈 내리는 밤");
  await expect
    .poll(
      async () =>
        (await author.convex.query(api.chapters.list, { projectId: book.projectId }))[1]?.isDraft,
    )
    .toBe(false);
  await page.reload();
  await expect(linkOf(page, "눈 내리는 밤")).toHaveAccessibleName("눈 내리는 밤");
});

test("끌어서 옮긴 순서와 Alt+↓ 로 옮긴 순서가 같고, 옮긴 자리를 읽어 준다", async ({
  page,
  author,
}) => {
  const expected = ["2화", "1화", "3화"];
  const status = listOf(page).getByRole("status");

  const dragged = await openBook(page, author);
  await dragBelow(page, "1화", "2화");
  await expect(linksOf(page)).toHaveText(expected);
  await expect(status).toHaveText(MOVED_TO_SECOND);
  await expect.poll(async () => await savedTitles(author, dragged)).toEqual(expected);

  const pressed = await openBook(page, author);
  await linkOf(page, "1화").press("Alt+ArrowDown");
  await expect(linksOf(page)).toHaveText(expected);
  await expect(status).toHaveText(MOVED_TO_SECOND);
  await expect(linkOf(page, "1화")).toBeFocused();
  await expect.poll(async () => await savedTitles(author, pressed)).toEqual(expected);
});

test("끄는 동안 놓일 자리에 선이 보이고, 마지막 줄 아래에 놓으면 맨 뒤로 간다", async ({
  page,
  author,
}) => {
  await openBook(page, author);
  const last = (await rowOf(page, "3화").boundingBox())!;
  const line = page.getByTestId("drop-line");
  const x = await grab(page, "1화");
  await page.mouse.move(x, last.y + 200, { steps: 6 });
  await expect
    .poll(async () => (await line.boundingBox())?.y)
    .toBeCloseTo(last.y + last.height, -1);
  await page.mouse.up();
  await expect(line).toHaveCount(0);
  await expect(linksOf(page)).toHaveText(["2화", "3화", "1화"]);
});

for (const [ending, isCanceled] of [
  ["목록 밖에 놓으면", false],
  ["`Esc` 로 그만두면", true],
] as const) {
  test(`끌다가 ${ending} 아무것도 바뀌지 않는다`, async ({ page, author }) => {
    await openBook(page, author);
    const row = rowOf(page, "3화");
    const x = await grab(page, "3화");
    await expect(row).toHaveCSS("opacity", "0.5");
    await page.mouse.move(x + 500, 300, { steps: 6 });
    if (isCanceled) {
      await page.keyboard.press("Escape");
    }
    await page.mouse.up();
    await expect(row).toHaveCSS("opacity", "1");
    await expect(linksOf(page)).toHaveText(["1화", "2화", "3화"]);
  });
}

test("열지 않은 챕터의 버전 기록을 목록에서 보고 되돌려도 보던 챕터는 그대로다", async ({
  page,
  author,
}) => {
  const book = await openBook(page, author);
  const otherId = book.chapterIds[1]!;
  for (const [baseVersion, text] of ["옛 글", "지금 글"].entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: 저장한 순서가 기록의 순서다
    await author.convex.mutation(api.chapters.saveManual, {
      chapterId: otherId,
      doc: JSON.stringify(paragraphs(text)),
      baseVersion: baseVersion + 1,
    });
  }
  await chooseFromMenu(page, "2화", "버전 기록");
  const history = page.getByRole("dialog", { name: "버전 기록 · 2화" });
  const versions = history.getByRole("listbox", { name: "버전 기록" });
  await expect(versions.getByRole("option")).toHaveCount(3);
  await expect(history.getByRole("region", { name: "고른 기록의 글" })).toContainText("옛 글");
  await expect(history.getByRole("button", { name: "현재로 복원" })).toBeEnabled();
  await history.getByRole("button", { name: "현재로 복원" }).press("Enter");
  await expect(history).toBeHidden();
  const { doc } = await author.convex.query(api.chapters.getBody, { chapterId: otherId });
  expect(doc).toContain("옛 글");
  await expect(page).toHaveURL(pathOf(book));
  await expect(page.getByRole("textbox", { name: "챕터 제목" })).toHaveValue("1화");
});

test("서버가 옮기기를 거절하면 제자리로 돌아오고 알린다", async ({ page, author }) => {
  const held = Promise.withResolvers<void>();
  await page.routeWebSocket(/\/sync$/u, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage(async (message) => {
      const sent = JSON.parse(String(message));
      if (sent.type === "Mutation" && sent.udfPath === "parts:moveChapter") {
        sent.args[0].after = { partId: "없는 부" };
        await held.promise;
      }
      server.send(JSON.stringify(sent));
    });
  });
  const book = await openBook(page, author);
  await linkOf(page, "1화").press("Alt+ArrowDown");
  // 답을 기다리지 않고 옮긴다.
  await expect(linksOf(page)).toHaveText(["2화", "1화", "3화"]);
  held.resolve();
  await expect(listOf(page).getByRole("alert")).toHaveText("순서를 바꾸지 못했습니다.");
  await expectAccessible(page);
  await expect(listOf(page).getByRole("status")).toBeEmpty();
  await expect(linksOf(page)).toHaveText(["1화", "2화", "3화"]);
  expect(await savedTitles(author, book)).toEqual(["1화", "2화", "3화"]);
});

test("챕터가 1,000개여도 보이는 줄만 그리고, 지금 챕터가 보인다", async ({ page, author }) => {
  test.slow();
  await openBook(page, author, MANY, 700);
  const rows = listOf(page).getByRole("listitem");
  const current = listOf(page).locator("[aria-current=page]");
  await expect(current).toHaveText("701화");
  await expect(current).toBeInViewport({ ratio: 1 });
  expect(await rows.count()).toBeLessThan(100);
  await expect(rowOf(page, "701화")).toHaveAttribute("aria-setsize", String(MANY));
  await expect(rowOf(page, "701화")).toHaveAttribute("aria-posinset", "701");

  await current.press("End");
  await expect(linkOf(page, "1000화")).toBeFocused();
  await expect(linkOf(page, "1000화")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Home");
  await expect(rows.first().getByRole("link")).toBeFocused();
  await expect(rows.first()).toBeInViewport({ ratio: 1 });
  expect(await rows.count()).toBeLessThan(100);

  // 머리에 가리지 않는다.
  const [header, first] = await Promise.all([
    listOf(page).locator("header").boundingBox(),
    rows.first().boundingBox(),
  ]);
  expect(first?.y).toBeGreaterThanOrEqual((header?.y ?? 0) + (header?.height ?? 0));

  // 멀리 옮겨도 그 줄을 따라간다.
  await page.keyboard.press("Shift+F10");
  await itemOf(page, "맨 아래로").press("Enter");
  await expect(rows.last()).toHaveText("1화");
  await expect(rows.last()).toBeInViewport({ ratio: 1 });
  await expect(rows.last().getByRole("link")).toBeFocused();
});

test("끝에 가까이 끌면 목록이 움직인다", async ({ page, author }) => {
  await openBook(page, author, 60);
  const area = (await listOf(page).boundingBox())!;
  const edge = area.y + area.height - 20;
  const scrollTop = async () => await listOf(page).evaluate((element) => element.scrollTop);
  const x = await grab(page, "10화");
  await page.mouse.move(x, edge, { steps: 6 });
  // 실제 브라우저는 멈춰 있어도 `dragover` 를 보내지만 Playwright 는 움직일 때만 보낸다.
  await expect(async () => {
    await page.mouse.move(x, edge - 1);
    await page.mouse.move(x, edge);
    expect(await scrollTop()).toBeGreaterThan(20 * 36);
  }).toPass();
  await page.mouse.up();
});

test("지금 연 챕터를 지우면 다음, 없으면 앞 챕터가 열리고, 마지막 하나를 지우면 챕터가 없다", async ({
  page,
  author,
}) => {
  const book = await openBook(page, author, 3, 1);
  const removeCurrent = async (title: string) => {
    await chooseFromMenu(page, title, "지우기");
    await page.getByRole("button", { name: "챕터 지우기" }).press("Enter");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  };
  await removeCurrent("2화");
  await expect(page).toHaveURL(pathOf(book, 2));
  await expect(linksOf(page)).toHaveText(["1화", "3화"]);
  // 메뉴를 연 줄이 없어졌으니 화면의 제목으로 간다.
  await expect(page.locator("h1:focus-within")).toBeVisible();
  await removeCurrent("3화");
  await expect(page).toHaveURL(pathOf(book, 0));
  await expect(linksOf(page)).toHaveText(["1화"]);
  await removeCurrent("1화");
  await expect(page.getByText("챕터가 없습니다.").first()).toBeVisible();
  await expect.poll(async () => await savedTitles(author, book)).toEqual([]);
});

test("챕터가 없는 책에서 목록의 「+」로 만들어 연다", async ({ page, author }) => {
  const { projectId } = await seedBook(author, { chapters: [] });
  await page.goto(`/books/${projectId}`);
  await expect(listOf(page)).toContainText("챕터가 없습니다.");
  await expectAccessible(page);
  await createChapter(page);
  await expect(linksOf(page)).toHaveText(["1화"]);
  await expect(page.getByRole("textbox", { name: "챕터 제목" })).toBeFocused();
  await expect(page).toHaveURL(/\/chapters\/\w+$/u);
});

test("저장하지 못한 챕터의 줄에 「저장 안 됨」이 보이고, 이어지면 없어진다", async ({
  page,
  author,
  context,
}) => {
  const network = await controlNetwork(context);
  await openBook(page, author);
  const manuscript = page.getByRole("main").locator("[contenteditable=true]");
  await manuscript.press("a");
  await network.cut();
  await manuscript.press("b");
  await expect(rowOf(page, "1화")).toContainText("저장 안 됨");
  await expectAccessible(page);
  await network.restore();
  await expect(rowOf(page, "1화")).not.toContainText("저장 안 됨", { timeout: 20_000 });
});

test("고치던 챕터를 지워도 저장 실패가 남지 않는다", async ({ page, author }) => {
  const book = await openBook(page, author);
  await page.getByRole("main").locator("[contenteditable=true]").press("a");
  await chooseFromMenu(page, "1화", "지우기");
  await page.getByRole("button", { name: "챕터 지우기" }).press("Enter");
  await expect(page).toHaveURL(pathOf(book, 1));
  await expect(linksOf(page)).toHaveText(["2화", "3화"]);
  await expect(page.getByRole("main").locator("[contenteditable=true]")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

/** 이 기기에 남은 기록의 수. */
const countDrafts = async (page: Page): Promise<number> =>
  await page.evaluate(
    async () =>
      await new Promise<number>((resolve, reject) => {
        const opening = indexedDB.open("epub-drafts");
        opening.onerror = () => reject(opening.error ?? new Error("열지 못했다"));
        opening.onsuccess = () => {
          const counting = opening.result.transaction("drafts").objectStore("drafts").count();
          counting.onsuccess = () => {
            opening.result.close();
            resolve(counting.result);
          };
        };
      }),
  );

test("저장할 수 없는 글이 있는 챕터를 스스로 지우면 그 글을 되살릴지 묻지 않는다", async ({
  page,
  author,
}) => {
  await openBook(page, author);
  await page.getByRole("main").locator("[contenteditable=true]").focus();
  await page.keyboard.insertText("가".repeat(250_001));
  await expect(page.getByText("저장할 수 없습니다.", { exact: true })).toBeVisible();
  // 다른 챕터로 옮긴 뒤에 지워도 같다.
  await linkOf(page, "2화").press("Enter");
  await expect(page.getByRole("textbox", { name: "챕터 제목" })).toHaveValue("2화");
  await expect.poll(async () => await countDrafts(page)).toBe(1);
  await chooseFromMenu(page, "1화", "지우기");
  await page.getByRole("button", { name: "챕터 지우기" }).press("Enter");
  await expect(linksOf(page)).toHaveText(["2화", "3화"]);
  await expect.poll(async () => await countDrafts(page)).toBe(0);
});

test("다른 탭에서 바꾼 순서가 저절로 보인다", async ({ page, author, context }) => {
  const book = await openBook(page, author);
  const other = await context.newPage();
  await other.goto(pathOf(book));
  await linkOf(other, "3화").press("Alt+ArrowUp");
  await expect(linksOf(page)).toHaveText(["1화", "3화", "2화"]);
});

test("불러오는 동안 회색 줄 여덟 개가 보인다", async ({ page, author }) => {
  const held = Promise.withResolvers<void>();
  await holdList(page, held.promise);
  const book = await seedBook(author, { chapters: titles(2) });
  await page.goto(pathOf(book));
  const loading = listOf(page).locator("[aria-busy=true]");
  await expect(loading).toContainText("챕터 목록을 불러오는 중");
  await expect(loading.locator(".bg-selected")).toHaveCount(8);
  await expectAccessible(page);
  held.resolve();
  await expect(linksOf(page)).toHaveText(["1화", "2화"]);
});

test("목록을 불러오지 못하면 알리고, 다시 시도하면 보인다", async ({ page, author }) => {
  const failure = await failFunction(page, "chapters:list");
  const book = await seedBook(author, { chapters: titles(2) });
  await page.goto(pathOf(book));
  await expect(listOf(page).getByRole("alert")).toHaveText("챕터 목록을 불러오지 못했습니다.");
  await expectAccessible(page);
  failure.repair();
  await listOf(page).getByRole("button", { name: "다시 시도" }).press("Enter");
  await expect(linksOf(page)).toHaveText(["1화", "2화"]);
});

test("밝은 화면과 어두운 화면에서 메뉴와 창까지 접근성 위반이 없다", async ({ page, author }) => {
  const { chapterIds } = await openBook(page, author);
  await author.convex.mutation(api.chapters.setDraft, { chapterId: chapterIds[1]!, isDraft: true });
  await expect(rowOf(page, "2화")).toContainText("초안");
  await expectAccessible(page);
  await linkOf(page, "2화").press("Shift+F10");
  await expect(page.getByRole("menu")).toBeVisible();
  await expectAccessible(page);
  await itemOf(page, "이름 바꾸기").press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await chooseFromMenu(page, "2화", "지우기");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expectAccessible(page);
});

test("마우스 없이 목록의 일을 끝낸다", async ({ page, author, browserName }) => {
  const book = await openBook(page, author, 4, 1);
  // Safari 의 기본 설정에서 `Tab` 은 링크를 건너뛰고 `Alt+Tab` 이 모두 거친다.
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";

  // 한 번에 들어가 지금 챕터에 선다.
  await listOf(page).getByRole("button", { name: "새로 만들기" }).focus();
  await page.keyboard.press(tab);
  await expect(linkOf(page, "2화")).toBeFocused();
  await page.keyboard.press(tab);
  await expect(rowOf(page, "2화").getByRole("button", { name: "더 보기" })).toBeFocused();
  await page.keyboard.press(tab);
  await expect(listOf(page).locator(":focus")).toHaveCount(0);

  await linkOf(page, "2화").focus();
  await page.keyboard.press("ArrowDown");
  await expect(linkOf(page, "3화")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(pathOf(book, 2));
  await page.keyboard.press("Home");
  await expect(linkOf(page, "1화")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(linkOf(page, "1화")).toBeFocused();

  await page.keyboard.press("F2");
  await expect(page.getByRole("textbox", { name: "챕터 제목" })).toBeFocused();
  await page.keyboard.type("첫 화");
  await page.keyboard.press("Enter");
  await expect(linkOf(page, "첫 화")).toBeFocused();

  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Alt+ArrowUp");
  await expect(linksOf(page)).toHaveText(["2화", "첫 화", "3화", "4화"]);

  await openMenuByKey(page);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(linkOf(page, "첫 화")).toHaveAccessibleName("첫 화 초안");
  await expect(linkOf(page, "첫 화")).toBeFocused();

  await openMenuByKey(page);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  const question = page.getByRole("alertdialog");
  await expect(question.getByRole("heading")).toBeFocused();
  await page.keyboard.press(tab);
  await page.keyboard.press(tab);
  await expect(question.getByRole("button", { name: "챕터 지우기" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(linksOf(page)).toHaveText(["2화", "3화", "4화"]);

  await createChapter(page);
  await expect(linksOf(page)).toHaveText(["2화", "3화", "4화", "4화"]);
  await expect(page.getByRole("textbox", { name: "챕터 제목" })).toBeFocused();
});

test("줄을 오른쪽 버튼으로 눌러도 같은 메뉴가 열린다", async ({ page, author }) => {
  await openBook(page, author);
  const items = page.getByRole("menuitem");
  await linkOf(page, "2화").press("Shift+F10");
  const expected = await items.allTextContents();
  expect(expected).toHaveLength(10);
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(0);
  await rowOf(page, "2화").click({ button: "right" });
  await expect(items).toHaveText(expected);
});

test("폭 1280, 768, 320 에서 가로로 밀리지 않고, 좁으면 서랍에서 같은 일을 한다", async ({
  page,
  author,
}) => {
  const book = await seedBook(author, {
    chapters: [{ title: "아주 긴 제목 ".repeat(20) }, ...titles(60)],
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(pathOf(book, 40));
  await atEachWidth(page, async (width) => {
    if (width === 320) {
      await page.getByRole("button", { name: "챕터", exact: true }).press("Enter");
    }
    const current = page.locator("li [aria-current=page]");
    await expect(current).toBeInViewport({ ratio: 0.95 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    // 목록은 따로 밀리는 상자라 문서의 폭에 드러나지 않는다.
    const overflow = await current.evaluate((element) => {
      const box = element.closest("ul")!;
      return box.scrollWidth - box.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(0);
    await expectAccessible(page);
    if (width === 320) {
      await current.press("Alt+ArrowDown");
      await expect(
        page.locator("li", { has: page.locator("[aria-current=page]") }),
      ).toHaveAttribute("aria-posinset", "42");
      await current.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page).toHaveURL(pathOf(book, 42));
    }
  });
});

/** `chapters.list` 의 답을 `released` 까지 붙잡는다. */
async function holdList(page: Page, released: Promise<void>): Promise<void> {
  await page.routeWebSocket(/\/sync$/u, (socket) => {
    const server = socket.connectToServer();
    const lists = new Set<number>();
    socket.onMessage((message) => {
      const sent = JSON.parse(String(message));
      for (const added of sent.type === "ModifyQuerySet" ? sent.modifications : []) {
        if (added.type === "Add" && added.udfPath === "chapters:list") {
          lists.add(added.queryId);
        }
      }
      server.send(message);
    });
    server.onMessage(async (message) => {
      const { type, modifications } = JSON.parse(String(message));
      const hasList =
        type === "Transition" &&
        modifications.some(({ queryId }: { queryId: number }) => lists.has(queryId));
      if (hasList) {
        await released;
      }
      socket.send(message);
    });
  });
}
