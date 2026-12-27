import { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { api } from "@epub/backend/convex/_generated/api.js";
import { expect } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import { paragraphs, seedBook } from "./support/books.js";
import { browserConvex } from "./support/browserConvex.js";
import { PNG, seedImage } from "./support/images.js";
import { controlNetwork } from "./support/network.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

const MINIMAL = join(import.meta.dirname, "../../../fixtures/synthetic/minimal-3.epub");
/** ZIP 의 첫 항목은 압축하지 않은 `mimetype` 이다. */
const EPUB_HEAD = "mimetypeapplication/epub+zip";
const HEAD_OFFSET = 30;

test("로그인한 작가는 서재에 머물고, 남의 책을 물으면 not-found 다", async ({
  page,
  author,
  stranger,
  openAs,
  stack,
}) => {
  const { projectId } = await seedBook(author, {
    chapters: [{ title: "1화", doc: paragraphs("첫 문단") }],
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "서재" })).toBeVisible();
  const own = await browserConvex(page, stack.convexUrl);
  expect(await own.query(api.users.me, {})).toMatchObject({ _id: author.userId });
  expect(await own.query(api.projects.get, { projectId })).toMatchObject({ _id: projectId });
  await expect(page).toHaveURL("/");

  const strangerPage = await openAs(stranger);
  await strangerPage.goto("/");
  const other = await browserConvex(strangerPage, stack.convexUrl);
  expect(await other.query(api.users.me, {})).toMatchObject({ _id: stranger.userId });
  await expect(other.query(api.projects.get, { projectId })).rejects.toMatchObject({
    data: { code: "not-found" },
  });
});

test("이미지 한 장을 올리고 등록하고 읽는다", async ({ page, author, stack }) => {
  const { projectId } = await seedBook(author);
  await page.goto("/");
  const convex = await browserConvex(page, stack.convexUrl);
  const [reserved] = await convex.action(api.assets.requestUploads, {
    projectId,
    uploads: [{ kind: "image", contentType: "image/png", byteSize: PNG.length }],
  });
  if (reserved === undefined) {
    throw new Error("올리기 주소가 없다");
  }
  expect(await convex.upload(reserved.uploadUrl, PNG)).toBe(200);
  const [registered] = await convex.action(api.assets.register, {
    projectId,
    fileIds: [reserved.fileId],
  });
  if (registered === undefined || "error" in registered) {
    throw new Error("등록하지 못했다");
  }
  const [url = ""] = await convex.action(api.assets.getUrls, { assetIds: [registered.assetId] });
  expect(await convex.download(url)).toEqual({ status: 200, bytes: Uint8Array.from(PNG) });

  // `<img>` 로도 열린다.
  const size = await page.evaluate(async (source) => {
    const image = new Image();
    image.src = source;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  }, url);
  expect(size).toEqual([7, 3]);
});

test("EPUB 을 가져오고 다시 내보내 파일을 받는다", async ({ page, stack }) => {
  // 작업 둘을 차례로 기다린다.
  test.setTimeout(60_000);
  await page.goto("/");
  const convex = await browserConvex(page, stack.convexUrl);
  const source = await readFile(MINIMAL);
  const { importId, uploadUrl } = await convex.action(api.imports.requestUpload, {
    byteSize: source.length,
    requestKey: "signed-in",
  });
  expect(await convex.upload(uploadUrl ?? "", source)).toBe(200);
  await convex.action(api.imports.begin, { importId });
  const importStatus = async () => (await convex.query(api.imports.get, { importId })).progress;
  await expect.poll(importStatus, { timeout: 20_000 }).toMatchObject({ status: "done" });
  const imported = await importStatus();
  if (imported.status !== "done") {
    throw new Error("가져오기가 끝나지 않았다");
  }

  const { projectId } = imported;
  const exportId = await convex.mutation(api.exports.begin, {
    projectId,
    options: { includeDrafts: false, validate: true },
  });
  // epubcheck 를 돌리는 Sandbox 가 없어 「검사하지 못함」으로 끝난다.
  await expect
    .poll(async () => (await convex.query(api.exports.get, { exportId })).progress, {
      timeout: 20_000,
    })
    .toMatchObject({ status: "done", validation: { status: "failed-to-run" } });
  const { status, bytes } = await convex.download(
    await convex.action(api.exports.getDownloadUrl, { exportId }),
  );
  expect(status).toBe(200);
  expect(Buffer.from(bytes.subarray(HEAD_OFFSET, HEAD_OFFSET + EPUB_HEAD.length)).toString()).toBe(
    EPUB_HEAD,
  );
});

test("심은 이미지를 본문에 넣은 책을 만든다", async ({ author }) => {
  const { projectId, chapterIds } = await seedBook(author, {
    title: "그림책",
    chapters: [{ title: "1화" }, { title: "2화", doc: paragraphs("하나", "둘") }],
  });
  const [chapterId] = chapterIds;
  if (chapterId === undefined) {
    throw new Error("챕터가 없다");
  }
  const assetId = await seedImage(author, projectId);
  const doc = JSON.stringify({
    type: "doc",
    content: [{ type: "image", attrs: { src: assetId, alt: "그림" } }],
  });
  await author.convex.mutation(api.chapters.save, { chapterId, doc, baseVersion: 1 });
  expect(await author.convex.query(api.chapters.getBody, { chapterId })).toMatchObject({
    version: 2,
  });
});

test("네트워크를 끊으면 구독도 끊기고, 돌리면 다시 이어진다", async ({ context, page, stack }) => {
  const network = await controlNetwork(context);
  await page.goto("/");
  const convex = await browserConvex(page, stack.convexUrl);
  await convex.query(api.users.me, {});
  expect(await convex.isConnected()).toBe(true);
  await network.cut();
  await expect.poll(convex.isConnected).toBe(false);
  await network.restore();
  await expect.poll(convex.isConnected).toBe(true);
});

test("두 화면색과 폭 세 가지에서 접근성 위반이 없다", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "서재" })).toBeVisible();
  await atEachWidth(page, async () => await expectAccessible(page));
});

test("접근성 검사는 빈 초점 지킴이만 뺀다", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "서재" })).toBeVisible();
  const add = async (html: string) =>
    await page.evaluate((added) => document.body.insertAdjacentHTML("beforeend", added), html);

  await add('<span data-base-ui-focus-guard role="button" tabindex="0"></span>');
  await expectAccessible(page);

  await add('<span id="nameless" role="button" tabindex="0"></span>');
  await expect(expectAccessible(page)).rejects.toThrow("aria-command-name");
  await page.locator("#nameless").evaluate((element) => element.remove());

  await page.locator("[data-base-ui-focus-guard]").evaluate((guard) => guard.append("글"));
  await expect(expectAccessible(page)).rejects.toThrow("비어 있어야 한다");
});
