import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { api } from "@epub/backend/convex/_generated/api.js";
import { bookStyleCss, PAPER_BOOK_STYLE, WEB_NOVEL_STYLE } from "@epub/epub/book-style";
import { expect, type Page } from "@playwright/test";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import { connectPreview, startPreviewSite } from "./support/previewSite.js";
import { expectSoundScreen, tabTo } from "./support/screen.js";
import { test } from "./support/test.js";

/** 작업자가 책을 만드는 시간. */
const EXPORT_MS = 30_000;
// 편집기의 의존성이지만, 정적으로 부르면 Node 에서만 도는 파일까지 타입 검사에 든다.
const EPUB = new URL("../../../packages/epub/src/index.ts", import.meta.url);

let site: Awaited<ReturnType<typeof startPreviewSite>>;
test.beforeAll(async () => {
  const root = resolve(import.meta.dirname, "../../..");
  site = await startPreviewSite(root, test.info().outputPath("preview"));
});
test.afterAll(async () => await site.close());

const banner = (page: Page) => page.getByRole("banner");
const openButton = (page: Page) => banner(page).getByRole("button", { name: "책 스타일" });
const styleWindow = (page: Page) => page.getByRole("dialog", { name: "책 스타일", exact: true });
const preset = (page: Page, name: string) =>
  styleWindow(page).getByRole("button", { name: new RegExp(`^${name}`, "u") });
const saveButton = (page: Page) =>
  styleWindow(page).getByRole("button", { name: "저장", exact: true });
/** 창 안의 미리보기. */
const shown = (page: Page) => styleWindow(page).frameLocator("iframe");

async function openBook(page: Page, author: Author, doc = paragraphs("첫 문단", "둘째 문단")) {
  const { projectId, chapterIds } = await seedBook(author, {
    title: "봄밤",
    chapters: [{ title: "1화", doc }],
  });
  await connectPreview(page, site.origin);
  await page.goto(`/books/${projectId}/chapters/${chapterIds[0]}`);
  await expect(page.getByRole("textbox", { name: "원고" })).toBeVisible();
  const style = async () => (await author.convex.query(api.projects.get, { projectId }))?.style;
  return { projectId, style };
}

test("고른 것이 저장하기 전에 미리보기에 보이고, 그만두면 남지 않는다", async ({
  page,
  author,
}) => {
  const { style } = await openBook(page, author);
  await openButton(page).click();
  await expect(preset(page, "웹소설")).toHaveAttribute("aria-pressed", "true");
  const paragraph = shown(page).getByText("둘째 문단");
  await expect(paragraph).toHaveCSS("text-indent", "0px");

  await preset(page, "종이책").click();
  await expect(paragraph).toHaveCSS("text-align", "justify");
  await expect(paragraph).toHaveCSS("text-indent", "16px");
  await styleWindow(page).getByRole("slider", { name: "첫 줄 들여쓰기" }).fill("2");
  await expect(paragraph).toHaveCSS("text-indent", "32px");
  await expect(preset(page, "종이책")).toHaveAttribute("aria-pressed", "false");
  expect(await style()).toEqual(WEB_NOVEL_STYLE);

  await styleWindow(page).getByRole("button", { name: "그만두기" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "버리기" }).click();
  await expect(styleWindow(page)).toHaveCount(0);
  expect(await style()).toEqual(WEB_NOVEL_STYLE);
  await openButton(page).click();
  await expect(preset(page, "웹소설")).toHaveAttribute("aria-pressed", "true");
  await expect(paragraph).toHaveCSS("text-indent", "0px");
});

test("저장한 스타일이 미리보기 창과 내보낸 책에 같은 CSS 로 나온다", async ({ page, author }) => {
  const { style } = await openBook(page, author);
  await openButton(page).click();
  await preset(page, "종이책").click();
  await saveButton(page).click();
  await expect(styleWindow(page)).toHaveCount(0);
  await expect(page.getByText("책 스타일을 저장했습니다.")).toBeVisible();
  expect(await style()).toEqual(PAPER_BOOK_STYLE);

  await banner(page).getByRole("button", { name: "미리보기" }).click();
  const frame = page.frameLocator("iframe");
  await expect(frame.getByText("둘째 문단")).toHaveCSS("text-align", "justify");
  const previewed = await frame.locator("style").textContent();

  await banner(page)
    .getByRole("button", { name: /^내보내기/u })
    .click();
  const exporting = page.getByRole("dialog", { name: "내보내기" });
  await exporting.getByRole("button", { name: "내보내기", exact: true }).click();
  await expect(exporting.getByText("다 만들었습니다.")).toBeVisible({ timeout: EXPORT_MS });
  const downloading = page.waitForEvent("download");
  await exporting.getByRole("button", { name: "내려받기" }).first().click();
  const { readZip } = (await import(EPUB.href)) as {
    readZip: (bytes: Uint8Array) => Promise<Map<string, Uint8Array>>;
  };
  const files = await readZip(new Uint8Array(await readFile(await (await downloading).path())));
  const exported = new TextDecoder().decode(files.get("OEBPS/style.css"));
  expect(exported).toBe(bookStyleCss(PAPER_BOOK_STYLE));
  // 그 뒤에는 리더 앱을 흉내 내는 스타일이 붙는다.
  expect(previewed?.startsWith(exported)).toBe(true);
});

test("키보드만으로 열고 고르고 저장한다", async ({ page, author }) => {
  const { style } = await openBook(page, author);
  await tabTo(page, openButton(page));
  await page.keyboard.press("Enter");
  await expect(preset(page, "기본")).toBeFocused();
  await page.keyboard.press("Space");
  await tabTo(page, styleWindow(page).getByRole("slider", { name: "줄 간격" }));
  await page.keyboard.press("ArrowRight");
  await tabTo(
    page,
    styleWindow(page)
      .getByRole("radiogroup", { name: "정렬" })
      .getByRole("radio", { name: "앱에 맡김" }),
  );
  await page.keyboard.press("ArrowRight");
  await tabTo(page, saveButton(page));
  await page.keyboard.press("Enter");
  await expect(styleWindow(page)).toHaveCount(0);
  await expect(openButton(page)).toBeFocused();
  expect(await style()).toMatchObject({
    body: { lineHeight: 1.9, paragraphGap: 0, indent: 1, align: "left" },
  });
});

test("쓴 글이 없으면 예문으로 보이고, 폭 세 가지에서 쓸 수 있다", async ({ page, author }) => {
  await openBook(page, author, { type: "doc", content: [{ type: "paragraph" }] });
  await openButton(page).click();
  await expect(shown(page).getByText("1화 돌아온 사람")).toBeVisible();
  await expect(styleWindow(page).getByText("아직 쓴 글이 없어 예문으로")).toBeVisible();
  await expectSoundScreen(page);
});
