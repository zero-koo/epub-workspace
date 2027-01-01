/** 책마다의 색(docs/SCREENS.md §2.1). 색마다의 명암비는 `tests/styles.test.ts` 가 본다. */

import { Buffer } from "node:buffer";
import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { expect, type Locator, type Page } from "@playwright/test";
import { looksOf } from "../src/features/bookColor/palette.js";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import { failFunction } from "./support/failure.js";
import { PNG, seedCover, seedImage, stripedCover } from "./support/images.js";
import { expectSoundScreen } from "./support/screen.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

const NIGHT = stripedCover("#1f2a55", "#1f2a55", "#ffe3a3", "#141c3d");
const GRAY = stripedCover("#ffffff", "#808080", "#000000");
/** `styles.css` 의 `indigo`, 밝은 화면. */
const INDIGO = {
  ...{ primary: "rgb(59, 70, 150)", panel: "rgb(244, 246, 254)" },
  selected: "rgb(229, 234, 255)",
};
const NEUTRAL = { primary: "rgb(24, 24, 27)", panel: "rgb(250, 250, 250)" };
const WHITE = "rgb(255, 255, 255)";

const manuscript = (page: Page) => page.getByRole("textbox", { name: "원고" });
const root = (page: Page) => page.locator("html");
const shapeCover = (page: Page, title: string) =>
  page
    .getByRole("main")
    .getByRole("listitem")
    .filter({ hasText: title })
    .locator("[data-book-color]");

async function seedChapter(author: Author, title = "봄밤") {
  const { projectId, chapterIds } = await seedBook(author, {
    title,
    chapters: [{ title: "1화", doc: paragraphs("비가 그쳤다.") }, { title: "2화" }],
  });
  return { projectId, address: `/books/${projectId}/chapters/${chapterIds[0]}` };
}

const stored = async (author: Author, projectId: Id<"projects">) =>
  (await author.convex.query(api.projects.get, { projectId })).coverColor;

/** 그릴 때마다 위 막대와 주 버튼의 바탕을 적는다. 같은 것이 이어지면 한 번만 적는다. */
async function watchPaint(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(globalThis, { paintedColors: seen });
    const look = () => {
      const bar = document.querySelector("[data-fills-window] header");
      const button = [...(bar?.querySelectorAll("button") ?? [])].at(-1);
      if (bar !== null && button !== undefined) {
        const now = [bar, button].map((part) => getComputedStyle(part).backgroundColor).join(" / ");
        if (seen.at(-1) !== now) {
          seen.push(now);
        }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  return async () =>
    await page.evaluate(() => (globalThis as unknown as { paintedColors: string[] }).paintedColors);
}

test("책을 열면 띠, 막대, 목록, 고른 챕터, 커서, 주 버튼이 그 책의 색이고 떠나면 무채색이다", async ({
  page,
  author,
}) => {
  const { projectId, address } = await seedChapter(author);
  const coverAssetId = await seedImage(author, projectId, { kind: "cover", bytes: NIGHT });
  await author.convex.mutation(api.projects.save, {
    ...{ projectId, coverAssetId, coverColor: "indigo" },
  });
  await page.goto(address);
  await expect(manuscript(page)).toContainText("비가 그쳤다.");

  const frame = page.locator("[data-fills-window]");
  await expect(frame).toHaveCSS("border-left-color", INDIGO.primary);
  await expect(frame).toHaveCSS("border-left-width", "10px");
  const chapters = page.getByRole("navigation", { name: "챕터" });
  for (const part of [
    page.getByRole("banner"),
    page.getByRole("navigation", { name: "도구" }),
    chapters,
    page.getByRole("contentinfo"),
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: 어느 자리가 틀렸는지 차례로 본다
    await expect(part).toHaveCSS("background-color", INDIGO.panel);
  }
  const current = chapters.getByRole("link", { name: "1화" });
  await expect(current).toHaveCSS("color", INDIGO.primary);
  await expect(chapters.getByRole("listitem").filter({ hasText: "1화" })).toHaveCSS(
    "background-color",
    INDIGO.selected,
  );
  await expect(chapters.getByRole("link", { name: "2화" })).toHaveCSS("color", NEUTRAL.primary);
  await expect(manuscript(page)).toHaveCSS("caret-color", INDIGO.primary);
  await expect(page.getByRole("button", { name: "내보내기" })).toHaveCSS(
    "background-color",
    INDIGO.primary,
  );
  await expect(page.locator("body")).toHaveCSS("background-color", WHITE);

  // `<body>` 로 옮겨 그려지는 것.
  await page.getByRole("button", { name: "책 정보" }).press("Enter");
  const drawer = page.getByRole("dialog", { name: "책 정보" });
  await expect(drawer).toHaveCSS("background-color", INDIGO.panel);
  await expect(drawer.getByRole("button", { name: "저장" })).toHaveCSS(
    "background-color",
    INDIGO.primary,
  );
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await chapters.getByRole("button", { name: "더 보기" }).first().press("Enter");
  await expect(page.getByRole("menu")).toHaveCSS("background-color", INDIGO.panel);
  await page.keyboard.press("Escape");
  await expectSoundScreen(page);

  await page.getByRole("link", { name: "서재" }).press("Enter");
  await expect(page.getByRole("button", { name: "새 책" })).toHaveCSS(
    "background-color",
    NEUTRAL.primary,
  );
  await expect(page.getByRole("banner")).toHaveCSS("background-color", NEUTRAL.panel);
});

test("색이 없는 기존 표지는 서재가 받은 그림에서 색을 읽어 적고, 다른 기기에서도 같다", async ({
  page,
  author,
  openAs,
}) => {
  const { projectId, address } = await seedChapter(author);
  await seedCover(author, projectId, NIGHT);
  const reads: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("signature=")) {
      reads.push(request.url());
    }
  });
  await page.goto("/");
  await expect.poll(async () => await stored(author, projectId)).toBe("indigo");
  // 색 때문에 파일을 더 읽지 않는다.
  expect(reads).toHaveLength(1);

  await page.goto(address);
  await expect(root(page)).toHaveAttribute("data-book-color", "indigo");
  const other = await openAs(author);
  await other.goto(address);
  await expect(root(other)).toHaveAttribute("data-book-color", "indigo");
});

test("표지가 없는 책은 새로고침해도, 다른 기기에서도 서재와 같은 색이다", async ({
  page,
  author,
  openAs,
}) => {
  const { projectId, address } = await seedChapter(author);
  const { color } = looksOf(projectId);
  const other = await openAs(author);
  for (const view of [page, page, other]) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 같은 화면을 다시 연다
    await view.goto(address);
    await expect(root(view)).toHaveAttribute("data-book-color", color);
    await view.goto("/");
    await expect(shapeCover(view, "봄밤")).toHaveAttribute("data-book-color", color);
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
});

for (const [name, bytes] of [
  ["색을 아직 적지 않은 표지", NIGHT],
  ["표지가 없는 책", null],
] as const) {
  test(`${name}: 주소로 바로 열어도 다른 색이 먼저 보이지 않는다`, async ({ page, author }) => {
    const { projectId, address } = await seedChapter(author);
    if (bytes !== null) {
      await seedCover(author, projectId, bytes);
    }
    const painted = await watchPaint(page);
    await page.goto(address);
    await expect(root(page)).toHaveAttribute(
      "data-book-color",
      bytes === null ? looksOf(projectId).color : "indigo",
    );
    await expect(manuscript(page)).toContainText("비가 그쳤다.");

    // 물들이기 전에는 바탕이 모두 비어 있다.
    const blank = `${WHITE} / ${WHITE}`;
    await expect
      .poll(async () => (await painted()).filter((colors) => colors !== blank).length)
      .toBe(1);
    expect((await painted()).at(-1)).not.toBe(blank);
  });
}

test("색을 모르는 동안에도 불러오는 중의 회색 판은 보인다", async ({ page, author }) => {
  const { address } = await seedChapter(author);
  // 책의 답이 오지 않아 색을 모르는 채로 머문다.
  await failFunction(page, "projects:get");
  await page.goto(address);
  await expect(root(page)).toHaveAttribute("data-book-color", "unknown");
  const selected = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.className = "bg-selected";
    document.body.append(probe);
    return getComputedStyle(probe).backgroundColor;
  });
  expect(selected).toBe("rgb(237, 237, 240)");
});

test("무채색 표지는 먹색이고, 열 수 없는 표지는 표지가 없는 책처럼 보인다", async ({
  page,
  author,
}) => {
  const gray = await seedChapter(author, "흑백");
  await seedCover(author, gray.projectId, GRAY);
  await page.goto(gray.address);
  await expect(root(page)).toHaveAttribute("data-book-color", "ink");
  // 읽은 색은 적히기 전에 칠해진다.
  await expect.poll(async () => await stored(author, gray.projectId)).toBe("ink");

  const broken = await seedChapter(author, "깨진 표지");
  // 서버가 보는 형식과 크기는 멀쩡하고, 브라우저가 보는 머리말의 검사값(29번째 바이트부터)이 틀리다.
  const bytes = Buffer.from(PNG);
  bytes.writeUInt32BE(0, 29);
  await seedCover(author, broken.projectId, bytes);
  const { color } = looksOf(broken.projectId);
  await page.goto(broken.address);
  await expect(root(page)).toHaveAttribute("data-book-color", color);
  await expect(manuscript(page)).toContainText("비가 그쳤다.");
  await page.goto("/");
  await expect(shapeCover(page, "깨진 표지")).toHaveAttribute("data-book-color", color);
  expect(await stored(author, broken.projectId)).toBeUndefined();
});

test("책 정보에서 표지를 올리고 바꾸고 빼면 그때마다 책의 색이 따라온다", async ({
  page,
  author,
}) => {
  const { projectId, address } = await seedChapter(author);
  await page.goto(address);
  await page.getByRole("button", { name: "책 정보" }).press("Enter");
  const drawer = page.getByRole("dialog", { name: "책 정보" });
  const upload = async (buffer: Buffer) =>
    await drawer
      .locator("input[type=file]")
      .setInputFiles({ name: "표지.png", mimeType: "image/png", buffer });

  await upload(NIGHT);
  await expect(root(page)).toHaveAttribute("data-book-color", "indigo");
  // 자동 색이 우연히 표지의 색과 같을 수 있어 적힌 것도 기다린다.
  await expect.poll(async () => await stored(author, projectId)).toBe("indigo");
  // 앞의 저장이 끝나야 다시 올릴 수 있다.
  await expect(drawer.getByRole("progressbar")).toBeHidden();
  await upload(stripedCover("#0f8a8a"));
  await expect(root(page)).toHaveAttribute("data-book-color", "teal");
  await expect.poll(async () => await stored(author, projectId)).toBe("teal");
  await drawer.getByRole("button", { name: "표지 빼기" }).press("Enter");
  await expect(root(page)).toHaveAttribute("data-book-color", looksOf(projectId).color);
  await expect.poll(async () => await stored(author, projectId)).toBeUndefined();
});

test("도형 표지의 제목은 길어도 도형과 겹치지 않고 다섯 줄까지 보인다", async ({
  page,
  author,
}) => {
  const titles = [
    "봄밤",
    "황녀는 은퇴하고 싶다",
    "회귀한 천재 마법사가 조용히 살아가는 법",
    "띄어쓰지않은아주긴제목".repeat(10),
  ];
  for (const title of titles) {
    // biome-ignore lint/performance/noAwaitInLoops: 서재의 차례를 정한다
    await seedBook(author, { title });
  }
  await page.goto("/");
  const covers = page.getByRole("main").locator("[data-book-color]");
  await expect(covers).toHaveCount(titles.length);
  const inks = async () =>
    await covers.evaluateAll((all) =>
      all.map((cover) => {
        const { backgroundColor, color } = getComputedStyle(cover);
        return { backgroundColor, color };
      }),
    );
  const inLight = await inks();
  expect(inLight.map(({ color }) => color)).toEqual(titles.map(() => WHITE));
  // 접근성 검사는 읽어 주지 않는 칸의 명암비를 보지 않는다.
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await inks()).toEqual(inLight);
  await page.emulateMedia({ colorScheme: "light" });
  await atEachWidth(page, async () => {
    for (const cover of await covers.all()) {
      // biome-ignore lint/performance/noAwaitInLoops: 칸마다 잰다
      expect(await fitOf(cover)).toEqual({ isAboveShape: true, isInside: true });
    }
    // 이만한 제목은 가장 좁은 칸에서도 줄이지 않는다.
    const whole = covers.filter({ hasText: "회귀한" }).locator("p");
    const hidden = await whole.evaluate((text) => text.scrollHeight - text.clientHeight);
    expect(hidden).toBeLessThanOrEqual(1);
  });
  await expectSoundScreen(page);
});

/** 제목이 도형이 시작하는 곳(위에서 55%)보다 위에 있고 옆으로 넘치지 않는지 본다. */
const fitOf = async (cover: Locator) =>
  await cover.evaluate((element) => {
    const title = element.querySelector("p");
    if (title === null) {
      throw new Error("제목이 없다");
    }
    const [box, text] = [element.getBoundingClientRect(), title.getBoundingClientRect()];
    return {
      isAboveShape: text.bottom <= box.top + box.height * 0.55,
      isInside: title.scrollWidth <= title.clientWidth,
    };
  });
