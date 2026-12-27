import { expect, type Page, test } from "@playwright/test";

const LIGHT = "rgb(255, 255, 255)";
const DARK = "rgb(23, 24, 26)";

const background = async (page: Page) =>
  await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

/** 앱의 스크립트를 막고 셸만 연다. 첫 그림이 이것이다. */
async function openShell(page: Page) {
  await page.route("**/assets/*.js", async (route) => await route.abort());
  await page.goto("/login");
}

for (const [colorScheme, expected] of [
  ["light", LIGHT],
  ["dark", DARK],
] as const) {
  test(`기기 설정이 ${colorScheme} 이면 첫 그림부터 그 색이다`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await openShell(page);

    expect(await background(page)).toBe(expected);
  });
}

for (const [chosen, colorScheme, expected] of [
  ["dark", "light", DARK],
  ["light", "dark", LIGHT],
] as const) {
  test(`${chosen} 를 고르면 기기 설정이 ${colorScheme} 여도 새로고침 뒤 첫 그림부터 그 색이다`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await openShell(page);
    await page.evaluate((theme) => localStorage.setItem("theme", theme), chosen);
    await page.reload();

    expect(await background(page)).toBe(expected);
  });
}
