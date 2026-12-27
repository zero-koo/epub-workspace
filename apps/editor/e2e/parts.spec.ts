/** 부품이 docs/SCREENS.md §3.3 의 초점 규칙을 지키는지, 읽어 주는 도구로 쓸 수 있는지, 모양이 그대로인지 본다. */

import process from "node:process";
import { expect, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import { test } from "./support/partsPage.js";

test.beforeEach(async ({ page, openParts }) => {
  await openParts("/dev/parts");
  await expect(page.getByRole("heading", { name: "부품 모음" })).toBeVisible();
});

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** `Tab` 을 여러 번 눌러도 초점이 창 안에 있다. */
async function expectTrapped(page: Page, name: string): Promise<void> {
  const inside = page.getByRole("dialog", { name }).locator(":focus");
  for (const key of ["Tab", "Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    // biome-ignore lint/performance/noAwaitInLoops: 누를 때마다 초점을 본다
    await page.keyboard.press(key);
    await expect(inside).toHaveCount(1);
  }
}

test.describe("큰 창과 서랍", () => {
  test("입력 칸이 없으면 제목으로 초점이 가고, 닫으면 연 버튼으로 돌아온다", async ({ page }) => {
    await button(page, "큰 창").click();
    await expect(page.getByRole("heading", { name: "입력 칸이 없는 창" })).toBeFocused();
    await expectTrapped(page, "입력 칸이 없는 창");

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(button(page, "큰 창")).toBeFocused();
  });

  for (const { opener, title, field } of [
    { opener: "고치는 창", title: "새 책", field: "책 제목" },
    { opener: "서랍", title: "책 정보", field: "저자" },
  ]) {
    test(`${opener}: 첫 입력 칸으로 초점이 가고 안에서 돈다`, async ({ page }) => {
      await button(page, opener).click();
      await expect(page.getByLabel(field)).toBeFocused();
      await expectTrapped(page, title);
      await page.getByRole("dialog").getByRole("button", { name: "닫기" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(button(page, opener)).toBeFocused();
    });

    const ways: [string, (target: Page) => Promise<void>][] = [
      ["Esc", async (target) => await target.keyboard.press("Escape")],
      ["바깥 누르기", async (target) => await target.mouse.click(5, 5)],
      [
        "닫기",
        async (target) =>
          await target.getByRole("dialog").getByRole("button", { name: "닫기" }).click(),
      ],
      [
        "그만두기",
        async (target) =>
          await target.getByRole("dialog").getByRole("button", { name: "그만두기" }).click(),
      ],
    ];
    for (const [way, close] of ways) {
      test(`${opener}: 고치다 만 채 ${way} 를 쓰면 버릴지 묻는다`, async ({ page }) => {
        const asking = page.getByRole("alertdialog", { name: "저장하지 않은 내용이 있습니다." });
        await button(page, opener).click();
        await page.getByLabel(field).fill("봄밤");

        await close(page);
        await expect(asking).toBeVisible();
        await button(page, "계속 고치기").click();
        await expect(asking).toHaveCount(0);
        await expect(page.getByLabel(field)).toHaveValue("봄밤");
        await expect(page.getByRole("dialog", { name: title }).locator(":focus")).toHaveCount(1);

        await close(page);
        await button(page, "버리기").click();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await expect(button(page, opener)).toBeFocused();
      });
    }

    test(`${opener}: 고친 것이 없으면 묻지 않고 닫힌다`, async ({ page }) => {
      await button(page, opener).click();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
    });
  }

  test("다시 묻는 창은 제목으로 초점이 가고, 하는 동안 닫히지 않고, 실패하면 이유를 남긴다", async ({
    page,
  }) => {
    await button(page, "실패하는 창").click();
    const asking = page.getByRole("alertdialog");
    await expect(asking.getByRole("heading")).toBeFocused();
    await button(page, "지우기").click();
    await page.keyboard.press("Escape");
    await expect(asking.getByRole("alert")).toHaveText(
      "문제가 생겼습니다. 잠시 뒤에 다시 시도해 주세요.",
    );
    await page.keyboard.press("Escape");
    await expect(asking).toHaveCount(0);
    await expect(button(page, "실패하는 창")).toBeFocused();
  });

  test("연 버튼이 없어졌으면 화면의 제목으로 간다", async ({ page }) => {
    await button(page, "큰 창").click();
    await page.keyboard.press("Escape");
    await button(page, "사라지는 버튼").click();
    await button(page, "지우기").click();
    await expect(button(page, "사라지는 버튼")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "부품 모음" })).toBeFocused();
  });
});

test.describe("메뉴", () => {
  test("키보드로 열고 고르고, Esc 로 닫으면 연 버튼으로 돌아온다", async ({ page }) => {
    await button(page, "챕터 메뉴").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "이름 바꾸기" })).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByRole("menuitem", { name: "지우기" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(button(page, "챕터 메뉴")).toBeFocused();
  });

  test("메뉴에서 연 창은 초점을 갖고, 닫으면 메뉴를 연 버튼으로 돌아온다", async ({ page }) => {
    await button(page, "챕터 메뉴").click();
    await page.getByRole("menuitem", { name: "지우기" }).click();
    const opened = page.getByRole("alertdialog", { name: "메뉴에서 연 창" });
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(opened.locator(":focus")).toHaveCount(1);
    await button(page, "그만두기").last().click();
    await expect(opened).toHaveCount(0);
    await expect(button(page, "챕터 메뉴")).toBeFocused();
  });

  test("오른쪽 버튼으로 연 메뉴도 누른 줄로 돌아온다", async ({ page }) => {
    const row = button(page, "오른쪽 버튼으로 누르는 줄");
    await row.click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "이름 바꾸기" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(row).toBeFocused();
  });

  test("메뉴를 연 버튼이 없어졌으면 화면의 제목으로 간다", async ({ page }) => {
    await button(page, "스스로 사라지는 메뉴").click();
    await page.getByRole("menuitem", { name: "메뉴 버튼 없애기" }).click();
    await expect(button(page, "스스로 사라지는 메뉴")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "부품 모음" })).toBeFocused();
  });
});

test.describe("알림", () => {
  test("5초 뒤에 사라지고, 되돌리기가 있으면 10초 남는다", async ({ page }) => {
    await page.clock.install();
    const plain = page.getByText("새 챕터로 꺼냈습니다.");
    await button(page, "알리기").click();
    await expect(plain).toBeVisible();
    await page.clock.runFor(6000);
    await expect(plain).toHaveCount(0);

    const undoable = page.getByText("휴지통으로 옮겼습니다.");
    await button(page, "되돌리기와 함께 알리기").click();
    await expect(undoable).toBeVisible();
    await page.clock.runFor(6000);
    await expect(undoable).toBeVisible();
    await page.clock.runFor(5000);
    await expect(undoable).toHaveCount(0);
  });

  test("마우스를 올리거나 초점이 있으면 사라지지 않는다", async ({ page }) => {
    await page.clock.install();
    await button(page, "알리기").click();
    const notice = page.getByText("새 챕터로 꺼냈습니다.");
    await notice.hover();
    await page.clock.runFor(20_000);
    await expect(notice).toBeVisible();

    await button(page, "알림 닫기").focus();
    await page.mouse.move(0, 0);
    await page.clock.runFor(20_000);
    await expect(notice).toBeVisible();
  });

  test("버튼을 누르면 하던 일을 되돌리고 알림을 거둔다", async ({ page }) => {
    await button(page, "되돌리기와 함께 알리기").click();
    await button(page, "되돌리기").click();
    await expect(page.getByText("되돌렸습니다.")).toBeVisible();
    await expect(page.getByText("휴지통으로 옮겼습니다.")).toHaveCount(0);
  });
});

test("움직임을 줄이면 나타남과 사라짐이 없다", async ({ page }) => {
  const durations = () =>
    page.getByRole("dialog").evaluate((popup) => {
      const { transitionDuration, transitionProperty } = getComputedStyle(popup);
      return { transitionDuration, transitionProperty, running: popup.getAnimations().length };
    });
  await button(page, "큰 창").click();
  expect((await durations()).transitionDuration).toBe("0.15s");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await button(page, "큰 창").click();
  expect(await durations()).toEqual({
    transitionDuration: "0s",
    transitionProperty: "none",
    running: 0,
  });
  const moving = await page.evaluate(
    () => document.getAnimations().filter(({ playState }) => playState === "running").length,
  );
  expect(moving).toBe(0);
});

test.describe("모양", () => {
  // 나타나는 중에 재면 대비와 그림이 그때그때 다르다.
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("접근성 검사에 걸리는 것이 없다", async ({ page }) => {
    await expectAccessible(page);

    await button(page, "고치는 창").click();
    await expect(page.getByLabel("책 제목")).toBeFocused();
    await expectAccessible(page);
    await page.keyboard.press("Escape");

    await button(page, "계정").click();
    await expect(page.getByRole("menuitemradio", { name: "밝게" })).toBeVisible();
    await expectAccessible(page);
    await page.keyboard.press("Escape");

    await button(page, "되돌리기와 함께 알리기").click();
    await expect(button(page, "되돌리기")).toBeVisible();
    await expectAccessible(page);
  });

  for (const colorScheme of ["light", "dark"] as const) {
    test(`${colorScheme} 화면이 기준 그림과 같다`, async ({ page, browserName }) => {
      test.skip(
        browserName !== "chromium" || process.platform !== "linux",
        "기준 그림은 CI 의 컨테이너에서 chromium 으로 찍는다(docs/runbooks/visual-regression.md)",
      );
      await page.emulateMedia({ colorScheme });
      await expect(page).toHaveScreenshot(`parts-${colorScheme}.png`, { fullPage: true });
    });
  }
});
