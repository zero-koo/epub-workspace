import { readFile } from "node:fs/promises";
import process from "node:process";
import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type Download, expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, type SeededChapter, seedBook } from "./support/books.js";
import { controlNetwork } from "./support/network.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

/** 받은 파일에서 보는 것. `@epub/epub` 의 `ParsedEpub` 가운데 일부다. */
interface ParsedEpub {
  book: { title: string; chapters: { title: string }[] };
}
// 편집기의 의존성이 아니고, 정적으로 부르면 타입 검사가 이 프로젝트의 파일로 센다.
const EPUB = new URL("../../../packages/epub/src/index.ts", import.meta.url);

/** 작업자가 책을 만들고 검사까지 시도하는 시간. */
const EXPORT_MS = 30_000;
const MAX_TABS = 60;
const FINISHED = "다 만들었습니다.";
const NOT_CHECKED = "표준 검사를 하지 못함";

const manuscript = (page: Page) => page.getByRole("textbox", { name: "원고" });
const exportWindow = (page: Page) => page.getByRole("dialog", { name: "내보내기" });
const exportButton = (page: Page) =>
  exportWindow(page).getByRole("button", { name: "내보내기", exact: true });
const downloadButton = (page: Page) =>
  exportWindow(page).getByRole("button", { name: "내려받기" }).first();
/** 위 막대의 버튼. 내보내는 동안에는 이름에 「내보내는 중」이 붙는다. */
const openButton = (page: Page) =>
  page.getByRole("banner").getByRole("button", { name: /^내보내기/u });

async function openBook(
  page: Page,
  author: Author,
  title = "봄/밤",
  chapters: SeededChapter[] = [{ title: "1화", doc: paragraphs("첫 문단") }],
) {
  const { projectId, chapterIds } = await seedBook(author, { title, chapters });
  await page.goto(`/books/${projectId}/chapters/${chapterIds[0]}`);
  await expect(manuscript(page)).toBeVisible();
  return { projectId, chapterIds };
}

async function openWindow(page: Page): Promise<void> {
  await openButton(page).press("Enter");
  await expect(exportWindow(page)).toBeVisible();
}

async function write(page: Page, text: string): Promise<void> {
  await manuscript(page).focus();
  await page.keyboard.type(text);
}

/** 버튼을 눌러 받은 파일. */
async function receive(page: Page, press: () => Promise<void>): Promise<Download> {
  const downloading = page.waitForEvent("download");
  await press();
  return await downloading;
}

/** 가져오기와 같은 코드로 읽는다. */
async function read(download: Download): Promise<ParsedEpub> {
  const { parseEpub } = (await import(EPUB.href)) as {
    parseEpub: (bytes: Uint8Array) => Promise<ParsedEpub>;
  };
  return await parseEpub(new Uint8Array(await readFile(await download.path())));
}

const wordsIn = ({ book }: ParsedEpub): string => JSON.stringify(book.chapters);

/** 키보드만으로 초점을 옮긴다. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  // Mac 의 Safari 는 `Tab` 만으로 링크와 버튼에 가지 않는다.
  const isMacWebkit =
    page.context().browser()?.browserType().name() === "webkit" && process.platform === "darwin";
  const key = isMacWebkit ? "Alt+Tab" : "Tab";
  for (let count = 0; count < MAX_TABS; count++) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 칸씩 옮기며 본다
    await page.keyboard.press(key);
    if (await target.evaluate((element) => element === document.activeElement)) {
      return;
    }
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
  throw new Error("Tab 으로 갈 수 없다");
}

/** 서버의 답 가운데 `exports.list` 와 `exports.get` 의 값을 바꾼다. 실제로 만들 수 없는 결과를 보려는 것이다. */
async function answerExports(page: Page, answers: { list: object[]; get?: object }): Promise<void> {
  await page.routeWebSocket(/\/sync$/u, (socket) => {
    const server = socket.connectToServer();
    const replaced = new Map<number, unknown>();
    socket.onMessage((message) => {
      const sent = JSON.parse(String(message)) as {
        type: string;
        modifications?: { type: string; queryId: number; udfPath?: string }[];
      };
      for (const { type, queryId, udfPath } of sent.modifications ?? []) {
        if (type === "Add" && udfPath === "exports:list") {
          replaced.set(queryId, answers.list);
        } else if (type === "Add" && udfPath === "exports:get") {
          replaced.set(queryId, answers.get);
        }
      }
      server.send(message);
    });
    server.onMessage((message) => {
      const received = JSON.parse(String(message)) as {
        modifications?: { type: string; queryId: number }[];
      };
      const modifications = received.modifications?.map((change) =>
        replaced.has(change.queryId)
          ? {
              ...{ type: "QueryUpdated", logLines: [], journal: null },
              queryId: change.queryId,
              value: replaced.get(change.queryId),
            }
          : change,
      );
      socket.send(JSON.stringify({ ...received, ...(modifications && { modifications }) }));
    });
  });
}

/** 「끝났다」는 답을 놓아줄 때까지 붙든다. 작업자가 빨라 진행을 볼 틈이 없어서다. */
async function holdFinish(page: Page): Promise<() => void> {
  const held: (() => void)[] = [];
  let isReleased = false;
  await page.routeWebSocket(/\/sync$/u, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      const send = () => socket.send(message);
      if (!isReleased && (held.length > 0 || String(message).includes('"status":"done"'))) {
        held.push(send);
      } else {
        send();
      }
    });
  });
  return () => {
    isReleased = true;
    for (const send of held.splice(0)) {
      send();
    }
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const exported = (exportId: string, progress: object) => ({
  exportId,
  startedAt: 0,
  options: { includeDrafts: false, validate: true },
  progress,
});
const doneWith = (status: string, counts: object = {}, hasFile = true) => ({
  ...{ status: "done", finishedAt: Date.now() - DAY_MS, hasFile },
  validation: { status, errors: 0, warnings: 0, ...counts },
});

test("키보드만으로 내보내고 책 제목으로 된 파일을 받으면 방금 친 글이 있다", async ({
  page,
  author,
}) => {
  test.setTimeout(2 * EXPORT_MS);
  await openBook(page, author);
  await write(page, "방금 친 글 ");
  // 자동 저장을 기다리지 않는다.
  await tabTo(page, openButton(page));
  await page.keyboard.press("Enter");
  await expect(exportWindow(page).getByText("아직 내보낸 파일이 없습니다.")).toBeVisible();
  await expect(exportWindow(page).getByRole("switch", { name: "표준 검사" })).toBeFocused();
  await tabTo(page, exportButton(page));
  await page.keyboard.press("Enter");

  await expect(exportWindow(page).getByText(FINISHED)).toBeVisible({ timeout: EXPORT_MS });
  await expect(exportWindow(page).getByText(NOT_CHECKED)).toBeVisible();
  await expectAccessible(page);
  await tabTo(page, downloadButton(page));
  const download = await receive(page, async () => await page.keyboard.press("Enter"));
  // Mac 의 webkit 은 한글을 자모로 풀어 준다.
  expect(download.suggestedFilename().normalize()).toBe("봄밤.epub");
  const epub = await read(download);
  expect(epub.book.title).toBe("봄/밤");
  expect(wordsIn(epub)).toContain("방금 친 글 첫 문단");

  await page.keyboard.press("Escape");
  await expect(exportWindow(page)).toBeHidden();
  await expect(openButton(page)).toBeFocused();
});

test("저장하지 못한 글이 있으면 내보내지 않고, 이어지면 그 글까지 내보낸다", async ({
  context,
  page,
  author,
}) => {
  test.setTimeout(2 * EXPORT_MS);
  const network = await controlNetwork(context);
  const { projectId } = await openBook(page, author);
  await network.cut();
  await write(page, "끊긴 채 쓴 글 ");
  await openWindow(page);
  await exportButton(page).press("Enter");
  await expect(
    exportWindow(page).getByText("저장하지 못한 챕터가 있어 내보낼 수 없습니다."),
  ).toBeVisible();
  await expectAccessible(page);
  expect(await author.convex.query(api.exports.list, { projectId })).toEqual([]);
  await exportWindow(page).getByRole("link", { name: "1화" }).press("Enter");
  await expect(exportWindow(page)).toBeHidden();

  await network.restore();
  await openWindow(page);
  // 이어지기를 기다리는 동안에는 여전히 저장하지 못한다.
  await expect(async () => {
    await exportButton(page).press("Enter");
    await expect(exportWindow(page).getByText(FINISHED)).toBeVisible({ timeout: 5000 });
  }).toPass({ timeout: EXPORT_MS });
  const epub = await read(
    await receive(page, async () => await downloadButton(page).press("Enter")),
  );
  expect(wordsIn(epub)).toContain("끊긴 채 쓴 글");
});

test("초안 포함을 켜면 초안까지 들어간다", async ({ page, author }) => {
  test.setTimeout(3 * EXPORT_MS);
  const { chapterIds } = await openBook(page, author, "초안이 있는 책", [
    { title: "1화", doc: paragraphs("하나") },
    { title: "2화", doc: paragraphs("둘") },
  ]);
  await author.convex.mutation(api.chapters.setDraft, {
    chapterId: chapterIds[1] as Id<"chapters">,
    isDraft: true,
  });
  await openWindow(page);
  const drafts = exportWindow(page).getByRole("switch", { name: "초안 챕터 포함" });
  await expect(exportWindow(page).getByText("초안 1개는 책에 들어가지 않습니다.")).toBeVisible();
  const chaptersOf = async () => {
    await exportButton(page).press("Enter");
    await expect(exportWindow(page).getByText(FINISHED)).toBeVisible({ timeout: EXPORT_MS });
    const epub = await read(
      await receive(page, async () => await downloadButton(page).press("Enter")),
    );
    return epub.book.chapters.map(({ title }) => title);
  };
  expect(await chaptersOf()).toEqual(["1화"]);
  await drafts.press("Space");
  await expect(drafts).toBeChecked();
  expect(await chaptersOf()).toEqual(["1화", "2화"]);
  await expect(exportWindow(page).getByRole("listitem")).toHaveCount(1);
});

test("창을 닫았다 열어도 진행이 이어지고 막대에 표시가 있으며, 새로고침하면 지난 파일에 있다", async ({
  page,
  author,
}) => {
  test.setTimeout(2 * EXPORT_MS);
  const release = await holdFinish(page);
  await openBook(page, author);
  await openWindow(page);
  await exportButton(page).press("Enter");
  const progress = exportWindow(page).getByRole("progressbar");
  await expect(progress).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(openButton(page)).toHaveAccessibleName("내보내기 내보내는 중");
  const { width, height } = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: 320, height });
  await page.getByRole("banner").getByRole("button", { name: "더 보기" }).press("Enter");
  await expect(page.getByRole("menuitem", { name: "내보내기 내보내는 중" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width, height });
  await openWindow(page);
  await expect(progress).toBeVisible();
  release();
  await expect(exportWindow(page).getByText(FINISHED)).toBeVisible({ timeout: EXPORT_MS });
  await page.keyboard.press("Escape");
  await expect(openButton(page)).toHaveAccessibleName("내보내기");

  await page.reload();
  await openWindow(page);
  await expect(exportWindow(page).getByRole("listitem")).toHaveCount(1);
  await expect(exportWindow(page).getByRole("listitem")).toContainText(NOT_CHECKED);
});

test("창을 닫은 사이 끝나면 알리고, 다른 창에 입력이 있으면 그 창을 닫은 뒤에 알린다", async ({
  page,
  author,
}) => {
  test.setTimeout(2 * EXPORT_MS);
  const release = await holdFinish(page);
  await openBook(page, author);
  await openWindow(page);
  await exportButton(page).press("Enter");
  await expect(exportWindow(page).getByRole("progressbar")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(exportWindow(page)).toBeHidden();

  await page.getByRole("banner").getByRole("button", { name: "책 정보" }).press("Enter");
  const drawer = page.getByRole("dialog", { name: "책 정보" });
  await drawer.getByRole("textbox", { name: "출판사" }).fill("달빛");
  release();
  const notice = page.getByRole("status", { name: "알림" });
  await expect(page.getByText("내보내는 중")).toHaveCount(0, { timeout: EXPORT_MS });
  await expect(drawer.getByRole("textbox", { name: "출판사" })).toHaveValue("달빛");
  await expect(notice.getByText("책을 다 만들었습니다.")).toHaveCount(0);

  await drawer.getByRole("button", { name: "저장", exact: true }).press("Enter");
  await expect(notice).toContainText("책을 다 만들었습니다.");
  await expectAccessible(page);
  await notice.getByRole("button", { name: "열기" }).press("Enter");
  await expect(exportWindow(page).getByText(FINISHED)).toBeVisible();
  await expect(notice.getByText("책을 다 만들었습니다.")).toHaveCount(0);
});

test("내용을 바꿔 다시 누르면 새 내보내기를 따라간다", async ({ page, author }) => {
  test.setTimeout(2 * EXPORT_MS);
  await openBook(page, author);
  await openWindow(page);
  await exportButton(page).press("Enter");
  await expect(exportWindow(page).getByRole("progressbar")).toBeVisible();
  await page.keyboard.press("Escape");
  await write(page, "바꾼 글 ");
  await openWindow(page);
  await exportWindow(page).getByRole("switch", { name: "표준 검사" }).press("Space");
  // 서버가 첫 내보내기를 받기 전에는 버튼이 눌리지 않는다.
  await expect(exportButton(page)).toBeEnabled();
  await exportButton(page).press("Enter");
  // 둘째 것에만 있는 결과가 「지난 파일」이 아니라 진행 자리에 나온다.
  await expect(exportWindow(page).getByText("표준 검사 안 함")).toBeVisible({ timeout: EXPORT_MS });
  await expect(
    exportWindow(page).getByRole("listitem").filter({ hasText: "표준 검사 안 함" }),
  ).toHaveCount(0);
  const epub = await read(
    await receive(page, async () => await downloadButton(page).press("Enter")),
  );
  expect(wordsIn(epub)).toContain("바꾼 글");
});

test("내용을 읽지 못하면 서명 주소를 바로 열어 받는다", async ({ context, page, author }) => {
  test.setTimeout(2 * EXPORT_MS);
  await openBook(page, author);
  await openWindow(page);
  await exportButton(page).press("Enter");
  await expect(exportWindow(page).getByText(FINISHED)).toBeVisible({ timeout: EXPORT_MS });
  // 화면이 읽는 것만 막는다. 새 탭이 여는 것은 `document` 다.
  await context.route(/\/files\//u, async (route) => {
    await (route.request().resourceType() === "fetch" ? route.abort() : route.continue());
  });
  const opening = context.waitForEvent("page");
  const download = await receive(page, async () => await downloadButton(page).press("Enter"));
  // 집필 화면이 있는 탭은 그대로 두고 새 탭에 연다.
  await opening;
  expect(download.suggestedFilename()).toMatch(/^[0-9a-z]+\.epub$/u);
  expect(wordsIn(await read(download))).toContain("첫 문단");
  await expect(exportWindow(page).getByRole("link", { name: "파일 열기" })).toBeVisible();
  await expectAccessible(page);
});

test("모든 결과가 보이는 창이 두 화면색과 세 폭에서 접근성을 지키고 밀리지 않는다", async ({
  page,
  author,
}) => {
  test.setTimeout(2 * EXPORT_MS);
  const issue = {
    severity: "error",
    code: "RSC-005",
    message: `Error while parsing file: element "${"x".repeat(80)}" not allowed here`,
    path: `EPUB/${"chapter".repeat(20)}.xhtml`,
    line: 12,
  };
  await answerExports(page, {
    list: [
      exported("running", { status: "packaging" }),
      exported("fail", doneWith("fail", { errors: 2 })),
      exported("pass", doneWith("pass", { warnings: 3 })),
      exported("broken", doneWith("failed-to-run")),
      exported("off", doneWith("skipped-by-user")),
      exported("limited", doneWith("skipped-rate-limited", {}, false)),
      exported("failed", { ...doneWith("pass"), status: "failed", error: "worker-failed" }),
    ],
    get: exported("fail", {
      ...{ status: "done", finishedAt: Date.now(), hasFile: true },
      validation: { status: "fail", issues: [issue, issue], omittedIssues: 0 },
    }),
  });
  const { chapterIds } = await openBook(page, author);
  await author.convex.mutation(api.chapters.setDraft, {
    chapterId: chapterIds[0] as Id<"chapters">,
    isDraft: true,
  });
  await openWindow(page);
  const dialog = exportWindow(page);
  await expect(dialog.getByRole("switch")).toHaveCount(2);
  await dialog.getByRole("button", { name: "자세히" }).first().press("Enter");
  await expect(dialog.getByRole("list", { name: "문제 목록" }).getByRole("listitem")).toHaveCount(
    2,
  );
  for (const text of [
    "책을 만드는 중",
    "표준에 어긋난 곳 2건",
    "책은 받을 수 있지만 일부 앱에서 열리지 않을 수 있습니다.",
    "표준 검사 통과 · 참고할 것 3건",
    NOT_CHECKED,
    "표준 검사 안 함",
    "오늘 검사 횟수를 다 써서 검사하지 않음",
    "파일은 최근 5개까지 남습니다",
    "내보내지 못했습니다. 잠시 뒤에 다시 시도해 주세요.",
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: 한 화면의 글을 차례로 본다
    await expect(dialog.getByText(text, { exact: true })).toBeVisible();
  }
  await atEachWidth(page, async (width) => {
    const overflows = await page.evaluate(() => {
      const pageWidth = document.documentElement.scrollWidth;
      const clipped = [...document.querySelectorAll("[role=dialog], [role=dialog] *")].filter(
        (element) =>
          element.clientWidth > 1 &&
          element.scrollWidth > element.clientWidth + 1 &&
          getComputedStyle(element).overflowX !== "visible",
      );
      return { page: pageWidth > innerWidth, clipped: clipped.map(({ className }) => className) };
    });
    expect(overflows, String(width)).toEqual({ page: false, clipped: [] });
    const box = await dialog.boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(width);
    await expectAccessible(page);
  });
});
