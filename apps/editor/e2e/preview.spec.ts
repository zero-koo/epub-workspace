import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Block, ChapterDoc } from "@epub/chapter";
import { expect, type Page, test } from "@playwright/test";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build, type PreviewServer, preview } from "vite";
import { cspDirectives, PREVIEW_ORIGINS } from "../csp.js";

const PREVIEW_APP = resolve(import.meta.dirname, "../../preview");
const PREVIEW = PREVIEW_ORIGINS.development;
const FAILED = "미리보기를 열지 못했습니다. 글은 그대로입니다.";

/** 편집기가 셸에 적는 것과 같은 `frame-src`. */
const FRAME_SRC = cspDirectives({
  convexUrl: "https://convex.example",
  blobOrigin: "https://files.example",
  previewOrigin: PREVIEW,
  scriptHashes: [],
})["frame-src"].join(" ");

let work: string;
let site: PreviewServer;
let editor: PreviewServer;

const originOf = (server: { address: () => AddressInfo | string | null }) =>
  `http://localhost:${(server.address() as AddressInfo).port}`;

test.beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), "preview-"));
  const siteDir = join(work, "site");
  const editorDir = join(work, "editor");
  await Promise.all([
    build({ root: PREVIEW_APP, logLevel: "warn", build: { outDir: siteDir } }),
    build({
      // Tailwind 가 여기 아래의 파일에서 클래스를 찾는다.
      root: resolve(import.meta.dirname, ".."),
      configFile: false,
      logLevel: "warn",
      plugins: [
        tailwindcss(),
        react(),
        {
          name: "frame-src",
          transformIndexHtml: () => [
            {
              tag: "meta",
              attrs: { "http-equiv": "Content-Security-Policy", content: `frame-src ${FRAME_SRC}` },
              injectTo: "head-prepend",
            },
          ],
        },
      ],
      build: {
        outDir: editorDir,
        assetsInlineLimit: 0,
        rolldownOptions: { input: resolve(import.meta.dirname, "preview/index.html") },
      },
    }),
  ]);
  const port = { port: 0, strictPort: false };
  site = await preview({ root: PREVIEW_APP, build: { outDir: siteDir }, preview: port });
  editor = await preview({ configFile: false, build: { outDir: editorDir }, preview: port });
});

test.afterAll(async () => {
  await Promise.all([site.close(), editor.close()]);
  await rm(work, { recursive: true });
});

const paragraph = (text: string): Block => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});
const doc = (...content: [Block, ...Block[]]): ChapterDoc => ({ type: "doc", content });

/** 여러 워커가 함께 돌아 5174 를 열 수 없으므로, 그 주소의 요청을 저마다의 서버로 넘긴다. */
async function connectSite(page: Page): Promise<void> {
  const origin = originOf(site.httpServer as Server);
  await page.route(`${PREVIEW}/**`, async (route) => {
    const response = await route.fetch({ url: route.request().url().replace(PREVIEW, origin) });
    await route.fulfill({ response });
  });
}

const openEditor = async (page: Page) =>
  await page.goto(`${originOf(editor.httpServer as Server)}/e2e/preview/index.html`, {
    waitUntil: "commit",
  });

const show = async (page: Page, chapter: ChapterDoc, imageUrls: Record<string, string> = {}) => {
  await page.waitForFunction(() => "harness" in globalThis);
  await page.evaluate(([next, urls]) => globalThis.harness.show(next, urls), [
    chapter,
    imageUrls,
  ] as const);
};

const inFrame = (page: Page) => page.frameLocator("iframe");

test("원고를 틀 안에 그리고, 고치면 자리를 지키며 다시 그린다", async ({ page }) => {
  await connectSite(page);
  await openEditor(page);
  await expect(page.getByText("아직 쓴 글이 없습니다.")).toBeVisible();
  const lines = Array.from({ length: 200 }, (_, at) => paragraph(`${at}번째 문단`));
  await show(page, doc(paragraph("첫 글"), ...lines));

  await expect(inFrame(page).getByText("첫 글")).toBeVisible();
  await expect(page.getByText("글꼴과 글자 크기는 읽는 앱에 따라 달라집니다")).toBeVisible();
  await expect(inFrame(page).getByText("비밀 제목")).toHaveCount(0);
  const html = inFrame(page).locator("html");
  await html.evaluate(() => scrollTo(0, 2000));
  await show(page, doc(paragraph("고친 글"), ...lines));
  await expect(inFrame(page).getByText("고친 글")).toHaveCount(1);
  expect(await html.evaluate(() => scrollY)).toBe(2000);
});

test("정렬과 첨자를 내보낸 책의 모습으로 그린다", async ({ page }) => {
  await connectSite(page);
  await openEditor(page);
  const aligns = ["left", "center", "right", "justify"] as const;
  await show(
    page,
    doc(...(aligns.map((align) => ({ ...paragraph(align), attrs: { align } })) as [Block]), {
      type: "paragraph",
      content: [
        { type: "text", text: "x" },
        { type: "text", marks: [{ type: "superscript" }], text: "2" },
        { type: "text", marks: [{ type: "subscript" }], text: "3" },
      ],
    }),
  );
  for (const align of aligns) {
    // biome-ignore lint/performance/noAwaitInLoops: 한 화면을 차례로 본다
    await expect(inFrame(page).getByText(align)).toHaveCSS("text-align", align);
  }
  await expect(inFrame(page).locator("sup")).toHaveCSS("vertical-align", "super");
  await expect(inFrame(page).locator("sub")).toHaveCSS("vertical-align", "sub");
});

test("붙여넣은 글의 제어 문자가 미리보기를 막지 않는다", async ({ page }) => {
  await connectSite(page);
  await openEditor(page);
  await show(page, doc(paragraph("붙여\u0002넣은 글")));
  await expect(inFrame(page).getByText("붙여넣은 글")).toBeVisible();
});

test("틀은 290×590 이고 창이 낮으면 높이만 줄어든다", async ({ page }) => {
  await connectSite(page);
  await openEditor(page);
  await show(page, doc(paragraph("글")));
  const phone = page.locator("[aria-busy]");
  await expect(phone).toHaveAttribute("aria-busy", "false");
  expect(await phone.boundingBox()).toMatchObject({ width: 290, height: 590 });

  await page.setViewportSize({ width: 320, height: 400 });
  const { width, height } = (await phone.boundingBox())!;
  expect(width).toBeLessThanOrEqual(290);
  expect(height).toBeLessThan(400);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expect(page.getByText("글꼴과 글자 크기는 읽는 앱에 따라 달라집니다")).toBeInViewport();
});

test("기기와 고른 화면색을 따라 종이가 바뀐다", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await connectSite(page);
  await openEditor(page);
  await show(page, doc(paragraph("글")));
  const html = inFrame(page).locator("html");
  await expect(html).toHaveCSS("background-color", "rgb(30, 31, 34)");
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await expect(html).toHaveCSS("background-color", "rgb(255, 255, 255)");
});

test("열리지 않는 이미지는 한 번만 알리고, 나중에 또 죽으면 다시 알린다", async ({ page }) => {
  await page.clock.install();
  await connectSite(page);
  await openEditor(page);
  const image: Block = { type: "image", attrs: { src: "asset-1", alt: "바다" } };
  const broken = async () => await page.evaluate(() => globalThis.harness.brokenImages);
  await show(page, doc(image), { "asset-1": "https://files.example/1?old" });
  await expect.poll(broken).toEqual(["asset-1"]);
  await expect(inFrame(page).getByAltText("바다")).toHaveAttribute("src", /old/u);

  await show(page, doc(image), { "asset-1": "https://files.example/1?new" });
  await expect(inFrame(page).getByAltText("바다")).toHaveAttribute("src", /new/u);
  await show(page, doc(image, paragraph("더 쓴 글")), { "asset-1": "https://files.example/1?new" });
  await expect(inFrame(page).getByText("더 쓴 글")).toBeVisible();
  expect(await broken()).toEqual(["asset-1"]);

  await page.clock.fastForward("15:00");
  await show(page, doc(image), { "asset-1": "https://files.example/1?later" });
  await expect.poll(broken).toEqual(["asset-1", "asset-1"]);
});

test("5초 안에 준비되지 않으면 알리고, 다시 시도하면 그린다", async ({ page }) => {
  // 여는 데 걸린 시간이 5초에 섞이지 않게 시계를 멈추고 연다.
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await page.route(`${PREVIEW}/**`, async (route) => await route.abort());
  await openEditor(page);
  await show(page, doc(paragraph("쓰던 글")));
  await expect(page.locator("[aria-busy=true]")).toBeVisible();
  await page.clock.runFor(4900);
  await expect(page.getByText(FAILED)).toBeHidden();
  await page.clock.runFor(200);
  await expect(page.getByRole("alert")).toHaveText(FAILED);

  await page.unroute(`${PREVIEW}/**`);
  await connectSite(page);
  await page.clock.resume();
  await page.getByRole("button", { name: "다시 시도" }).click();
  await expect(inFrame(page).getByText("쓰던 글")).toBeVisible();
});

const AWAY = "https://evil.example/away";

/** 프레임이 남의 사이트로 옮겨 가려고 한 뒤 원고를 고친다. 남의 사이트가 받은 요청을 돌려준다. */
async function leave(page: Page): Promise<string[]> {
  const received: string[] = [];
  await page.route("https://evil.example/**", async (route) => {
    received.push(route.request().url());
    await route.fulfill({ contentType: "text/html", body: "<p>남의 사이트</p>" });
  });
  await connectSite(page);
  await openEditor(page);
  await show(page, doc(paragraph("글")));
  const body = inFrame(page).locator("body");
  await expect(body).toHaveText("글");
  await body.evaluate((_, address) => {
    location.href = address;
  }, AWAY);
  // 막지 않으면 요청이 나갈 만큼 같은 브라우저의 요청을 오가게 한다.
  for (let times = 0; times < 100; times++) {
    // biome-ignore lint/performance/noAwaitInLoops: 차례로 오가는 시간이 필요하다
    await page.evaluate(async () => await (await fetch("/")).text());
  }
  return received;
}

test("편집기의 frame-src 가 프레임을 미리보기 사이트에 묶어 둔다", async ({ page }) => {
  expect(await leave(page)).toEqual([]);
});

test("frame-src 가 없으면 프레임이 남의 사이트로 옮겨 간다", async ({ page }) => {
  await page.route("**/e2e/preview/index.html", async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/<meta http-equiv[^>]*>/u, "");
    await route.fulfill({ response, body });
  });
  expect(await leave(page)).toEqual([AWAY]);
});

test("프레임의 출처는 null 이라 편집기의 세션을 읽지 못한다", async ({ page }) => {
  await connectSite(page);
  await openEditor(page);
  await expect(page.getByTitle("미리보기")).toHaveAttribute("sandbox", "allow-scripts");
  expect(
    await inFrame(page)
      .locator("html")
      .evaluate(() => origin),
  ).toBe("null");
});

test("고친 뒤 150ms 를 기다려 다시 그린다", async ({ page }) => {
  await page.clock.install();
  await connectSite(page);
  await openEditor(page);
  await show(page, doc(paragraph("처음 글")));
  await expect(page.locator("[aria-busy=false]")).toBeVisible();
  await page.clock.runFor(1000);
  await expect(inFrame(page).getByText("처음 글")).toBeVisible();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));

  await show(page, doc(paragraph("고친 글")));
  await expect(page.getByText("글꼴과 글자 크기는")).toBeVisible();
  await page.clock.runFor(140);
  await expect(inFrame(page).getByText("처음 글")).toBeVisible();
  await page.clock.runFor(20);
  await expect(inFrame(page).getByText("고친 글")).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`미리보기 칸에 WCAG 2.1 AA 위반이 없다 (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await connectSite(page);
    await openEditor(page);
    await show(page, doc(paragraph("글")));
    await expect(inFrame(page).getByText("글")).toBeVisible();
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(violations).toEqual([]);
  });
}
