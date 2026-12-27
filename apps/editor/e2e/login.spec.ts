import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/** docs/SCREENS.md §1 의 주소 가운데 로그인해야 열리는 것. */
const GUARDED = [
  "/",
  "/trash",
  "/imports/i1",
  "/books/b1",
  "/books/b1/chapters/c1",
  "/books/b1/chapters/c1?at=3.10",
];
const GOOGLE = /^https:\/\/accounts\.google\.com\//u;
const SIGN_IN = "Google로 계속하기";

/** 페이지가 남긴 오류와 CSP 위반. 테스트가 끝날 때 비어 있어야 한다. */
const problems = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }) => {
  const found: string[] = [];
  problems.set(page, found);
  page.on("pageerror", (error) => found.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") {
      found.push(message.text());
    }
  });
  await page.exposeFunction("reportViolation", (violation: string) => found.push(violation));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", ({ violatedDirective, blockedURI }) => {
      // @ts-expect-error 바로 위에서 넣은 함수다
      globalThis.reportViolation(`${violatedDirective} ${blockedURI}`);
    });
  });
});

test.afterEach(({ page }) => {
  expect(problems.get(page)).toEqual([]);
});

/** Google 이 `error` 로 답한 것을 흉내 낸다. 그 뒤는 진짜 콜백이 처리한다. */
async function answerAsGoogle(page: Page, error: string) {
  await page.route(GOOGLE, async (route) => {
    const { searchParams } = new URL(route.request().url());
    const callback = new URL(searchParams.get("redirect_uri") ?? "");
    callback.searchParams.set("state", searchParams.get("state") ?? "");
    callback.searchParams.set("error", error);
    // WebKit 에서는 302 로 답을 흉내 낼 수 없다.
    const url = callback.href.replaceAll("&", "&amp;");
    await route.fulfill({
      contentType: "text/html",
      body: `<meta http-equiv="refresh" content="0;url=${url}">`,
    });
  });
}

for (const address of GUARDED) {
  test(`로그인하지 않고 ${address} 를 열면 /login 으로 가고 가려던 주소를 기억한다`, async ({
    page,
  }) => {
    await page.goto(address);

    await expect(page).toHaveURL("/login");
    await expect(page.getByRole("button", { name: SIGN_IN })).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("returnTo"))).toBe(address);
  });
}

test("모르는 주소도 로그인하지 않았으면 /login 으로 간다", async ({ page }) => {
  await page.goto("/no/such/page");

  await expect(page).toHaveURL("/login");
});

test("부품 모음은 빌드한 결과에서 공개되지 않는다", async ({ page }) => {
  await page.goto("/dev/parts");

  await expect(page).toHaveURL("/login");
});

test("다른 사이트의 틀에 넣을 수 없고, 파일의 형식을 짐작하지 않게 한다", async ({ request }) => {
  const headers = (await request.get("/login")).headers();

  expect(headers["content-security-policy"]).toBe("frame-ancestors 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
});

test("없는 assets 는 셸이 아니라 404 다", async ({ request }) => {
  const missing = await request.get("/assets/old.js");
  expect(missing.status()).toBe(404);
});

test("버튼을 누르면 로컬 Convex 에 WebSocket 으로 붙어 Google 로 간다", async ({ page }) => {
  const sockets: string[] = [];
  page.on("websocket", (socket) => sockets.push(new URL(socket.url()).hostname));
  await page.route(GOOGLE, async (route) => await route.fulfill({ body: "Google" }));
  await page.goto("/login");

  await page.getByRole("button", { name: SIGN_IN }).press("Enter");

  await expect(page).toHaveURL(GOOGLE);
  expect(sockets).toContain("127.0.0.1");
});

test("Google 로 가는 동안 버튼이 다시 눌리지 않는다", async ({ page }) => {
  // 서버가 답하지 않으면 가는 중에 멈춘다.
  let asked = 0;
  await page.routeWebSocket(/\/sync$/u, (socket) => {
    socket.onMessage((message) => {
      asked += String(message).includes("startSignInWithGoogle") ? 1 : 0;
    });
  });
  await page.goto("/login");

  await page.getByRole("button", { name: SIGN_IN }).press("Enter");
  const moving = page.getByRole("button", { name: "Google로 이동하는 중" });
  await expect(moving).toBeDisabled();
  await expect.poll(() => asked).toBe(1);
  await moving.press("Enter");

  // 두 번째 요청이 있었다면 그 사이에 온다.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
  expect(asked).toBe(1);
});

for (const [error, message] of [
  ["access_denied", "로그인을 마치지 않았습니다. 다시 시도해 주세요."],
  ["server_error", "로그인하지 못했습니다. 잠시 뒤에 다시 시도해 주세요."],
] as const) {
  test(`Google 이 ${error} 로 답하면 이유를 알리고 다시 누를 수 있다`, async ({ page }) => {
    await answerAsGoogle(page, error);
    await page.goto("/trash");

    await page.getByRole("button", { name: SIGN_IN }).press("Enter");

    await expect(page.getByRole("alert")).toHaveText(message);
    await expect(page).toHaveURL("/login");
    await expect(page.getByRole("button", { name: SIGN_IN })).toBeEnabled();
    expect(await page.evaluate(() => sessionStorage.getItem("returnTo"))).toBe("/trash");
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`로그인 화면에 WCAG 2.1 AA 위반이 없다 (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await answerAsGoogle(page, "access_denied");
    await page.goto("/login");
    await page.getByRole("button", { name: SIGN_IN }).press("Enter");
    await expect(page.getByRole("alert")).toBeVisible();

    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();

    expect(violations).toEqual([]);
  });
}
