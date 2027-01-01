/** 상용구와 특수문자(docs/SCREENS.md §9.10). 글을 자르고 잇는 규칙은 `src/features/clips/clips.test.ts` 가 본다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { ChapterDoc } from "@epub/chapter";
import { expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import { seedImage } from "./support/images.js";
import { controlNetwork } from "./support/network.js";
import { expectSoundScreen, tabTo } from "./support/screen.js";
import { test } from "./support/test.js";

const CLIP_LIMIT = 100;

const manuscript = (page: Page): Locator => page.getByRole("textbox", { name: "원고" });
const panel = (page: Page): Locator => page.getByRole("region", { name: "상용구", exact: true });
const railButton = (page: Page): Locator =>
  page.getByRole("button", { name: "상용구", exact: true });
/** 상용구 하나. 이름으로 시작하는 버튼 가운데 「더 보기」가 아닌 것이다. */
const card = (page: Page, name: string): Locator =>
  panel(page).getByRole("listitem").filter({ hasText: name }).getByRole("button").first();
const character = (page: Page, name: string): Locator =>
  page.getByRole("toolbar", { name: "특수문자" }).getByRole("button", { name, exact: true });
const saveButton = (page: Page): Locator =>
  panel(page).getByRole("button", { name: "고른 글을 상용구로 저장" });
const dialog = (page: Page, name: string): Locator => page.getByRole("dialog", { name });

const centered = (text: string, ...marks: object[]) => ({
  ...{ type: "paragraph", attrs: { align: "center" } },
  content: [{ type: "text", text, ...(marks.length > 0 && { marks }) }],
});
const docOf = (...content: object[]) => ({ type: "doc", content }) as unknown as ChapterDoc;

async function openChapter(page: Page, author: Author, doc: ChapterDoc) {
  const { projectId, chapterIds } = await seedBook(author, { chapters: [{ title: "1화", doc }] });
  await page.goto(`/books/${projectId}/chapters/${chapterIds[0]}`);
  await expect(manuscript(page)).toBeVisible();
  return { projectId, chapterId: chapterIds[0]! };
}

const addClip = async ({ convex }: Author, name: string, doc: ChapterDoc) =>
  await convex.mutation(api.clips.create, { name, doc: JSON.stringify(doc) });

const clipNames = async ({ convex }: Author) =>
  (await convex.query(api.clips.list, {})).map(({ name }) => name);

/** `text` 가 든 문단에서 그 글을 고른다. `collapse` 면 그 뒤에 커서를 둔다. */
async function selectText(page: Page, text: string, { collapse = false } = {}): Promise<void> {
  await manuscript(page).focus();
  await manuscript(page).evaluate(
    (element, { wanted, isCursor }) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const at = node.textContent?.indexOf(wanted) ?? -1;
        if (at >= 0) {
          const end = at + wanted.length;
          getSelection()?.setBaseAndExtent(node, isCursor ? end : at, node, end);
          return;
        }
      }
      throw new Error("고를 글이 없다");
    },
    { wanted: text, isCursor: collapse },
  );
  // ProseMirror 는 바뀐 선택을 다음 차례에 읽는다.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
}

test("고른 글을 저장하면 다른 책과 다른 기기에서 서식째 넣고, 다른 작가는 보지 못한다", async ({
  page,
  author,
  stranger,
  openAs,
}) => {
  await openChapter(page, author, docOf(centered("＊ ＊ ＊", { type: "bold" })));
  await railButton(page).click();
  await expect(panel(page)).toContainText("저장한 상용구가 없습니다.");
  await selectText(page, "＊ ＊ ＊");
  await saveButton(page).click();
  await dialog(page, "상용구로 저장").getByLabel("이름").fill("장면 전환 장식");
  await page.keyboard.press("Enter");
  await expect(card(page, "장면 전환 장식")).toContainText("＊ ＊ ＊");

  const other = await openAs(author);
  const { chapterId } = await openChapter(other, author, paragraphs("다른 책의 글"));
  await railButton(other).click();
  await selectText(other, "다른 책의 글", { collapse: true });
  await other.keyboard.press("Enter");
  await card(other, "장면 전환 장식").click();
  const inserted = manuscript(other).locator("p", { hasText: "＊ ＊ ＊" });
  await expect(inserted).toHaveCSS("text-align", "center");
  await expect(inserted.locator("strong")).toHaveText("＊ ＊ ＊");
  await expect(manuscript(other)).toBeFocused();
  await expect
    .poll(async () =>
      JSON.parse((await author.convex.query(api.chapters.getBody, { chapterId })).doc),
    )
    .toEqual(docOf(...paragraphs("다른 책의 글").content, centered("＊ ＊ ＊", { type: "bold" })));
  await other.keyboard.press("ControlOrMeta+z");
  await expect(inserted).toHaveCount(0);
  await expect(manuscript(other).locator("p")).toHaveCount(2);

  const theirs = await openAs(stranger);
  await openChapter(theirs, stranger, paragraphs("남의 글"));
  await railButton(theirs).click();
  await expect(panel(theirs)).toContainText("저장한 상용구가 없습니다.");
});

test("이름과 글을 고치고, 지우고, 찾는다", async ({ page, author }) => {
  await addClip(author, "판권", paragraphs("지은이 아무개"));
  await addClip(author, "작가의 말", paragraphs("고맙습니다."));
  await openChapter(page, author, paragraphs("새로 쓴 인사말"));
  await railButton(page).click();
  const choose = async (name: string, item: string) => {
    await panel(page)
      .getByRole("button", { name: `${name} 더 보기` })
      .press("Enter");
    await page.getByRole("menuitem", { name: item }).press("Enter");
  };

  await panel(page).getByRole("textbox", { name: "상용구 찾기" }).fill("아무개");
  await expect(panel(page).getByRole("listitem")).toHaveCount(1);
  await panel(page).getByRole("textbox", { name: "상용구 찾기" }).fill("없는 말");
  await expect(panel(page)).toContainText("찾는 상용구가 없습니다.");
  await panel(page).getByRole("textbox", { name: "상용구 찾기" }).fill("");

  await choose("작가의 말", "이름 바꾸기");
  await dialog(page, "이름 바꾸기").getByLabel("이름").fill("맺음말");
  await page.keyboard.press("Enter");
  await expect(card(page, "맺음말")).toBeVisible();

  await selectText(page, "인사말");
  await choose("맺음말", "고른 글로 바꾸기");
  await page.getByRole("button", { name: "글 바꾸기" }).press("Enter");
  await expect(card(page, "맺음말")).toContainText("인사말");

  await choose("판권", "지우기");
  await page.getByRole("button", { name: "상용구 지우기" }).press("Enter");
  await expect(panel(page).getByRole("listitem")).toHaveCount(1);
  expect(await clipNames(author)).toEqual(["맺음말"]);
});

test("메뉴에서 누른 Esc 는 메뉴만 닫는다", async ({ page, author }) => {
  await addClip(author, "판권", paragraphs("지은이"));
  await openChapter(page, author, paragraphs("글"));
  await railButton(page).press("Enter");
  await panel(page).getByRole("button", { name: "판권 더 보기" }).press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(railButton(page)).toBeFocused();
});

test("특수문자를 이어서 누르면 커서 자리에 차례로 들어가고 커서를 잃지 않는다", async ({
  page,
  author,
}) => {
  await openChapter(page, author, paragraphs("그가 말했다"));
  await railButton(page).click();
  await selectText(page, "그가", { collapse: true });
  for (const name of ["여는 낫표", "말줄임표", "말줄임표", "닫는 낫표"]) {
    // biome-ignore lint/performance/noAwaitInLoops: 사람이 누르는 차례다
    await character(page, name).click();
  }
  await expect(manuscript(page)).toBeFocused();
  await page.keyboard.type("!");
  await expect(manuscript(page)).toHaveText("그가「……」! 말했다");
});

test("제목 칸에 커서가 있어도 원고에 넣고 초점을 원고로 옮긴다", async ({ page, author }) => {
  await openChapter(page, author, paragraphs("글"));
  await railButton(page).click();
  await selectText(page, "글", { collapse: true });
  await page.getByRole("textbox", { name: "챕터 제목" }).focus();
  await character(page, "검은 별").click();
  await expect(manuscript(page)).toHaveText("글★");
  await expect(manuscript(page)).toBeFocused();
  await expect(page.getByRole("textbox", { name: "챕터 제목" })).toHaveValue("1화");
});

test("한글을 조합하는 중에 눌러도 글자가 사라지거나 겹치지 않는다", async ({
  page,
  author,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "입력기를 흉내 내는 길이 chromium 에만 있다");
  await addClip(author, "판권", paragraphs("지은이"));
  const { chapterId } = await openChapter(page, author, paragraphs("앞"));
  await railButton(page).click();
  await selectText(page, "앞", { collapse: true });
  const ime = await page.context().newCDPSession(page);
  const compose = async (...steps: string[]) => {
    for (const text of steps) {
      // biome-ignore lint/performance/noAwaitInLoops: 사람이 치는 차례다
      await ime.send("Input.imeSetComposition", {
        ...{ text, selectionStart: text.length, selectionEnd: text.length },
      });
    }
  };
  await compose("ㅎ", "하", "한");
  await character(page, "여는 낫표").click();
  await expect(manuscript(page)).toHaveText("앞한「");
  await compose("ㄱ", "그", "글");
  await character(page, "닫는 낫표").click();
  await character(page, "말줄임표").click();
  await expect(manuscript(page)).toHaveText("앞한「글」…");
  await compose("ㄲ", "끄", "끝");
  await card(page, "판권").click();
  await expect(manuscript(page)).toHaveText("앞한「글」…끝지은이");
  await expect
    .poll(async () => (await author.convex.query(api.chapters.getBody, { chapterId })).doc)
    .toContain('"앞한「글」…끝지은이"');
});

test("이미지는 빼고 각주는 함께 담는다고 알리고, 두 번 넣으면 각주가 둘이다", async ({
  page,
  author,
}) => {
  const { projectId, chapterIds } = await seedBook(author, { chapters: [{ title: "1화" }] });
  const src = await seedImage(author, projectId);
  const doc = docOf(
    {
      type: "paragraph",
      content: [
        { type: "text", text: "판권" },
        { type: "text", text: "1", marks: [{ type: "footnote", attrs: { id: "a" } }] },
      ],
    },
    { type: "image", attrs: { src, alt: "" } },
    { type: "paragraph" },
    { type: "footnote_block", attrs: { id: "a" }, content: paragraphs("초판 기준").content },
  );
  const chapterId = chapterIds[0]!;
  await author.convex.mutation(api.chapters.save, {
    ...{ chapterId, doc: JSON.stringify(doc), baseVersion: 1 },
  });
  await page.goto(`/books/${projectId}/chapters/${chapterId}`);
  await railButton(page).click();
  await manuscript(page).focus();
  await page.keyboard.press("ControlOrMeta+a");
  await saveButton(page).click();
  const naming = dialog(page, "상용구로 저장");
  await expect(naming).toContainText("이미지 1장은 빼고 저장합니다.");
  await expect(naming).toContainText("각주 1개도 함께 저장합니다.");
  await naming.getByLabel("이름").fill("판권");
  await page.keyboard.press("Enter");
  await expect(naming).toHaveCount(0);

  await openChapter(page, author, docOf({ type: "paragraph" }));
  await railButton(page).click();
  await card(page, "판권").click();
  await card(page, "판권").click();
  await expect(manuscript(page).locator("sup[data-footnote]")).toHaveText(["1", "2"]);
  await expect(manuscript(page).locator("aside")).toHaveCount(2);
  await expect(page.getByRole("banner").getByRole("button", { name: /^저장됨/u })).toBeVisible();
});

test("개수와 크기의 상한을 넘으면 까닭을 알리고 적던 이름이 남는다", async ({ page, author }) => {
  test.setTimeout(60_000);
  await Promise.all(
    Array.from({ length: CLIP_LIMIT - 1 }, (_, index) =>
      addClip(author, `상용구 ${index}`, paragraphs("글")),
    ),
  );
  await openChapter(page, author, paragraphs("짧은 글", "가".repeat(12_000)));
  await railButton(page).click();
  const naming = dialog(page, "상용구로 저장");
  const trySaving = async (text: string) => {
    await selectText(page, text);
    await saveButton(page).click();
    await naming.getByLabel("이름").fill("하나 더");
    await page.keyboard.press("Enter");
  };
  const leave = async () => {
    await naming.getByRole("button", { name: "그만두기" }).click();
    await page.getByRole("button", { name: "버리기" }).click();
    await expect(naming).toHaveCount(0);
  };

  await trySaving("가".repeat(12_000));
  await expect(naming.getByRole("alert")).toContainText(
    "글이 너무 깁니다. 한글로 6천 자쯤까지입니다.",
  );
  await expect(naming.getByLabel("이름")).toHaveValue("하나 더");
  await leave();

  await trySaving("짧은 글");
  await expect(naming).toHaveCount(0);
  await trySaving("짧은 글");
  await expect(naming.getByRole("alert")).toContainText("상용구는 100개까지 둘 수 있습니다.");
  expect(await clipNames(author)).toHaveLength(CLIP_LIMIT);
});

test("고른 글이 없으면 저장하지 않고 까닭을 알린다", async ({ page, author }) => {
  await openChapter(page, author, paragraphs("글"));
  await railButton(page).click();
  await saveButton(page).click();
  await expect(panel(page).getByRole("alert")).toHaveText(
    "원고에서 상용구로 쓸 글을 먼저 골라 주세요.",
  );
  await character(page, "검은 별").click();
  await expect(panel(page).getByRole("alert")).toHaveCount(0);
});

test("끊긴 동안에도 넣을 수 있고, 바꾸는 일은 까닭을 알리며 막는다", async ({
  page,
  context,
  author,
}) => {
  const network = await controlNetwork(context);
  await addClip(author, "판권", paragraphs("지은이"));
  await openChapter(page, author, paragraphs("글"));
  await railButton(page).click();
  await expect(card(page, "판권")).toBeVisible();
  await network.cut();
  await selectText(page, "글", { collapse: true });
  await card(page, "판권").click();
  await expect(manuscript(page)).toHaveText("글지은이");
  await selectText(page, "지은이");
  await saveButton(page).click();
  await expect(panel(page).getByRole("alert")).toContainText("서버와 이어지지 않아");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await network.restore();
});

test("이름을 적는 사이에 끊기면 저장하지 않고 적던 이름이 남는다", async ({
  page,
  context,
  author,
}) => {
  const network = await controlNetwork(context);
  await openChapter(page, author, paragraphs("지은이"));
  await railButton(page).click();
  await selectText(page, "지은이");
  await saveButton(page).click();
  const naming = dialog(page, "상용구로 저장");
  await naming.getByLabel("이름").fill("판권");
  await network.cut();
  await page.keyboard.press("Enter");
  await expect(naming.getByRole("alert")).toContainText("서버와 이어지지 않아");
  await expect(naming.getByLabel("이름")).toHaveValue("판권");
  await network.restore();
  // 끊긴 동안 누른 것이 쌓였다가 저장되지 않는다.
  await expect(async () => {
    await page.keyboard.press("Enter");
    await expect(naming).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  expect(await clipNames(author)).toEqual(["판권"]);
});

test("마우스 없이 저장하고, 넣고, 특수문자를 이어서 넣는다", async ({ page, author }) => {
  await openChapter(page, author, paragraphs("지은이"));
  await selectText(page, "지은이");
  await railButton(page).press("Enter");
  const search = panel(page).getByRole("textbox", { name: "상용구 찾기" });
  await expect(search).toBeFocused();
  await tabTo(page, saveButton(page));
  await page.keyboard.press("Enter");
  await expect(dialog(page, "상용구로 저장").getByLabel("이름")).toBeFocused();
  await page.keyboard.type("판권");
  await page.keyboard.press("Enter");
  await expect(card(page, "판권")).toBeVisible();
  await expect(saveButton(page)).toBeFocused();

  await tabTo(page, character(page, "여는 낫표"));
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await expect(character(page, "닫는 큰따옴표")).toBeFocused();
  await page.keyboard.press("End");
  await expect(character(page, "검은 동그라미")).toBeFocused();
  // 고른 글은 첫 글자로 바뀐다.
  await expect(manuscript(page)).toHaveText("「」");

  await search.focus();
  await tabTo(page, card(page, "판권"));
  await page.keyboard.press("Enter");
  await expect(manuscript(page)).toHaveText("「」지은이");
  await expect(manuscript(page)).toBeFocused();
});

test("폭 세 가지와 두 화면색에서 접근성 위반이 없고 가로로 밀리지 않는다", async ({
  page,
  author,
}) => {
  test.setTimeout(90_000);
  await addClip(author, `긴 이름 ${"가".repeat(40)}`, paragraphs("긴 글 ".repeat(100)));
  await addClip(author, "판권", paragraphs("지은이"));
  await openChapter(page, author, paragraphs("글"));
  await railButton(page).press("Enter");
  await saveButton(page).press("Enter");
  await expect(panel(page).getByRole("alert")).toBeVisible();
  await expectSoundScreen(page);
});

test("좁은 창에서는 서랍에서 열고 원고 위에서 넣는다", async ({ page, author }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await addClip(author, "판권", paragraphs("지은이"));
  await openChapter(page, author, paragraphs("글"));
  await selectText(page, "글", { collapse: true });
  await page.getByRole("button", { name: "챕터", exact: true }).press("Enter");
  await expectAccessible(page);
  await railButton(page).press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await card(page, "판권").click();
  await character(page, "닫는 겹낫표").click();
  await expect(manuscript(page)).toHaveText("글지은이』");
  await expect(manuscript(page)).toBeInViewport();
});
