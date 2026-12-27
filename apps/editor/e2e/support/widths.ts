import type { Page } from "@playwright/test";

/** 배치가 바뀌는 폭마다 가장 좁은 것(docs/SCREENS.md §3.6). 320 은 1280px 창을 400% 로 키운 폭이다. */
export const WIDTHS = [1280, 768, 320] as const;
const HEIGHT = 800;

/** 폭 세 가지에서 차례로 본다. 끝나면 처음 크기로 돌린다. */
export async function atEachWidth(
  page: Page,
  look: (width: (typeof WIDTHS)[number]) => Promise<void>,
): Promise<void> {
  const before = page.viewportSize();
  for (const width of WIDTHS) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 화면의 폭을 차례로 바꾼다
    await page.setViewportSize({ width, height: HEIGHT });
    await look(width);
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
  if (before !== null) {
    await page.setViewportSize(before);
  }
}
