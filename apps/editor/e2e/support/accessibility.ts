import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

const WCAG_21_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
/**
 * Base UI 가 열린 창과 메뉴의 앞뒤에 두는 빈 칸. Safari 의 VoiceOver 커서를 창 안에 두려고 webkit 에서만 이름 없는
 * `role="button"` 을 일부러 붙여 `aria-command-name` 에 걸린다. 규칙은 끄지 않고 이 요소만 뺀다.
 */
const FOCUS_GUARD = "[data-base-ui-focus-guard]";

/** 창, 메뉴, 알림이 나타나거나 사라지는 동안 Base UI 가 붙이는 표시. */
const FLEETING = "[data-starting-style], [data-ending-style]";

/** 밝은 화면과 어두운 화면에서 WCAG 2.1 AA 위반이 없는지 본다(docs/ARCHITECTURE.md §12.1). */
export async function expectAccessible(page: Page): Promise<void> {
  await expect(
    page.locator(`${FOCUS_GUARD}:not(:empty)`),
    "검사에서 빼는 초점 지킴이는 비어 있어야 한다",
  ).toHaveCount(0);
  // 나타나는 도중의 옅은 글은 대비를 잴 수 없다. 효과를 끄면 도중이던 것도 바로 끝난다.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(FLEETING)).toHaveCount(0);
  for (const colorScheme of ["light", "dark"] as const) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 화면의 색을 차례로 바꾼다
    await page.emulateMedia({ colorScheme });
    const { violations } = await new AxeBuilder({ page })
      .withTags(WCAG_21_AA)
      .exclude(FOCUS_GUARD)
      .analyze();
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
    const found = violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map(({ target }) => target.join(" ")),
    }));
    expect(found, colorScheme).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: null });
}
