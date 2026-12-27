import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

const WCAG_21_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

/** 밝은 화면과 어두운 화면에서 WCAG 2.1 AA 위반이 없는지 본다(docs/ARCHITECTURE.md §12.1). */
export async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 화면의 색을 차례로 바꾼다
    await page.emulateMedia({ colorScheme });
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_21_AA).analyze();
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
    const found = violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map(({ target }) => target.join(" ")),
    }));
    expect(found, colorScheme).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: null });
}
