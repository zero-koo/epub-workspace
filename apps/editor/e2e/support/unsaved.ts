import { type BrowserContext, expect, type Page } from "@playwright/test";
import type { Network } from "./network.js";

/** 이 기기의 기록에 `text` 가 있다. */
const isKept = async (page: Page, text: string): Promise<boolean> =>
  await page.evaluate(
    async (wanted) =>
      await new Promise<boolean>((resolve) => {
        const opening = indexedDB.open("epub-drafts");
        // 편집기보다 먼저 만들지 않는다.
        opening.onupgradeneeded = () => opening.transaction?.abort();
        opening.onerror = () => resolve(false);
        opening.onsuccess = () => {
          const reading = opening.result.transaction("drafts").objectStore("drafts").getAll();
          reading.onsuccess = () => {
            opening.result.close();
            resolve(reading.result.some(({ doc }: { doc: string }) => doc.includes(wanted)));
          };
        };
      }),
    text,
  );

/**
 * 서버와 끊긴 채 첫 문단의 앞에 `text` 를 쓰던 탭이 닫힌다. 다시 이어진 뒤에도 그 글은 이 기기에만 남아 있다. `network` 는
 * `controlNetwork(context)` 의 것이다.
 */
export async function closeWhileWriting(
  context: BrowserContext,
  network: Network,
  { address, text }: { address: string; text: string },
): Promise<void> {
  const page = await context.newPage();
  await page.goto(address);
  const manuscript = page.getByRole("textbox", { name: "원고" });
  await expect(manuscript).toBeVisible();
  await network.cut();
  await manuscript.focus();
  await page.keyboard.type(text);
  await expect.poll(async () => await isKept(page, text)).toBe(true);
  await page.close();
  await network.restore();
}
