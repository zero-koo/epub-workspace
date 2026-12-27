import { expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./accessibility.js";
import { atEachWidth } from "./widths.js";

const MAX_TABS = 60;

/** 키보드만으로 초점을 옮긴다. */
export async function tabTo(page: Page, target: Locator): Promise<void> {
  // Safari 의 기본 설정에서 `Tab` 은 링크를 건너뛰고 `Alt+Tab` 이 모두 거친다.
  const key = page.context().browser()?.browserType().name() === "webkit" ? "Alt+Tab" : "Tab";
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

/** 폭 세 가지에서 접근성 위반이 없고 가로로 밀리지 않는지 본다. */
export async function expectSoundScreen(page: Page): Promise<void> {
  // 나타나는 도중의 흐린 글은 대비를 잴 수 없다.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await atEachWidth(page, async () => {
    await expectAccessible(page);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - globalThis.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
