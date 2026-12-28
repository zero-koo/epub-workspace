import type { Buffer } from "node:buffer";
import { open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { api } from "@epub/backend/convex/_generated/api.js";
import { type BrowserContext, expect, type Page, type Route } from "@playwright/test";
import { FIXTURES, toEpub } from "../../../fixtures/src/synthetic.js";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

const SYNTHETIC = join(import.meta.dirname, "../../../fixtures/synthetic");
const MINIMAL = join(SYNTHETIC, "minimal-3.epub");
const UPLOAD = "**/api/blob/**";
const PUT = "PUT";
const CUT = "다른 탭에서 올리는 중이거나 올리기가 끊겼습니다.";
const CLOSED_TITLE = "가장 작은 책";
/** 큰 책 하나를 가져오는 시간. */
const LONG = 90_000;

const progress = (page: Page) => page.getByRole("region", { name: "가져오기" });
const lines = (page: Page) => progress(page).getByRole("listitem");

/** 올리다 그만둔 가져오기. 창에 「다시 고르기」가 있는 줄 하나가 생긴다. */
async function seedFailure({ convex }: Author) {
  const { importId } = await convex.action(api.imports.requestUpload, {
    byteSize: 1,
    requestKey: crypto.randomUUID(),
  });
  await convex.mutation(api.imports.cancel, { importId });
}

type PickedFile = string | { name: string; mimeType: string; buffer: Buffer };

/** 창에서 파일을 고른다. 서재의 「가져오기」와 같은 `start` 로 이어진다. */
async function pick(page: Page, author: Author, file: PickedFile) {
  await seedFailure(author);
  const choosing = page.waitForEvent("filechooser");
  await progress(page).getByRole("button", { name: "다시 고르기" }).first().press("Enter");
  await (await choosing).setFiles(file);
}

/** 화면을 거치지 않고 가져온다. */
async function importBook({ convex }: Author, bytes: Uint8Array) {
  const { importId, uploadUrl } = await convex.action(api.imports.requestUpload, {
    byteSize: bytes.length,
    requestKey: crypto.randomUUID(),
  });
  await fetch(uploadUrl ?? "", { method: PUT, body: Uint8Array.from(bytes) });
  await convex.action(api.imports.begin, { importId });
  const read = async () => (await convex.query(api.imports.get, { importId })).progress;
  await expect.poll(read, { timeout: 30_000 }).toMatchObject({ status: "done" });
  const done = await read();
  if (done.status !== "done") {
    throw new Error("가져오기가 끝나지 않았다");
  }
  return { importId, projectId: done.projectId };
}

/** 픽스처의 문서마다 `</body>` 앞에 `extra` 를 넣은 책. */
async function withMarkup(name: string, extra: string): Promise<Buffer> {
  const fixture = FIXTURES.find((candidate) => candidate.name === name);
  if (fixture === undefined) {
    throw new Error("픽스처가 없다");
  }
  const files = Object.entries(fixture.files()).map(([path, data]) => [
    path,
    typeof data === "string" && !path.endsWith("nav.xhtml")
      ? data.replace("</body>", `${extra}</body>`)
      : data,
  ]);
  return await toEpub({ name, files: () => Object.fromEntries(files) });
}

const BIG_CHAPTERS = 300;

/** 도는 모습을 볼 만큼 크고 경고가 500건을 넘는 책. 챕터마다 세 가지를 잃는다. */
async function bigBook(): Promise<Buffer> {
  const minimal = FIXTURES.find(({ name }) => name === "minimal-3.epub")?.files() ?? {};
  const names = Array.from({ length: BIG_CHAPTERS }, (_, index) => `big${index + 1}`);
  const items = names.map(
    (name) => `<item id="${name}" href="${name}.xhtml" media-type="application/xhtml+xml"/>`,
  );
  const chapter = `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>화</title></head><body>${LOSSY}${"<p>별이 떠올랐다.</p>".repeat(200)}</body></html>`;
  const files = {
    ...minimal,
    "EPUB/package.opf": `${minimal["EPUB/package.opf"]}`
      .replace("</manifest>", `${items.join("")}</manifest>`)
      .replace("</spine>", `${names.map((name) => `<itemref idref="${name}"/>`).join("")}</spine>`),
    ...Object.fromEntries(names.map((name) => [`EPUB/${name}.xhtml`, chapter])),
  };
  return await toEpub({ name: "big", files: () => files });
}

const TABLE = "<table><tr><td>표</td></tr></table>";
const LOSSY = `<p>넷째 <a href="javascript:x">링크</a></p>${TABLE}<video src="a.mp4"></video>`;

const noSidewaysScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);

/** 올린 것처럼 저장소에 넣는다. Playwright 는 고른 파일의 내용을 요청에서 읽지 못해 따로 준다. */
const store = async (route: Route) => await route.fetch({ postData: await readFile(MINIMAL) });

/** 올리기의 답을 다루고 부른 횟수를 센다. */
async function onUpload(
  context: BrowserContext,
  answer: Parameters<BrowserContext["route"]>[1],
): Promise<() => number> {
  let count = 0;
  await context.route(UPLOAD, async (route, request) => {
    if (request.method() === PUT) {
      count += 1;
      await answer(route, request);
    } else {
      await route.continue();
    }
  });
  return () => count;
}

test("마우스 없이 파일을 고르고, 보고서를 거쳐 그 책을 연다", async ({ page, author }) => {
  await page.goto("/");
  await pick(page, author, MINIMAL);
  const report = progress(page).getByRole("link", { name: "보고서 보기" });
  await expect(report).toBeVisible({ timeout: 30_000 });
  await expect(progress(page)).toContainText("minimal-3.epub");
  await expect(progress(page)).toContainText(`『${CLOSED_TITLE}』을 가져왔습니다.`);
  await report.press("Enter");

  await expect(page).toHaveURL(/\/imports\/\w+$/u);
  await expect(page.getByRole("heading", { level: 1, name: CLOSED_TITLE })).toBeVisible();
  await expect(page.getByText("빠지거나 바뀐 내용이 없습니다.")).toBeVisible();
  const [book] = await author.convex.query(api.projects.list, {});
  await page.getByRole("link", { name: "편집기에서 열기" }).press("Enter");
  await expect(page).toHaveURL(new RegExp(`/books/${book?._id}/`, "u"));
});

test("큰 책은 새로고침해도 다른 브라우저에서도 진행이 보이고, 같은 파일은 앞의 것을 따라가며, 경고는 500건까지 보인다", async ({
  page,
  author,
  browser,
}) => {
  test.setTimeout(LONG * 2);
  const buffer = await bigBook();
  const file = { name: "긴 책.epub", mimeType: "application/epub+zip", buffer };
  await page.goto("/");
  await pick(page, author, file);
  const stage = /책을 읽는 중|챕터를 저장하는 중/u;
  await expect(progress(page)).toContainText(stage, { timeout: 20_000 });
  await expect(progress(page)).toContainText("이제 이 탭을 닫아도 됩니다.");

  await page.reload();
  await expect(lines(page).filter({ hasText: stage })).toContainText("긴 책.epub");
  // 심은 토큰은 이 페이지가 이미 새것으로 바꿨다. 옛것을 다시 쓰면 세션이 끊긴다.
  const other = await browser.newContext({ storageState: await page.context().storageState() });
  const elsewhere = await other.newPage();
  await elsewhere.goto("/trash");
  await expect(lines(elsewhere).filter({ hasText: stage })).toHaveCount(1);
  await other.close();

  await pick(page, author, file);
  await expect(progress(page)).toContainText("같은 파일을 이미 가져오는 중입니다.", {
    timeout: 20_000,
  });
  await expect(lines(page).filter({ hasText: stage })).toHaveCount(1);

  const report = progress(page).getByRole("link", { name: "보고서 보기" });
  await expect(report).toHaveCount(1, { timeout: LONG });
  await report.press("Enter");
  await expect(page.getByText(/^챕터 301개 · 확인할 것 900건$/u)).toBeVisible();
  await expect(page.getByText("이 밖에 400건이 더 있습니다.")).toBeVisible();

  const [book] = await author.convex.query(api.projects.list, {});
  const chapters = await author.convex.query(api.chapters.list, { projectId: book!._id });
  await page.getByRole("button", { name: "문단으로 푼 표" }).press("Enter");
  const rows = page.getByRole("main").getByRole("listitem");
  await expect(rows).toHaveCount(50);
  await expect(rows.first().getByRole("link", { name: chapters[1]!.title })).toBeVisible();
  await author.convex.mutation(api.chapters.remove, { chapterId: chapters[1]!._id });
  await expect(rows.first()).toContainText("지운 챕터");
  await expect(rows.first().getByRole("link")).toHaveCount(0);
  await page.getByRole("button", { name: "50건 더 보기" }).press("Enter");
  await expect(rows).toHaveCount(100);
  await expect(rows.nth(50)).toBeFocused();
});

test("올리다 새로고침하면 끊긴 줄이 보이고, 그만두면 한도의 자리가 돌아온다", async ({
  page,
  context,
  author,
}) => {
  page.on("dialog", async (dialog) => await dialog.accept());
  const count = await onUpload(context, () => undefined);
  await page.goto("/");
  await pick(page, author, MINIMAL);
  await expect(progress(page)).toContainText("올리는 중");
  // 자리를 받은 뒤에야 파일 이름이 이 기기에 남는다.
  await expect.poll(count).toBe(1);

  await page.reload();
  await expect(progress(page)).toContainText(CUT);
  await expect(lines(page)).toContainText(["minimal-3.epub"]);
  const reserve = async () =>
    await author.convex.action(api.imports.requestUpload, {
      byteSize: 1,
      requestKey: crypto.randomUUID(),
    });
  await reserve();
  await reserve();
  await expect(reserve()).rejects.toMatchObject({ data: { code: "import-limit-reached" } });
  await lines(page)
    .filter({ hasText: "minimal-3.epub" })
    .getByRole("button", { name: "올리기 그만두기" })
    .press("Enter");
  await expect(lines(page).filter({ hasText: "minimal-3.epub" })).toHaveCount(0);
  await expect
    .poll(
      async () =>
        await reserve().then(
          () => "됨",
          () => "막힘",
        ),
    )
    .toBe("됨");
});

test("올리는 중에 그만두면 줄이 없어지고 자리가 돌아온다", async ({ page, context, author }) => {
  await onUpload(context, () => undefined);
  await page.goto("/");
  await pick(page, author, MINIMAL);
  await progress(page).getByRole("button", { name: "그만두기" }).press("Enter");
  await expect(progress(page)).toBeHidden();
  await expect
    .poll(async () => (await author.convex.query(api.imports.list, {})).map((row) => row.status))
    .toEqual(["failed", "failed"]);
});

test("올리기의 답만 잃으면 다시 올리지 않고 끝까지 간다", async ({ page, context, author }) => {
  const count = await onUpload(context, async (route) => {
    await store(route);
    await route.abort("connectionreset");
  });
  await page.goto("/");
  await pick(page, author, MINIMAL);
  await expect(progress(page)).toContainText("가져왔습니다.", { timeout: 30_000 });
  expect(count()).toBe(1);
});

test("다 올린 뒤 시작하기 전에 탭을 닫았다 열면 이어서 시작한다", async ({
  page,
  context,
  author,
}) => {
  const uploaded = Promise.withResolvers<void>();
  const count = await onUpload(context, async (route) => {
    // 답은 주지 않는다.
    await store(route);
    uploaded.resolve();
  });
  await page.goto("/");
  await pick(page, author, MINIMAL);
  await uploaded.promise;
  await page.close();

  const again = await context.newPage();
  await again.goto("/");
  await expect(progress(again)).toContainText("가져왔습니다.", { timeout: 30_000 });
  await expect(progress(again)).toContainText("minimal-3.epub");
  expect(count()).toBe(1);
});

test("가져올 수 없는 책은 까닭을 남기고, 닫으면 새로고침해도 나오지 않는다", async ({
  page,
  context,
  author,
}, testInfo) => {
  const count = await onUpload(context, async (route) => await route.continue());
  await page.goto("/");
  for (const [name, message] of [
    ["edge/drm.epub", "복사 방지(DRM)가 걸린 책이라 가져올 수 없습니다."],
    ["vertical-writing.epub", "세로쓰기 책은 가져올 수 없습니다."],
  ] as const) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 창에서 차례로 고른다
    await pick(page, author, join(SYNTHETIC, name));
    await expect(progress(page)).toContainText(message, { timeout: 30_000 });
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }

  const huge = testInfo.outputPath("큰 책.epub");
  const file = await open(huge, "w");
  await file.truncate(81_000_000);
  await file.close();
  await pick(page, author, huge);
  await expect(lines(page).filter({ hasText: "큰 책.epub" })).toContainText(
    "책이 너무 큽니다. 80 MB, 풀었을 때 200 MB까지 가져올 수 있습니다.",
  );
  expect(count()).toBe(2);

  const drm = lines(page).filter({ hasText: "drm.epub" });
  await drm.getByRole("button", { name: "닫기" }).press("Enter");
  await expect(drm).toHaveCount(0);
  await page.reload();
  await expect(progress(page)).toContainText("세로쓰기 책은 가져올 수 없습니다.");
  await expect(drm).toHaveCount(0);
});

test("경고의 링크는 원고의 그 자리로 간다", async ({ page, author }) => {
  const { importId, projectId } = await importBook(
    author,
    await withMarkup("minimal-3.epub", LOSSY),
  );
  const { warnings } = await author.convex.query(api.imports.get, { importId });
  const table = warnings.find(({ code }) => code === "table-lowered");
  await page.goto(`/imports/${importId}`);
  await page.getByRole("button", { name: "문단으로 푼 표" }).press("Enter");
  await page.getByRole("main").getByRole("listitem").getByRole("link").press("Enter");
  await expect(page).toHaveURL(
    `/books/${projectId}/chapters/${table?.chapterId}?at=${table?.location}`,
  );
  await expect
    .poll(async () => await page.evaluate(() => getSelection()?.anchorNode?.textContent))
    .toBe("표");
});

test("휴지통에 있는 책과 없는 보고서를 알린다", async ({ page, author, stranger, openAs }) => {
  const { importId, projectId } = await importBook(author, await withMarkup("minimal-3.epub", ""));
  await author.convex.mutation(api.trash.move, { projectId });
  await page.goto(`/imports/${importId}`);
  await expect(page.getByText("휴지통에 있는 책입니다.")).toBeVisible();
  await expect(progress(page)).toBeHidden();
  const other = await openAs(stranger);
  await other.goto(`/imports/${importId}`);
  await expect(other.getByRole("heading", { name: "찾을 수 없습니다." })).toBeVisible();
});

test("집필 화면에서 미리보기를 켜면 접힌 채로 있다", async ({ page, author }) => {
  const { projectId } = await importBook(author, await withMarkup("minimal-3.epub", ""));
  await page.goto(`/books/${projectId}`);
  await expect(progress(page).getByRole("button", { name: "가져오기 접기" })).toBeVisible();
  await page.getByRole("button", { name: "미리보기", exact: true }).press("Enter");
  await expect(progress(page).getByRole("button", { name: "가져오기 펼치기" })).toBeVisible();
  await expect(lines(page)).toHaveCount(0);
});

test("두 화면색과 폭 세 가지에서 접근성 위반이 없고 옆으로 밀리지 않는다", async ({
  page,
  context,
  author,
}) => {
  test.setTimeout(90_000);
  const { importId } = await importBook(author, await withMarkup("minimal-3.epub", LOSSY));
  await author.convex.action(api.imports.requestUpload, { byteSize: 1, requestKey: "cut" });
  await seedFailure(author);
  await onUpload(context, () => undefined);
  await page.goto("/");
  await pick(page, author, MINIMAL);
  await expect(progress(page)).toContainText(CUT);
  await expect(lines(page)).toHaveCount(4);
  const look = async () => {
    // 말풍선이 나타나는 도중에는 대비가 낮다.
    await page.evaluate(async () => {
      await Promise.all(document.getAnimations().map(({ finished }) => finished));
    });
    await expectAccessible(page);
    await noSidewaysScroll(page);
  };
  await atEachWidth(page, look);

  page.on("dialog", async (dialog) => await dialog.accept());
  await page.goto(`/imports/${importId}`);
  for (const group of await page.getByRole("main").getByRole("button").all()) {
    // biome-ignore lint/performance/noAwaitInLoops: 묶음을 차례로 펼친다
    await group.press("Enter");
  }
  await atEachWidth(page, look);
});
