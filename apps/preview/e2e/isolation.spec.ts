import { expect, type FrameLocator } from "@playwright/test";
import { chapter, type Sites, it as test } from "./sites.js";

/** 돌면 편집기에 `ran` 을 보낸다. */
const RUN = "parent.postMessage({ type: 'ran' }, '*')";

const attacks = ({ evil, assets }: Sites) => `
<script>${RUN}</script>
<script src="${evil.origin}/script.js"></script>
<img src="${assets.origin}/missing.png" alt="" onerror="${RUN}"/>
<svg xmlns="http://www.w3.org/2000/svg" onload="${RUN}"><script>${RUN}</script>
  <image href="${evil.origin}/svg.png" width="10" height="10"/>
  <use href="${evil.origin}/use.svg#a"/>
  <a href="javascript:${RUN}"><text id="svg-link" y="20">그림 링크</text></a></svg>
<p><a id="script-link" href="javascript:${RUN}">링크</a></p>
<form action="${evil.origin}/form" method="post"><button id="submit">보내기</button></form>
<iframe src="${evil.origin}/frame"></iframe>
<iframe srcdoc="&lt;script&gt;top.postMessage({ type: 'ran' }, '*')&lt;/script&gt;"></iframe>
<iframe srcdoc="&lt;link rel='preconnect' href='${evil.origin}'/&gt;"></iframe>
<object data="${evil.origin}/object"></object><embed src="${evil.origin}/embed"/>
<style>@import "${evil.origin}/import.css";
  @font-face { font-family: stolen; src: url(${evil.origin}/font.woff2) }
  p { font-family: stolen; background: url(${evil.origin}/background.png) }</style>
<link rel="stylesheet" href="${evil.origin}/link.css"/>
<link rel="preconnect" href="${evil.origin}"/>
<meta http-equiv="refresh" content="0;url=${evil.origin}/refresh"/>
<img src="${evil.origin}/pixel.png" srcset="${evil.origin}/pixel2.png 2x" alt=""/>
<video src="${evil.origin}/video.mp4" poster="${evil.origin}/poster.png" autoplay="autoplay"></video>
<img src="${assets.origin}/allowed.png" alt=""/>
<p id="end">끝</p>`;

const ran = async (sites: Sites) =>
  (await sites.messages()).filter(({ type }) => (type as string) === "ran").length;

/** 누른 것이 프레임에 닿았는지 센다. 닿지 않으면 막는 것을 보는 테스트가 헛되이 통과한다. */
async function countClicks(frame: FrameLocator): Promise<() => Promise<number>> {
  const html = frame.locator("html");
  await html.evaluate((root) => {
    const count = () => {
      root.dataset.clicks = String(Number(root.dataset.clicks ?? 0) + 1);
    };
    addEventListener("click", count, true);
    addEventListener("auxclick", count, true);
  });
  return async () => Number(await html.getAttribute("data-clicks"));
}

test("악성 문서를 넣어도 스크립트가 돌지 않고 허용한 이미지만 요청한다", async ({ sites }) => {
  const frame = await sites.open();
  await sites.render(attacks(sites));
  await expect(frame.locator("#end")).toBeVisible();
  const clicks = await countClicks(frame);
  await frame.locator("#script-link").click();
  await frame.locator("#svg-link").click();
  await frame.locator("#submit").click();
  expect(await clicks()).toBe(3);
  await sites.settle();

  expect(await ran(sites)).toBe(0);
  expect(sites.evil.requests).toEqual([]);
  expect(sites.evil.connections()).toBe(0);
  expect(new Set(sites.assets.requests)).toEqual(new Set(["GET /allowed.png", "GET /missing.png"]));
  await expect(frame.locator("#end")).toBeVisible();
});

for (const name of ["body", "documentElement", "createElement", "querySelector", "images"]) {
  test(`본문의 name="${name}" 이 다음 글을 막지 못한다`, async ({ sites }) => {
    const frame = await sites.open();
    await sites.render(`<form name="${name}"><p>앞의 글</p></form><img name="${name}" alt=""/>`);
    await expect(frame.getByText("앞의 글")).toBeVisible();
    await sites.render("<p>다음 글</p>");
    await expect(frame.locator("body")).toHaveText("다음 글");
  });
}

test("정책이 없으면 같은 문서의 스크립트와 요청이 잡힌다", async ({ sites }) => {
  const frame = await sites.open({ hasPolicy: false });
  await sites.render(attacks(sites));
  await expect(frame.locator("#end")).toBeVisible();
  await sites.settle();

  expect(await ran(sites)).toBeGreaterThan(0);
  expect(sites.evil.requests).toEqual(
    expect.arrayContaining(["GET /import.css", "GET /pixel.png"]),
  );
});

const LEAVE = (origin: string) => `<p><a id="leave" href="${origin}/away">다른 사이트로</a></p>`;
const SECRET = "<p id='secret'>비밀 원고</p>";

test("링크를 눌러도 프레임이 옮겨 가지 않는다", async ({ sites }) => {
  const frame = await sites.open({ isLocked: false });
  await sites.render(LEAVE(sites.evil.origin));
  const clicks = await countClicks(frame);
  await frame.locator("#leave").click();
  await frame.locator("#leave").click({ button: "middle" });
  await frame.locator("#leave").click({ modifiers: ["ControlOrMeta"] });
  await sites.settle();
  expect(await clicks()).toBe(3);
  await sites.render(SECRET);

  await expect(frame.locator("#secret")).toBeVisible();
  expect(sites.evil.requests).toEqual([]);
});

/** 스크립트의 차단을 끈 채로 링크를 누르고 원고를 보낸다. */
async function leaveWithoutScriptGuard(sites: Sites, isLocked: boolean): Promise<void> {
  const frame = await sites.open({ isLocked });
  await sites.render(LEAVE(sites.evil.origin));
  const link = frame.locator("#leave");
  await link.evaluate(() => {
    addEventListener("click", (event) => event.stopImmediatePropagation(), true);
  });
  await link.click();
}

test("스크립트의 차단을 꺼도 편집기의 frame-src 가 막아 남의 사이트가 원고를 받지 못한다", async ({
  sites,
}) => {
  await leaveWithoutScriptGuard(sites, true);
  await sites.settle();
  await sites.render(SECRET);
  await sites.settle();

  expect(sites.evil.requests).toEqual([]);
});

test("차단과 frame-src 가 모두 없으면 남의 사이트가 원고를 받는다", async ({ sites }) => {
  await leaveWithoutScriptGuard(sites, false);
  await expect.poll(() => sites.evil.requests).toContain("GET /away");
  await expect
    .poll(async () => {
      await sites.render(SECRET);
      return sites.evil.requests.join("\n");
    })
    .toContain("비밀 원고");
});

test("편집기가 아닌 창이 보낸 글은 무시한다", async ({ page, sites }) => {
  const frame = await sites.open({ isLocked: false });
  await sites.render("<p>작가의 글</p>");
  await page.evaluate("showEvilFrame()");
  await expect.poll(() => sites.evil.requests).toContain("GET /");
  await frame
    .locator("body")
    .evaluate(
      (_, xhtml) => postMessage({ type: "render", chapterId: "c1", xhtml, theme: "light" }, "*"),
      chapter("<p>자기에게 보낸 글</p>"),
    );
  await sites.settle();

  await expect(frame.locator("body")).toHaveText("작가의 글");
});

test("편집기가 아닌 사이트는 미리보기를 담지 못한다", async ({ page, sites }) => {
  await page.route(`${sites.evil.origin}/`, async (route) => {
    const body = `<iframe sandbox="allow-scripts" src="${sites.preview.origin}/"></iframe>`;
    await route.fulfill({ contentType: "text/html", body });
  });
  await page.goto(`${sites.evil.origin}/`);
  await sites.settle();

  expect(sites.preview.requests).not.toContain("GET /preview.js");
});
