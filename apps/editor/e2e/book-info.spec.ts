import { readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { expect, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { seedBook } from "./support/books.js";
import { PNG, seedImage } from "./support/images.js";
import { controlNetwork } from "./support/network.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

type ProjectId = Id<"projects">;

const MINIMAL = join(import.meta.dirname, "../../../fixtures/synthetic/minimal-3.epub");
const MAX_COVER_BYTES = 10_000_000;

const drawer = (page: Page) => page.getByRole("dialog", { name: "책 정보", exact: true });
const field = (page: Page, name: string) =>
  drawer(page).getByRole("textbox", { name, exact: true });
const button = (page: Page, name: string) =>
  drawer(page).getByRole("button", { name, exact: true });
const cover = (page: Page) => drawer(page).getByRole("img", { name: "지금 표지" });
const press = async (page: Page, name: string) => await button(page, name).press("Enter");

const stored = async ({ convex }: Author, projectId: ProjectId) =>
  await convex.query(api.projects.get, { projectId });

async function openBookInfo(page: Page) {
  await page
    .getByRole("banner")
    .getByRole("button", { name: "책 정보", exact: true })
    .press("Enter");
  await expect(field(page, "제목")).toBeVisible();
  // 나타나는 동안에는 글자가 흐려 명암비가 모자란다.
  await expect(drawer(page)).toHaveCSS("opacity", "1");
}

async function openBook(page: Page, author: Author) {
  const { projectId, chapterIds } = await seedBook(author, {
    title: "봄밤",
    chapters: [{ title: "1화" }],
  });
  await page.goto(`/books/${projectId}/chapters/${chapterIds[0]}`);
  await openBookInfo(page);
  return projectId;
}

/** 고르는 칸을 열어 고른다. */
async function pick(page: Page, label: string, option: string) {
  await drawer(page).getByRole("combobox", { name: label }).press("Enter");
  await page.getByRole("option", { name: option }).press("Enter");
}

const chooseCover = async (page: Page, file: { name: string; mimeType: string; buffer: Buffer }) =>
  await drawer(page).locator("input[type=file]").setInputFiles(file);

test("모든 칸을 채워 저장하고 새로고침하면 같고, 비운 칸은 없어진다", async ({ page, author }) => {
  const projectId = await openBook(page, author);
  await field(page, "제목").fill("여름밤");
  await field(page, "저자").fill("한지우");
  await pick(page, "언어", "일본어");
  await field(page, "소개").fill("첫 줄\n둘째 줄");
  await field(page, "출판사").fill("푸른문");
  await field(page, "ISBN").fill("979-11-0000-000-0");
  await field(page, "더할 주제").fill("판타지");
  await field(page, "더할 주제").press("Enter");
  await field(page, "더할 기여자의 이름").fill("김그림");
  await pick(page, "역할", "그린이");
  await press(page, "기여자 더하기");
  await press(page, "저장");
  await expect(drawer(page)).toBeHidden();
  const { title, language, metadata } = await stored(author, projectId);
  expect({ title, language, metadata }).toEqual({
    title: "여름밤",
    language: "ja",
    metadata: {
      author: "한지우",
      description: "첫 줄\n둘째 줄",
      publisher: "푸른문",
      isbn: "979-11-0000-000-0",
      subjects: ["판타지"],
      contributors: [{ name: "김그림", role: "ill" }],
    },
  });

  await page.reload();
  await openBookInfo(page);
  await expect(field(page, "제목")).toHaveValue("여름밤");
  await expect(field(page, "저자")).toHaveValue("한지우");
  await expect(drawer(page).getByRole("combobox", { name: "언어" })).toHaveText("일본어");
  await expect(field(page, "소개")).toHaveValue("첫 줄\n둘째 줄");
  await expect(field(page, "출판사")).toHaveValue("푸른문");
  await expect(field(page, "ISBN")).toHaveValue("979-11-0000-000-0");
  await expect(button(page, "판타지 빼기")).toBeVisible();
  await expect(drawer(page).getByRole("listitem").filter({ hasText: "김그림" })).toContainText(
    "그린이",
  );

  for (const name of ["저자", "소개", "출판사", "ISBN"]) {
    // biome-ignore lint/performance/noAwaitInLoops: 한 화면의 칸을 차례로 비운다
    await field(page, name).fill("");
  }
  await press(page, "판타지 빼기");
  await press(page, "김그림 빼기");
  await press(page, "저장");
  await expect(drawer(page)).toBeHidden();
  expect((await stored(author, projectId)).metadata).toEqual({ subjects: [], contributors: [] });
});

test("상한의 이모지는 저장되고, 하나 넘으면 이유가 나오며 첫 틀린 칸에 초점이 간다", async ({
  page,
  author,
}) => {
  const projectId = await openBook(page, author);
  await field(page, "저자").fill("😀".repeat(501));
  await field(page, "출판사").fill("가".repeat(501));
  await expect(drawer(page).getByText("501 / 500")).toHaveCount(2);
  await press(page, "저장");
  await expect(field(page, "저자")).toBeFocused();
  await expect(field(page, "저자")).toHaveAccessibleDescription(/저자가 너무 깁니다\./u);
  await expect(drawer(page).getByText("출판사가 너무 깁니다.")).toBeVisible();
  await expectAccessible(page);

  await field(page, "저자").fill("😀".repeat(500));
  await field(page, "출판사").fill("가".repeat(500));
  await press(page, "저장");
  await expect(drawer(page)).toBeHidden();
  expect((await stored(author, projectId)).metadata).toMatchObject({
    author: "😀".repeat(500),
    publisher: "가".repeat(500),
  });
});

test("언어 태그를 직접 적고, 태그가 아니면 거절한다", async ({ page, author }) => {
  const projectId = await openBook(page, author);
  await pick(page, "언어", "직접 입력");
  await field(page, "언어 태그").fill("korean!");
  await press(page, "저장");
  await expect(field(page, "언어 태그")).toBeFocused();
  await expect(field(page, "언어 태그")).toHaveAccessibleDescription(
    /언어 태그가 아닙니다\. 예: ko, en-US/u,
  );
  await field(page, "언어 태그").fill("en-US");
  await press(page, "저장");
  await expect(drawer(page)).toBeHidden();
  expect((await stored(author, projectId)).language).toBe("en-US");
});

test("표지를 올리면 서랍과 서버에 있고, 빼면 없어진다", async ({ page, author }) => {
  const projectId = await openBook(page, author);
  await chooseCover(page, { name: "표지.png", mimeType: "image/png", buffer: PNG });
  await expect(cover(page)).toBeVisible();
  await expect
    .poll(async () => await cover(page).evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(7);
  expect((await stored(author, projectId)).coverAssetId).toBeDefined();
  await press(page, "표지 빼기");
  await expect(cover(page)).toBeHidden();
  expect((await stored(author, projectId)).coverAssetId).toBeUndefined();

  // 끌어 놓아도 올라간다.
  await page.evaluate(
    (bytes) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([Uint8Array.from(bytes)], "표지.png", { type: "image/png" }));
      document.body.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer }));
    },
    [...PNG],
  );
  await expect(cover(page)).toBeVisible();
});

test("GIF, 큰 파일, 형식을 속인 파일은 이유를 보이고 표지가 되지 않는다", async ({
  page,
  author,
}) => {
  const projectId = await openBook(page, author);
  const alert = drawer(page).getByRole("alert");
  const gif = Buffer.from("GIF89a\x07\x00\x03\x00\x00\x00\x00;", "latin1");
  await chooseCover(page, { name: "표지.gif", mimeType: "image/gif", buffer: gif });
  await expect(alert).toContainText("쓸 수 없는 형식입니다.");
  const big = Buffer.concat([PNG, Buffer.alloc(MAX_COVER_BYTES + 1_000_000)]);
  await chooseCover(page, { name: "큰 표지.png", mimeType: "image/png", buffer: big });
  await expect(alert).toContainText("파일이 너무 큽니다.");
  await chooseCover(page, { name: "속인 표지.png", mimeType: "image/png", buffer: gif });
  await expect(alert).toContainText("파일 이름과 내용의 형식이 다릅니다.");
  await expectAccessible(page);
  expect((await stored(author, projectId)).coverAssetId).toBeUndefined();
});

test("고치는 동안 다른 탭이 저장하면 알리고, 새로 불러오면 새 값이 보인다", async ({
  context,
  page,
  author,
}) => {
  const projectId = await openBook(page, author);
  await field(page, "저자").fill("내가 쓴 저자");

  const other = await context.newPage();
  await other.goto(page.url());
  await openBookInfo(other);
  await field(other, "제목").fill("여름밤");
  await press(other, "저장");
  await expect(drawer(other)).toBeHidden();

  await page.bringToFront();
  await expect(drawer(page).getByText("다른 곳에서 책 정보가 바뀌었습니다.")).toBeVisible();
  await expect(field(page, "저자")).toHaveValue("내가 쓴 저자");
  await expectAccessible(page);
  await press(page, "새로 불러오기");
  await expect(field(page, "제목")).toHaveValue("여름밤");
  await expect(field(page, "저자")).toHaveValue("");
  expect((await stored(author, projectId)).title).toBe("여름밤");
});

test("새로 쓴 책에는 보고서가 없고, 가져온 책에서는 보고서로 간다", async ({ page, author }) => {
  test.setTimeout(60_000);
  await openBook(page, author);
  await expect(button(page, "휴지통으로 옮기기")).toBeVisible();
  await expect(drawer(page).getByRole("link", { name: "가져오기 보고서" })).toBeHidden();

  const { convex } = author;
  const source = await readFile(MINIMAL);
  const { importId, uploadUrl } = await convex.action(api.imports.requestUpload, {
    byteSize: source.length,
    requestKey: "book-info",
  });
  expect((await fetch(uploadUrl ?? "", { method: "PUT", body: Uint8Array.from(source) })).ok).toBe(
    true,
  );
  await convex.action(api.imports.begin, { importId });
  const progress = async () => (await convex.query(api.imports.get, { importId })).progress;
  await expect.poll(progress, { timeout: 30_000 }).toMatchObject({ status: "done" });
  const imported = await progress();
  if (imported.status !== "done") {
    throw new Error("가져오기가 끝나지 않았다");
  }
  await page.goto(`/books/${imported.projectId}`);
  await openBookInfo(page);
  await expect(drawer(page).getByText("이 책은 원래 책의 목차를 씁니다.")).toBeVisible();
  await expectAccessible(page);
  await drawer(page).getByRole("link", { name: "가져오기 보고서" }).press("Enter");
  await expect(page).toHaveURL(`/imports/${importId}`);
});

test("휴지통으로 옮기면 서재로 가고, 되돌리면 되살아난다", async ({ page, author }) => {
  const projectId = await openBook(page, author);
  await press(page, "휴지통으로 옮기기");
  await expect(page).toHaveURL("/");
  await expect(stored(author, projectId)).rejects.toThrow("not-found");
  await page.getByRole("button", { name: "되돌리기" }).press("Enter");
  await expect
    .poll(
      async () =>
        await stored(author, projectId).then(
          ({ title }) => title,
          () => null,
        ),
    )
    .toBe("봄밤");
});

test("서재에서 열면 받는 동안 회색 판이 있고, 다른 책을 열면 그 책의 정보가 보인다", async ({
  context,
  page,
  author,
}) => {
  const network = await controlNetwork(context);
  await seedBook(author, { title: "봄밤" });
  await seedBook(author, { title: "여름밤" });
  await page.goto("/");
  const openFrom = async (title: string) => {
    const tile = page.getByRole("listitem").filter({ hasText: title });
    await tile.getByRole("button", { name: "더 보기" }).press("Enter");
    await page.getByRole("menuitem", { name: "책 정보" }).press("Enter");
  };
  await openFrom("봄밤");
  await expect(field(page, "제목")).toHaveValue("봄밤");
  await press(page, "그만두기");
  await expect(drawer(page)).toBeHidden();

  await network.cut();
  await openFrom("여름밤");
  await expect(drawer(page).getByText("책 정보를 불러오는 중")).toBeAttached();
  await expect(drawer(page)).toHaveCSS("opacity", "1");
  await expect(button(page, "저장")).toBeDisabled();
  await expectAccessible(page);
  await network.restore();
  await expect(field(page, "제목")).toHaveValue("여름밤", { timeout: 20_000 });
});

test("마우스 없이 책 정보를 고치고 저장한 뒤 연 버튼으로 돌아온다", async ({
  browserName,
  page,
  author,
}) => {
  const projectId = await openBook(page, author);
  // macOS 의 webkit 은 `Tab` 으로 버튼에 가지 않고 `Alt+Tab` 으로 간다.
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  const tabTo = async (target: ReturnType<typeof field>) => {
    await expect(async () => {
      if (!(await target.evaluate((element) => element === document.activeElement))) {
        await page.keyboard.press(tab);
      }
      await expect(target).toBeFocused({ timeout: 100 });
    }).toPass({ timeout: 15_000, intervals: [0] });
  };
  await expect(field(page, "제목")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Summer");
  await tabTo(field(page, "저자"));
  await page.keyboard.type("Han");
  await tabTo(drawer(page).getByRole("combobox", { name: "언어" }));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: "한국어" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await tabTo(field(page, "더할 주제"));
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await page.keyboard.press("Enter");
  await expect(button(page, "two 빼기")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("저장하지 않은 내용이 있습니다.")).toBeVisible();
  await page.getByRole("button", { name: "계속 고치기" }).press("Enter");
  await tabTo(button(page, "저장"));
  await page.keyboard.press("Enter");

  await expect(drawer(page)).toBeHidden();
  await expect(
    page.getByRole("banner").getByRole("button", { name: "책 정보", exact: true }),
  ).toBeFocused();
  expect(await stored(author, projectId)).toMatchObject({
    title: "Summer",
    language: "en",
    metadata: { author: "Han", subjects: ["one", "two"], contributors: [] },
  });
});

test("폭 세 가지에서 긴 책 정보도 가로로 밀리지 않고 접근성 위반이 없다", async ({
  page,
  author,
}) => {
  test.slow();
  const long = "띄어쓰기없는글".repeat(14);
  const { projectId, chapterIds } = await seedBook(author, { chapters: [{ title: "1화" }] });
  const coverAssetId = await seedImage(author, projectId, { kind: "cover" });
  await author.convex.mutation(api.projects.save, {
    projectId,
    title: long,
    coverAssetId,
    metadata: {
      author: long,
      description: long.repeat(5),
      subjects: Array.from({ length: 40 }, (_, index) => `${index}${long.slice(0, 90)}`),
      contributors: [{ name: long, role: "띄어쓰기없는역할".repeat(6) }],
    },
  });
  await page.goto(`/books/${projectId}/chapters/${chapterIds[0]}`);
  await openBookInfo(page);
  await expect(cover(page)).toBeVisible();
  await expect(drawer(page).getByText("40개까지 넣을 수 있습니다")).toBeAttached();
  await atEachWidth(page, async (width) => {
    await expectAccessible(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    const body = field(page, "제목").locator(
      "xpath=ancestor::div[contains(@class,'overflow-y-auto')]",
    );
    expect(await body.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });
});
