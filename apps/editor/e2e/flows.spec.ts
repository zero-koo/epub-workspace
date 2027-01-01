/** 화면과 티켓을 넘는 흐름(docs/ARCHITECTURE.md §12.1 「종단 간」). 화면 하나의 동작은 저마다의 파일이 본다. */

import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { api } from "@epub/backend/convex/_generated/api.js";
import type { ChapterDoc } from "@epub/chapter";
import { expect, type Locator, type Page } from "@playwright/test";
import { FIXTURES, toEpub } from "../../../fixtures/src/synthetic.js";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import { type DroppedFile, dragOver } from "./support/dropFile.js";
import { expectValid, linksIn, meaningOf, outlineIn, textInReader } from "./support/epubs.js";
import { PNG, seedImage } from "./support/images.js";
import { controlNetwork } from "./support/network.js";
import { test } from "./support/test.js";
import { closeWhileWriting } from "./support/unsaved.js";

const FIXTURE_FOLDER = join(import.meta.dirname, "../../../fixtures");
/** 작업자가 책 하나를 읽거나 만드는 시간. */
const JOB_MS = 60_000;
/** epubcheck 와 Calibre 를 처음 받고 돌리는 시간까지 넉넉히 준다. */
const FLOW_MS = 240_000;
const CHAPTER_ADDRESS = /\/books\/[^/]+\/chapters\/[^/?]+$/u;

const manuscript = (page: Page) => page.getByRole("textbox", { name: "원고" });
const chapterList = (page: Page) => page.getByRole("navigation", { name: "챕터", exact: true });
const bannerButton = (page: Page, name: string) =>
  page.getByRole("banner").getByRole("button", { name, exact: true });

const read = async (path: string): Promise<DroppedFile> => ({
  name: path,
  bytes: await readFile(join(FIXTURE_FOLDER, path)),
});

/** 서재에 파일을 끌어 놓고 가져오기가 끝나기를 기다린다. */
async function dropIntoLibrary(page: Page, file: DroppedFile): Promise<void> {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "서재" })).toBeVisible();
  const drop = await dragOver(page, file);
  const hint = page.getByText("여기에 놓으면 새 책으로 가져옵니다");
  await expect(hint).toBeVisible();
  await drop();
  await expect(hint).toBeHidden();
  await expect(page.getByRole("link", { name: "보고서 보기" })).toBeVisible({ timeout: JOB_MS });
}

async function openOnlyBook(page: Page): Promise<void> {
  await page.getByRole("main").getByRole("listitem").getByRole("link").press("Enter");
  await expect(page).toHaveURL(CHAPTER_ADDRESS);
  await expect(manuscript(page)).toBeVisible();
}

/** 원고의 맨 앞에 쓴다. */
async function write(page: Page, text: string): Promise<void> {
  await manuscript(page).focus();
  await manuscript(page).evaluate((element) => getSelection()?.collapse(element.firstChild, 0));
  await page.keyboard.type(text);
  await expect(manuscript(page)).toContainText(text);
}

/** 내보내고 받는다. 저장을 기다리지 않는다. 내보내기가 먼저 저장한다. */
async function exportBook(page: Page): Promise<Uint8Array> {
  await bannerButton(page, "내보내기").press("Enter");
  const dialog = page.getByRole("dialog", { name: "내보내기" });
  await dialog.getByRole("button", { name: "내보내기", exact: true }).press("Enter");
  await expect(dialog.getByText("다 만들었습니다.")).toBeVisible({ timeout: JOB_MS });
  const downloading = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "내려받기" }).first().press("Enter");
  return await readFile(await (await downloading).path());
}

const onlyBook = async ({ convex }: Author) => {
  const [book] = await convex.query(api.projects.list, {});
  return book!;
};

test("빈 서재에서 새 책을 만들어 쓰고 내보낸 파일이 Calibre 에서 열린다", async ({ page }) => {
  test.setTimeout(FLOW_MS);
  await page.goto("/");
  await page.getByRole("banner").getByRole("button", { name: "새 책" }).press("Enter");
  await page.getByLabel("제목").fill("봄밤");
  await page.getByRole("button", { name: "만들기" }).press("Enter");
  await expect(page).toHaveURL(CHAPTER_ADDRESS);
  await expect(manuscript(page)).toBeVisible();
  await manuscript(page).focus();
  await page.keyboard.type("검은 별이 떠올랐다.");
  await page.keyboard.press("Enter");
  await page.keyboard.type("그는 말없이 칼을 쥐었다.");

  const text = await textInReader(await exportBook(page));
  expect(text).toContain("검은 별이 떠올랐다.");
  expect(text).toContain("그는 말없이 칼을 쥐었다.");
});

for (const name of ["real/wikisource-kr-poems.epub", "synthetic/with-images.epub"]) {
  test(`가져온 ${name} 을 고쳐 다시 내보내면 고친 글만 다르고 epubcheck 오류가 없다`, async ({
    page,
  }) => {
    test.setTimeout(FLOW_MS);
    const added = "작가가 고친 글 ";
    const source = await read(name);
    await dropIntoLibrary(page, source);
    await openOnlyBook(page);
    await write(page, added);
    const exported = await exportBook(page);

    await expectValid(`edited/${name}`, exported);
    const after = JSON.stringify(await meaningOf(exported));
    expect(after.split(added)).toHaveLength(2);
    expect(JSON.parse(after.replace(added, ""))).toEqual(
      JSON.parse(JSON.stringify(await meaningOf(source.bytes))),
    );
  });
}

for (const name of ["heavy-footnotes", "with-images", "multi-chapter-korean"]) {
  test(`가져온 ${name} 을 나눈 책과 다시 합친 책이 epubcheck 를 통과하고, 합친 책은 원본과 같다`, async ({
    page,
    author,
  }) => {
    test.setTimeout(FLOW_MS);
    const source = await read(`synthetic/${name}.epub`);
    await dropIntoLibrary(page, source);
    await openOnlyBook(page);
    const { _id: projectId } = await onlyBook(author);
    const chapters = async () => await author.convex.query(api.chapters.list, { projectId });
    const before = await chapters();

    await manuscript(page).focus();
    // 마지막 문단부터 새 챕터가 된다. 각주와 앞뒤의 이미지가 갈라진다.
    await manuscript(page).evaluate((element) =>
      getSelection()?.collapse([...element.querySelectorAll(":scope > p")].at(-1) ?? null, 0),
    );
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.getByRole("textbox", { name: "챕터 제목" })).toBeFocused();
    expect(await chapters()).toHaveLength(before.length + 1);
    const split = await exportBook(page);
    await expectValid(`split/${name}`, split);
    const original = await linksIn(source.bytes);
    const { title } = before[0]!;
    const added = `${title} (2)`;
    // 나눈 챕터의 항목 바로 뒤에 새 항목이 있고 나머지는 그대로다.
    expect(await linksIn(split)).toEqual(
      original.flatMap((link) => (link[1] === title ? [link, [added, added]] : [link])),
    );
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await chapterList(page).locator("[aria-current=page]").press("Shift+F10");
    await page.getByRole("menuitem", { name: "앞 챕터에 합치기" }).press("Enter");
    await expect.poll(async () => await chapters()).toHaveLength(before.length);
    await expect(manuscript(page)).toBeFocused();
    const merged = await exportBook(page);
    await expectValid(`merged/${name}`, merged);
    expect(await meaningOf(merged)).toEqual(await meaningOf(source.bytes));
  });
}

test("가져온 책의 목차 묶음이 부로 보이고, 옮기고 바꾼 부가 내보낸 목차에 그대로 있다", async ({
  page,
}) => {
  test.setTimeout(FLOW_MS);
  const source = await read("synthetic/multi-chapter-korean.epub");
  await dropIntoLibrary(page, source);
  await openOnlyBook(page);
  const list = chapterList(page);
  const winter = list.getByRole("button", { name: "1부 겨울 챕터 8개" });
  await expect(winter).toBeVisible();
  await expect(list.getByRole("link", { name: "1화", exact: true })).toBeVisible();

  await winter.press("F2");
  await page.getByRole("textbox", { name: "부 이름" }).fill("첫 부");
  await page.getByRole("textbox", { name: "부 이름" }).press("Enter");
  await list.getByRole("link", { name: "1화", exact: true }).press("Shift+F10");
  await page.getByRole("menuitem", { name: "다른 부로 옮기기" }).press("Enter");
  await page.getByRole("menuitem", { name: "2부 바다" }).press("Enter");
  await expect(list.getByRole("button", { name: "2부 바다 챕터 9개" })).toBeVisible();
  const exported = await exportBook(page);
  await expectValid("parts/multi-chapter-korean", exported);

  const original = await outlineIn(source.bytes);
  const [first, second, ...rest] = original;
  expect(original.map(([title]) => title)).toEqual(["1부 겨울", "2부 바다", "3부 별"]);
  const [, moved, ...kept] = first!;
  expect(await outlineIn(exported)).toEqual([["첫 부", ...kept], [...second!, moved], ...rest]);
});

test("각주의 id 와 번호가 같은 두 챕터를 합친 책이 epubcheck 를 통과한다", async ({
  page,
  author,
}) => {
  test.setTimeout(FLOW_MS);
  const noted = (text: string) =>
    ({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text },
            { type: "text", text: "1", marks: [{ type: "footnote", attrs: { id: "n1" } }] },
          ],
        },
        {
          type: "footnote_block",
          attrs: { id: "n1" },
          content: paragraphs(`${text}의 주`).content,
        },
      ],
    }) as ReturnType<typeof paragraphs>;
  const { projectId, chapterIds } = await seedBook(author, {
    chapters: [
      { title: "1화", doc: noted("하나") },
      { title: "2화", doc: noted("둘") },
    ],
  });
  await page.goto(`/books/${projectId}/chapters/${chapterIds[1]}`);
  await expect(manuscript(page)).toBeVisible();
  await chapterList(page).locator("[aria-current=page]").press("Shift+F10");
  await page.getByRole("menuitem", { name: "앞 챕터에 합치기" }).press("Enter");
  await expect(chapterList(page).getByRole("link")).toHaveText(["1화"]);
  await expect(manuscript(page)).toBeFocused();
  const merged = await exportBook(page);
  await expectValid("merged/notes", merged);
  const shown = await textInReader(merged);
  expect(shown).toContain("하나의 주");
  expect(shown).toContain("둘의 주");
});

test("정렬과 첨자가 든 책을 내보내고 다시 가져와도 그대로다", async ({ page, author }) => {
  test.setTimeout(FLOW_MS);
  const aligns = ["left", "center", "right", "justify"] as const;
  const styled: ChapterDoc = {
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 1, align: "center" },
        content: [{ type: "text", text: "장" }],
      },
      ...aligns.map((align) => ({
        type: "paragraph" as const,
        attrs: { align },
        content: [{ type: "text" as const, text: align }],
      })),
      {
        type: "paragraph",
        content: [
          { type: "text", text: "x" },
          { type: "text", marks: [{ type: "superscript" }], text: "2" },
          { type: "text", marks: [{ type: "subscript" }], text: "3" },
        ],
      },
    ],
  };
  const { projectId, chapterIds } = await seedBook(author, {
    title: "봄밤",
    chapters: [{ title: "1화", doc: styled }],
  });
  await page.goto(`/books/${projectId}/chapters/${chapterIds[0]}`);
  await expect(manuscript(page)).toBeVisible();
  const exported = await exportBook(page);
  await expectValid("aligned.epub", exported);

  await dropIntoLibrary(page, { name: "aligned.epub", bytes: Buffer.from(exported) });
  const books = await author.convex.query(api.projects.list, {});
  const again = books.find(({ _id }) => _id !== projectId)!;
  const [chapter] = await author.convex.query(api.chapters.list, { projectId: again._id });
  const { doc } = await author.convex.query(api.chapters.getBody, { chapterId: chapter!._id });
  expect(JSON.parse(doc).content).toEqual(styled.content);
});

test("쓰던 탭이 닫히면 서재에서 찾아 되살리고, 그 글이 내보낸 책에 있다", async ({
  page,
  context,
  author,
}) => {
  test.setTimeout(FLOW_MS);
  const network = await controlNetwork(context);
  const { projectId, chapterIds } = await seedBook(author, {
    title: "봄밤",
    chapters: [{ title: "1화", doc: paragraphs("처음 글") }],
  });
  const address = `/books/${projectId}/chapters/${chapterIds[0]}`;
  await closeWhileWriting(context, network, { address, text: "잃을 뻔한 글. " });

  await page.goto("/");
  await expect(page.getByText("저장하지 못한 글이 1개 있습니다")).toBeVisible();
  await page.getByRole("button", { name: "보기", exact: true }).press("Enter");
  const offers = page.getByRole("dialog", { name: "저장하지 못한 글" });
  await offers.getByRole("link", { name: "열기" }).press("Enter");
  await expect(page).toHaveURL(address);
  await page.getByRole("button", { name: "되살리기", exact: true }).press("Enter");
  await expect(manuscript(page)).toHaveText("잃을 뻔한 글. 처음 글");
  expect(await textInReader(await exportBook(page))).toContain("잃을 뻔한 글. 처음 글");
});

test("서재에 놓은 책의 보고서에서 경고를 누르면 원고의 그 자리가 열린다", async ({
  page,
  author,
}) => {
  test.setTimeout(FLOW_MS);
  await dropIntoLibrary(page, await read("synthetic/crlf-mixed.epub"));
  await page.getByRole("link", { name: "보고서 보기" }).press("Enter");
  await page.getByRole("button", { name: "문단으로 바꾼 구조" }).press("Enter");
  await page.getByRole("main").getByRole("listitem").getByRole("link").press("Enter");
  await expect(manuscript(page)).toBeVisible();

  const { _id: projectId } = await onlyBook(author);
  const [chapter] = await author.convex.query(api.chapters.list, { projectId });
  const { doc } = await author.convex.query(api.chapters.getBody, { chapterId: chapter!._id });
  // 픽스처의 셋째 문단이 `<div>` 다.
  const [, , lowered] = (JSON.parse(doc) as { content: { content: { text: string }[] }[] }).content;
  await expect
    .poll(async () => await page.evaluate(() => getSelection()?.anchorNode?.textContent))
    .toBe(lowered?.content[0]?.text);
});

/** 너비 1 의 PNG. 새 표지 `PNG` 는 너비가 7 이다. */
const OLD_COVER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

test("책 정보에서 바꾼 표지가 서재에 보인다", async ({ page, author }) => {
  const { projectId, chapterIds } = await seedBook(author, {
    title: "봄밤",
    chapters: [{ title: "1화" }],
  });
  const coverAssetId = await seedImage(author, projectId, { kind: "cover", bytes: OLD_COVER });
  await author.convex.mutation(api.projects.save, { projectId, coverAssetId });
  const widthOf = async (cover: Locator) =>
    await cover.evaluate((image) => (image as HTMLImageElement).naturalWidth);
  const inLibrary = page.getByRole("main").getByRole("listitem").getByRole("presentation");
  await page.goto("/");
  await expect.poll(async () => await widthOf(inLibrary)).toBe(1);

  await page.getByRole("main").getByRole("link", { name: "봄밤" }).press("Enter");
  await expect(page).toHaveURL(`/books/${projectId}/chapters/${chapterIds[0]}`);
  await bannerButton(page, "책 정보").press("Enter");
  const drawer = page.getByRole("dialog", { name: "책 정보", exact: true });
  await drawer
    .locator("input[type=file]")
    .setInputFiles({ name: "표지.png", mimeType: "image/png", buffer: PNG });
  const inDrawer = drawer.getByRole("img", { name: "지금 표지" });
  await expect.poll(async () => await widthOf(inDrawer)).toBe(7);
  await drawer.getByRole("button", { name: "그만두기" }).press("Enter");
  await expect(drawer).toBeHidden();

  await page.getByRole("link", { name: "서재" }).press("Enter");
  await expect(page).toHaveURL("/");
  await expect.poll(async () => await widthOf(inLibrary)).toBe(7);
});

test("1,000 챕터가 넘는 책을 가져와 열고, 제목으로 찾아 열고, 맨 뒤로 옮긴다", async ({
  page,
  author,
}) => {
  test.setTimeout(FLOW_MS);
  const long = FIXTURES.find(({ name }) => name === "long-series.epub")!;
  await dropIntoLibrary(page, { name: long.name, bytes: await toEpub(long) });
  await openOnlyBook(page);
  const current = chapterList(page).locator("[aria-current=page]");
  await expect(current).toHaveText("1화");

  await page.getByRole("button", { name: "검색" }).press("Enter");
  await page.getByRole("textbox", { name: "찾는 말" }).fill("777화");
  await page.getByRole("region", { name: "찾기와 바꾸기" }).getByRole("link").press("Enter");
  await expect(current).toHaveText("777화");
  await expect(current).toBeInViewport({ ratio: 1 });
  await expect(manuscript(page)).toBeVisible();

  await current.press("Shift+F10");
  await page.getByRole("menuitem", { name: "맨 아래로" }).press("Enter");
  const { _id: projectId } = await onlyBook(author);
  const lastTitle = async () =>
    (await author.convex.query(api.chapters.list, { projectId })).at(-1)?.title;
  await expect.poll(lastTitle).toBe("777화");
  await expect(current).toBeInViewport({ ratio: 1 });
  await expect(current.locator("xpath=ancestor-or-self::*[@aria-posinset]")).toHaveAttribute(
    "aria-posinset",
    "1200",
  );
});
