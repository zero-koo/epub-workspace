import type { Page } from "@playwright/test";

/** 배치가 바뀌는 폭마다 가장 좁은 것(docs/SCREENS.md §3.6). 320 은 1280px 창을 400% 로 키운 폭이다. */
export const WIDTHS = [1280, 768, 320] as const;
const HEIGHT = 800;

/** 폭을 바꾸고 화면이 그 폭의 배치로 다시 그려질 때까지 기다린다. 그 전에 재면 좁은 창에 넓은 배치가 잠깐 남아 있다. */
async function resize(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.evaluate(
    async () =>
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}

/** 폭 세 가지에서 차례로 본다. 끝나면 처음 크기로 돌린다. */
export async function atEachWidth(
  page: Page,
  look: (width: (typeof WIDTHS)[number]) => Promise<void>,
): Promise<void> {
  const before = page.viewportSize();
  for (const width of WIDTHS) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 화면의 폭을 차례로 바꾼다
    await resize(page, width);
    await look(width);
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
  if (before !== null) {
    await page.setViewportSize(before);
  }
}
