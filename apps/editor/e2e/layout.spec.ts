/** 집필 화면의 틀이 폭마다 docs/SCREENS.md §3.6 의 표와 같은지 본다. */

import { expect, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import { type Fixtures, test } from "./support/partsPage.js";

const HEIGHT = 800;

async function open(
  page: Page,
  openParts: Fixtures["openParts"],
  width: number,
  height = HEIGHT,
): Promise<void> {
  await page.setViewportSize({ width, height });
  await openParts("/dev/parts?view=writing");
  await expect(page.getByText("원고가 오는 자리")).toBeVisible();
}

const rail = (page: Page) => page.getByRole("navigation", { name: "도구" });
const chapters = (page: Page) => page.getByRole("navigation", { name: "챕터" });
const preview = (page: Page) => page.getByRole("complementary", { name: "미리보기" });
const previewButton = (page: Page) => page.getByRole("button", { name: "미리보기", exact: true });

async function box(target: ReturnType<typeof rail>) {
  const found = await target.boundingBox();
  if (found === null) {
    throw new Error("보이지 않는다");
  }
  return found;
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** 왼쪽 가장자리의 책등. 나머지는 그만큼 밀리고, 줄어드는 것은 원고뿐이다. */
const SPINE = 10;
const NARROW_SPINE = 4;

const COLUMNS = [
  { width: 1280, preview: { x: 860, width: 420 }, main: { off: 994, on: 574 } },
  { width: 1024, preview: { x: 604, width: 420 }, main: { off: 738, on: 738 } },
  { width: 768, preview: { x: 348, width: 420 }, main: { off: 482, on: 482 } },
];

for (const expected of COLUMNS) {
  test(`${expected.width}px: 레일, 챕터 목록, 원고가 나란히 있다`, async ({ page, openParts }) => {
    await open(page, openParts, expected.width);
    expect(await box(rail(page))).toMatchObject({ x: SPINE, width: 56 });
    expect(await box(chapters(page))).toMatchObject({ x: SPINE + 56, width: 220 });
    expect(await box(page.getByRole("main"))).toMatchObject({
      x: SPINE + 276,
      width: expected.main.off,
    });
    expect(await box(page.getByRole("banner"))).toMatchObject({ y: 0, height: 52 });
    expect(await box(page.getByRole("contentinfo"))).toMatchObject({ height: 32 });
    expect(await overflow(page)).toBe(0);

    await previewButton(page).click();
    expect(await box(preview(page))).toMatchObject(expected.preview);
    expect(await box(page.getByRole("main"))).toMatchObject({ width: expected.main.on });
    await expect(chapters(page).getByText("1화")).toBeVisible();
    expect(await overflow(page)).toBe(0);
  });
}

test("1024px: 원고를 덮은 미리보기는 Esc 로 닫히고 초점이 버튼으로 간다", async ({
  page,
  openParts,
}) => {
  await open(page, openParts, 1024);
  await previewButton(page).click();
  await page.getByRole("button", { name: "미리보기가 오는 자리" }).focus();
  await page.keyboard.press("Escape");
  await expect(preview(page)).toHaveCount(0);
  await expect(previewButton(page)).toBeFocused();
});

test("메뉴와 창이 떠 있으면 Esc 는 그것만 닫는다", async ({ page, openParts }) => {
  await open(page, openParts, 1024);
  await previewButton(page).click();
  await page.getByRole("button", { name: /^저장됨/u }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(preview(page)).toBeVisible();

  await page.getByRole("button", { name: "단축키" }).click();
  await expect(page.getByRole("dialog", { name: "단축키" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(preview(page)).toBeVisible();
});

test("1280px: 나란히 있는 미리보기는 Esc 로 닫히지 않는다", async ({ page, openParts }) => {
  await open(page, openParts, 1280);
  await previewButton(page).click();
  await page.keyboard.press("Escape");
  await expect(preview(page)).toBeVisible();
});

test("미리보기를 켠 것이 새로고침 뒤에도 남는다", async ({ page, browserName, openParts }) => {
  await open(page, openParts, 1280);
  // 흉내 내는 기기가 chromium 은 Windows, webkit 은 Mac 이다.
  await page.keyboard.press(browserName === "webkit" ? "Meta+Backslash" : "Control+Backslash");
  await expect(preview(page)).toBeVisible();
  await page.reload();
  await expect(preview(page)).toBeVisible();
  await expect(previewButton(page)).toHaveAttribute("aria-pressed", "true");
});

test("검색은 챕터 목록을 가리지 않는다", async ({ page, openParts }) => {
  await open(page, openParts, 768);
  await rail(page).getByRole("button", { name: "검색" }).click();
  await expect(page.getByLabel("찾는 말")).toBeVisible();
  expect(await box(chapters(page))).toMatchObject({ x: SPINE + 376, width: 220 });
  expect(await overflow(page)).toBe(0);
});

test("768px: 미리보기와 검색을 함께 켜도 챕터 목록이 가려지지 않는다", async ({
  page,
  openParts,
}) => {
  await open(page, openParts, 768);
  await previewButton(page).click();
  await rail(page).getByRole("button", { name: "검색" }).click();
  // 덮은 것이 있으면 `trial` 이 실패한다.
  await page.getByRole("button", { name: "2화" }).click({ trial: true });
  await page.getByLabel("찾는 말").click({ trial: true });
  await expect(preview(page)).toHaveCount(0);

  await previewButton(page).click();
  await expect(preview(page)).toBeVisible();
  await expect(page.getByLabel("찾는 말")).toHaveCount(0);
  await page.getByRole("button", { name: "2화" }).click({ trial: true });
});

test("위에 배너가 떠도 상태 줄이 화면 안에 있다", async ({ page, openParts }) => {
  await open(page, openParts, 1280);
  // 「로그인이 풀렸습니다」 배너는 틀의 앞에 놓인다(src/auth/signedInOnly.tsx).
  await page.evaluate(() => {
    const banner = document.createElement("div");
    banner.style.height = "60px";
    document.querySelector("header")?.parentElement?.before(banner);
  });
  await expect(page.getByRole("button", { name: "단축키" })).toBeInViewport({ ratio: 1 });
  expect(await box(page.getByRole("banner"))).toMatchObject({ y: 60 });
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
  ).toBe(0);
});

test.describe("320px", () => {
  test("미리보기가 덮고 있어도 단축키로 찾기가 열린다", async ({
    page,
    browserName,
    openParts,
  }) => {
    const modifier = browserName === "webkit" ? "Meta" : "Control";
    await open(page, openParts, 320);
    await page.getByRole("main").focus();
    await page.keyboard.press(`${modifier}+Backslash`);
    await expect(preview(page)).toBeVisible();
    await expect(previewButton(page)).toBeFocused();

    await page.keyboard.press(`${modifier}+f`);
    await page.getByLabel("찾는 말").fill("봄밤");
    await expect(preview(page)).toHaveCount(0);
  });

  test("한 줄로 접고, 레일과 챕터 목록은 서랍에 있다", async ({ page, openParts }) => {
    await open(page, openParts, 320);
    await expect(rail(page)).toHaveCount(0);
    await expect(chapters(page)).toHaveCount(0);
    expect(await box(page.getByRole("main"))).toMatchObject({
      x: NARROW_SPINE,
      width: 320 - NARROW_SPINE,
    });
    expect(await overflow(page)).toBe(0);

    await page.getByRole("button", { name: "챕터", exact: true }).click();
    const drawer = page.getByRole("dialog", { name: "챕터" });
    await expect(drawer.getByText("1화")).toBeVisible();
    await expect(drawer.getByRole("link", { name: "서재" })).toBeVisible();
    expect(await box(drawer)).toMatchObject({ x: 0, y: 0, height: HEIGHT });
    expect(await overflow(page)).toBe(0);

    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "챕터", exact: true })).toBeFocused();
  });

  test("서랍에서 다른 창을 열면 그 창이 초점을 갖는다", async ({ page, openParts }) => {
    await open(page, openParts, 320);
    await page.getByRole("button", { name: "챕터", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "이미지" }).click();
    const images = page.getByRole("dialog", { name: "이미지" });
    await expect(page.getByRole("dialog", { name: "챕터" })).toHaveCount(0);
    await expect(images.locator(":focus")).toHaveCount(1);
  });

  test("미리보기가 화면을 채우고 뒤의 원고는 쓸 수 없다", async ({ page, openParts }) => {
    await open(page, openParts, 320);
    await previewButton(page).click();
    expect(await box(preview(page))).toMatchObject({
      x: NARROW_SPINE,
      y: 52,
      width: 320 - NARROW_SPINE,
      height: 748,
    });
    await page.getByRole("main").focus();
    await expect(page.getByRole("main")).not.toBeFocused();
    expect(await overflow(page)).toBe(0);
    await page.keyboard.press("Escape");
    await page.getByRole("main").focus();
    await expect(page.getByRole("main")).toBeFocused();
  });

  test("책 정보, 책 스타일, 내보내기는 더 보기 메뉴에 있다", async ({ page, openParts }) => {
    await open(page, openParts, 320);
    await expect(page.getByRole("button", { name: "내보내기" })).toHaveCount(0);
    await page.getByRole("button", { name: "더 보기" }).click();
    await expect(page.getByRole("menuitem", { name: "책 정보" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "책 스타일" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "내보내기" })).toBeVisible();
  });

  // 1280×1024 창을 400% 로 키운 크기(WCAG 2.1 의 1.4.10).
  test("높이가 256px 이어도 원고가 보인다", async ({ page, openParts }) => {
    await open(page, openParts, 320, 256);
    expect((await box(page.getByRole("main"))).height).toBeGreaterThan(100);
    expect(await overflow(page)).toBe(0);
  });
});

test("다른 화면의 첫 Tab 은 본문으로 건너뛰는 링크다", async ({ page, browserName, openParts }) => {
  await openParts("/login");
  await expect(page.getByRole("main")).toBeVisible();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(page.getByRole("link", { name: "본문으로 건너뛰기" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
});

test("첫 Tab 은 원고와 챕터 목록으로 건너뛰는 링크다", async ({ page, browserName, openParts }) => {
  // Safari 는 Option 을 함께 눌러야 링크로 간다.
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await open(page, openParts, 1280);
  await page.keyboard.press(tab);
  await expect(page.getByRole("link", { name: "원고로 건너뛰기" })).toBeFocused();
  await page.keyboard.press(tab);
  await expect(page.getByRole("link", { name: "챕터 목록으로 건너뛰기" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(chapters(page)).toBeFocused();
});

for (const width of [1280, 768, 320]) {
  test(`${width}px: 접근성 검사에 걸리는 것이 없다`, async ({ page, openParts }) => {
    await open(page, openParts, width);
    await expectAccessible(page);
  });
}
