import { expect } from "@playwright/test";
import { BOOKS, chapterAt, openChapter, PLACES, THEMES } from "./book.js";
import { it as test } from "./sites.js";

// 휴대폰 틀의 안쪽 크기(docs/SCREENS.md §11).
test.use({ viewport: { width: 272, height: 572 } });

for (const book of BOOKS) {
  for (const place of PLACES) {
    for (const theme of THEMES) {
      test(`${book} 의 ${place} 챕터, ${theme}`, async ({ page, sites }) => {
        await openChapter(page, sites, { xhtml: await chapterAt(book, place), theme });
        await expect(page).toHaveScreenshot(`${book}-${place}-${theme}.png`, { fullPage: true });
      });
    }
  }
}
