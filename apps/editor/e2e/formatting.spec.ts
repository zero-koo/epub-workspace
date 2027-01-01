import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ChapterDoc } from "@epub/chapter";
import { expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import { controlNetwork } from "./support/network.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

const manuscript = (page: Page): Locator => page.getByRole("textbox", { name: "원고" });
const toolbar = (page: Page): Locator => page.getByRole("toolbar", { name: "고른 글의 서식" });
const insertButton = (page: Page): Locator =>
  page.getByRole("button", { name: "넣기", exact: true });

/** 챕터 하나를 심고 연다. */
async function openChapter(page: Page, author: Author, doc?: ChapterDoc) {
  const { projectId, chapterIds } = await seedBook(author, {
    chapters: [{ title: "1화", ...(doc !== undefined && { doc }) }],
  });
  const [chapterId] = chapterIds;
  if (chapterId === undefined) {
    throw new Error("챕터가 없다");
  }
  await page.goto(`/books/${projectId}/chapters/${chapterId}`);
  await expect(manuscript(page)).toBeVisible();
  return chapterId;
}

/** 서버에 저장된 본문이 `content` 가 될 때까지 기다린다. */
async function expectSaved(
  { convex }: Author,
  chapterId: Id<"chapters">,
  content: readonly unknown[],
): Promise<void> {
  await expect
    .poll(async () => {
      const { doc } = await convex.query(api.chapters.getBody, { chapterId });
      return JSON.parse(doc).content;
    })
    .toEqual(content);
}

/**
 * 커서를 글의 처음에 두고 `count` 글자를 키보드로 고른다. 화면을 막 열었을 때 전체 선택이 편집기에 닿기 전에 다음 키가 오면
 * 편집기가 전체 선택을 되돌려 놓는다. 사람은 그만큼 빨리 치지 못하므로 처음부터 다시 고른다.
 */
async function selectFromStart(page: Page, count: number): Promise<void> {
  await expect(async () => {
    await manuscript(page).focus();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("ArrowLeft");
    for (let i = 0; i < count; i++) {
      // biome-ignore lint/performance/noAwaitInLoops: 한 글자씩 넓힌다
      await page.keyboard.press("Shift+ArrowRight");
    }
    await expect.poll(async () => (await selected(page))?.length, { timeout: 1000 }).toBe(count);
  }).toPass({ timeout: 10_000 });
}

/** 마우스로 누른다. Mac 의 webkit 에서는 `click()` 이 누를 수 있는지 보다가 시간을 넘긴다(README). */
async function press(
  page: Page,
  target: Locator,
  { clickCount = 1, x }: { clickCount?: number; x?: number } = {},
): Promise<void> {
  const box = await target.boundingBox();
  if (box === null) {
    throw new Error("누를 것이 보이지 않는다");
  }
  await page.mouse.click(box.x + (x ?? box.width / 2), box.y + box.height / 2, { clickCount });
}

const selected = (page: Page) => page.evaluate(() => getSelection()?.toString());

const text = (value: string, ...marks: object[]) =>
  marks.length === 0 ? { type: "text", text: value } : { type: "text", marks, text: value };
const paragraph = (...content: object[]) => ({ type: "paragraph", content });

/** 붙여 넣는다. 클립보드의 권한이 브라우저마다 달라 이벤트를 직접 보낸다. */
async function paste(page: Page, html: string): Promise<void> {
  await manuscript(page).evaluate((element, given) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", given);
    element.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }, html);
}

test("고른 글이 없으면 메뉴가 없고, 고르면 초점을 가져가지 않고 바로 위에 뜬다", async ({
  page,
  author,
}) => {
  await openChapter(page, author, paragraphs("첫 문단", "무림의 고수가 산을 내려왔다"));
  await manuscript(page).focus();
  await expect(toolbar(page)).toBeHidden();

  await press(page, page.getByText("무림의 고수가"), { clickCount: 2, x: 10 });
  await expect(toolbar(page)).toBeVisible();
  await expect(manuscript(page)).toBeFocused();
  const [menu, line] = await Promise.all([
    toolbar(page).boundingBox(),
    page.getByText("무림의 고수가").boundingBox(),
  ]);
  expect((menu?.y ?? 0) + (menu?.height ?? 0)).toBeLessThanOrEqual(line?.y ?? 0);

  await page.keyboard.press("ArrowRight");
  await expect(toolbar(page)).toBeHidden();
});

test("본문을 받는 동안 메뉴도 「+」도 없고, 받으면 다시 쓸 수 있다", async ({
  context,
  page,
  author,
}) => {
  const network = await controlNetwork(context);
  const { projectId, chapterIds } = await seedBook(author, {
    chapters: [
      { title: "1화", doc: paragraphs("무림의 고수") },
      { title: "2화", doc: paragraphs("다음 화") },
    ],
  });
  const address = (index: number) => `/books/${projectId}/chapters/${chapterIds[index]}`;
  await page.goto(address(0));
  await expect(manuscript(page)).toBeVisible();
  await selectFromStart(page, 2);
  await expect(toolbar(page)).toBeVisible();

  await network.cut();
  await page.evaluate((to) => history.pushState(null, "", to), address(1));
  await expect(page.getByText("원고를 불러오는 중")).toBeAttached();
  await expect(toolbar(page)).toBeHidden();
  await expect(insertButton(page)).toBeHidden();

  await network.restore();
  await expect(manuscript(page)).toHaveText("다음 화");
  await selectFromStart(page, 2);
  await expect(toolbar(page)).toBeVisible();
});

test("본문을 불러오지 못하면 메뉴도 「+」도 없다", async ({ page, author, stranger }) => {
  const [{ projectId }, other] = await Promise.all([
    seedBook(author, { chapters: [{ title: "1화" }] }),
    seedBook(stranger, { chapters: [{ title: "남의 챕터" }] }),
  ]);
  await page.goto(`/books/${projectId}/chapters/${other.chapterIds[0]}`);
  await expect(page.getByText("찾을 수 없습니다.")).toBeVisible();
  await page.keyboard.press("Alt+F10");
  await expect(toolbar(page)).toBeHidden();
  await expect(insertButton(page)).toBeHidden();
});

test("고른 글이 화면 밖으로 밀려나도 메뉴에 들어가고 적던 주소가 남는다", async ({
  page,
  author,
}) => {
  const long = Array.from({ length: 60 }, (_, index) => `${index}번째 문단의 글`);
  await openChapter(page, author, paragraphs("무림의 고수", ...long));
  const last = page.getByText("59번째 문단의 글");
  await selectFromStart(page, 2);
  await expect(toolbar(page)).toBeVisible();
  await last.scrollIntoViewIfNeeded();
  await expect(toolbar(page)).toBeHidden();
  await page.keyboard.press("Alt+F10");
  await expect(toolbar(page).getByRole("button", { name: "본문" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(manuscript(page)).toBeFocused();

  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("exam");
  await last.scrollIntoViewIfNeeded();
  await page.keyboard.type("ple.com");
  await expect(page.getByLabel("주소")).toHaveValue("example.com");
});

test("Alt+F10 으로 들어가 화살표로 옮기고 Esc 로 돌아오면 고른 글이 그대로다", async ({
  page,
  author,
}) => {
  await openChapter(page, author, paragraphs("무림의 고수"));
  await selectFromStart(page, 2);
  await expect(toolbar(page)).toBeVisible();
  await page.keyboard.press("Alt+F10");
  await expect(toolbar(page).getByRole("button", { name: "본문" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(toolbar(page).getByRole("button", { name: "정렬" })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(toolbar(page).getByRole("button", { name: "각주" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(toolbar(page).getByRole("button", { name: "본문" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(manuscript(page)).toBeFocused();
  await expect(toolbar(page)).toBeHidden();
  expect(await selected(page)).toBe("무림");
});

test("마우스 없이 서식을 모두 넣고 저장한다", async ({ page, author }) => {
  const chapterId = await openChapter(page, author, paragraphs("武林의 고수"));
  await selectFromStart(page, 2);

  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("ArrowRight");
  for (const name of ["굵게", "기울임", "밑줄", "취소선", "위첨자"]) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 메뉴를 차례로 옮겨 다닌다
    await page.keyboard.press("ArrowRight");
    const button = toolbar(page).getByRole("button", { name });
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(button).toHaveAttribute("aria-pressed", "true");
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
  await page.keyboard.press("Escape");

  // 루비.
  await page.keyboard.press("Alt+F10");
  await toolbar(page).getByRole("button", { name: "루비" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("읽기(예: 무림)")).toBeFocused();
  await page.keyboard.type("무림");
  await page.keyboard.press("Enter");
  await expect(manuscript(page)).toBeFocused();
  expect(await manuscript(page).locator("rt").allTextContents()).toEqual(["무림"]);

  // 링크. 쓸 수 없는 주소는 이유를 보이고 칸에 남는다.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByLabel("주소")).toBeFocused();
  await page.keyboard.type("javascript:alert(1)");
  await page.keyboard.press("Enter");
  await expect(page.getByText("웹 주소나 메일 주소만 넣을 수 있습니다.")).toBeVisible();
  await expect(page.getByLabel("주소")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("example.com");
  await page.keyboard.press("Enter");
  await expect(manuscript(page)).toBeFocused();

  // 제목으로 바꾼다.
  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "본문" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(manuscript(page)).toBeFocused();

  await expectSaved(author, chapterId, [
    {
      type: "heading",
      attrs: { level: 2 },
      content: [
        text(
          "武林",
          { type: "bold" },
          { type: "italic" },
          { type: "underline" },
          { type: "strikethrough" },
          { type: "ruby", attrs: { reading: "무림" } },
          { type: "link", attrs: { href: "https://example.com" } },
          { type: "superscript" },
        ),
        text("의 고수"),
      ],
    },
  ]);
});

test("마우스 없이 맞추고, 첨자를 바꾸고, 글자 서식을 지운다", async ({ page, author }) => {
  const chapterId = await openChapter(page, author, paragraphs("x2의 값"));
  await selectFromStart(page, 2);
  const alignAs = async (steps: number, label: string) => {
    await page.keyboard.press("Alt+F10");
    await page.keyboard.press("ArrowRight");
    await expect(toolbar(page).getByRole("button", { name: "정렬" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitemradio").first()).toBeFocused();
    for (let step = 0; step < steps; step++) {
      // biome-ignore lint/performance/noAwaitInLoops: 한 칸씩 옮긴다
      await page.keyboard.press("ArrowDown");
    }
    await expect(page.getByRole("menuitemradio", { name: label })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(manuscript(page)).toBeFocused();
  };
  await alignAs(2, "가운데");
  await expect(toolbar(page).getByRole("button", { name: "정렬: 가운데" })).toBeVisible();
  await expect(manuscript(page).locator("p")).toHaveCSS("text-align", "center");

  await page.keyboard.press("ControlOrMeta+.");
  await expect(manuscript(page).locator("sup")).toHaveText("x2");
  await page.keyboard.press("ControlOrMeta+,");
  await expect(manuscript(page).locator("sub")).toHaveText("x2");
  await expect(manuscript(page).locator("sup")).toHaveCount(0);
  await expectSaved(author, chapterId, [
    {
      ...paragraph(text("x2", { type: "subscript" }), text("의 값")),
      attrs: { align: "center" },
    },
  ]);

  await page.keyboard.press("Alt+F10");
  await toolbar(page).getByRole("button", { name: "글자 서식 지우기" }).focus();
  await page.keyboard.press("Enter");
  await expect(manuscript(page).locator("sub")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await alignAs(0, "읽는 앱에 맡기기");
  await expectSaved(author, chapterId, [paragraph(text("x2의 값"))]);
});

test("빈 문단에서 Alt+F10 으로 넣기 메뉴를 열고 목록을 넣는다", async ({ page, author }) => {
  const chapterId = await openChapter(page, author);
  await manuscript(page).focus();
  await expect(insertButton(page)).toBeVisible();
  await page.keyboard.press("Alt+F10");
  await expect(insertButton(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem")).toHaveText([
    "이미지",
    "장면 전환***",
    "제목 1#",
    "제목 2##",
    "제목 3###",
    "인용>",
    "번호 목록1.",
    "글머리 목록-",
    /^여기서 챕터 나누기(?:⌘|Ctrl\+)Enter$/u,
  ]);
  // 초점이 들어오기 전에 누른 키는 「+」가 받는다.
  await expect(page.getByRole("menuitem", { name: "이미지" })).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("one");
  await expect(insertButton(page)).toBeHidden();
  await expectSaved(author, chapterId, [
    {
      type: "bullet_list",
      content: [{ type: "list_item", content: [paragraph(text("one"))] }],
    },
  ]);
});

test("줄 처음에 치는 표시로 넣고 저장한다", async ({ page, author }) => {
  const chapterId = await openChapter(page, author);
  await manuscript(page).focus();
  await page.keyboard.type("## title");
  await page.keyboard.press("Enter");
  await page.keyboard.type("***> quote");
  await expectSaved(author, chapterId, [
    { type: "heading", attrs: { level: 2 }, content: [text("title")] },
    { type: "horizontal_rule" },
    { type: "blockquote", content: [paragraph(text("quote"))] },
  ]);
});

test("각주를 넣고, 참조와 블록을 오가고, 참조를 지웠다가 되돌린다", async ({ page, author }) => {
  const chapterId = await openChapter(page, author, paragraphs("무림의 고수", "다음 문단"));
  await selectFromStart(page, 2);
  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("note");
  const block = manuscript(page).locator("aside");
  const reference = manuscript(page).locator("sup");
  await expect(block).toContainText("note");
  await expect(reference).toHaveText("1");

  const caret = () =>
    page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest("aside") !== null);
  expect(await caret()).toBe(true);
  await press(page, block.getByRole("button", { name: "각주 1, 본문의 자리로 가기" }));
  await expect.poll(caret).toBe(false);
  await expect(manuscript(page)).toBeFocused();
  await press(page, reference);
  await expect.poll(caret).toBe(true);
  // 마우스 없이도 메뉴로 돌아간다.
  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("End");
  await expect(page.getByRole("button", { name: "각주가 달린 곳으로 가기" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(caret).toBe(false);

  await page.keyboard.press("Backspace");
  await expect(block).toBeHidden();
  await expectSaved(author, chapterId, [
    paragraph(text("무림의 고수")),
    paragraph(text("다음 문단")),
  ]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(block).toContainText("note");
  await expect(reference).toHaveText("1");
});

test("붙인 HTML 의 밖의 이미지를 요청하지 않고 뺀 수를 알린다", async ({ page, author }) => {
  const requested: string[] = [];
  page.on("request", (request) => requested.push(request.url()));
  const chapterId = await openChapter(page, author);
  await manuscript(page).focus();
  await paste(
    page,
    '<p>앞<img src="https://images.example/a.png"><img src="https://images.example/b.png"></p><table><tr><td>칸</td></tr></table>',
  );
  await expect(page.getByText("밖에 있는 이미지 2장은 붙이지 않았습니다.")).toBeVisible();
  await expectSaved(author, chapterId, [paragraph(text("앞")), paragraph(text("칸"))]);
  expect(requested.filter((url) => url.includes("images.example"))).toEqual([]);
});

test("메뉴가 창 밖으로 나가지 않고 가로로 밀리지 않는다", async ({ page, author }) => {
  const long = Array.from({ length: 60 }, (_, index) => `${index}번째 문단의 글`);
  await openChapter(page, author, paragraphs("맨 처음 문단의 아주 긴 글".repeat(6), ...long));
  await atEachWidth(page, async (width) => {
    await selectFromStart(page, 1);
    await expect(toolbar(page)).toBeVisible();
    await expectInside(page, toolbar(page), width);
    await page.keyboard.press("Alt+F10");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitemradio", { name: "양쪽" })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(toolbar(page).getByRole("button", { name: "정렬" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(manuscript(page)).toBeFocused();
    await page.keyboard.press("ControlOrMeta+k");
    const address = page.getByLabel("주소");
    await address.fill("javascript:");
    await page.keyboard.press("Enter");
    await expect(page.getByText("웹 주소나 메일 주소만")).toBeVisible();
    await expectInside(page, address, width);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+a");
    await expect(toolbar(page)).toBeVisible();
    await expectInside(page, toolbar(page), width);
  });
});

test("「+」도 창 안에 있고 빈 문단의 글을 가리지 않는다", async ({ page, author }) => {
  await openChapter(page, author);
  await manuscript(page).focus();
  await atEachWidth(page, async (width) => {
    await expect(insertButton(page)).toBeVisible();
    await expectInside(page, insertButton(page), width);
  });
});

async function expectInside(page: Page, target: Locator, width: number): Promise<void> {
  await expect
    .poll(async () => {
      const box = await target.boundingBox();
      const height = page.viewportSize()?.height ?? 0;
      return (
        box !== null &&
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= width &&
        box.y + box.height <= height
      );
    }, `폭 ${width}`)
    .toBe(true);
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth, `폭 ${width}`).toBeLessThanOrEqual(width);
}

test("메뉴, 묻는 칸, 넣기 메뉴, 각주가 WCAG 2.1 AA 를 지킨다", async ({ page, author }) => {
  await openChapter(page, author, paragraphs("무림의 고수"));
  await selectFromStart(page, 2);
  await expect(toolbar(page)).toBeVisible();
  await expectAccessible(page);

  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "본문" })).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await expect(toolbar(page).getByRole("button", { name: "본문" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("ftp://example.com");
  await page.keyboard.press("Enter");
  await expect(page.getByText("웹 주소나 메일 주소만")).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press("Escape");

  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(manuscript(page).locator("aside")).toBeVisible();
  await expect(insertButton(page)).toBeVisible();
  await page.keyboard.press("Alt+F10");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "장면 전환" })).toBeVisible();
  await expectAccessible(page);
});
