import { AxeBuilder } from "@axe-core/playwright";
import { expect } from "@playwright/test";
import { BOOKS, chapterAt, openChapter, PLACES, THEMES } from "./book.js";
import { it as test } from "./sites.js";

for (const book of BOOKS) {
  for (const theme of THEMES) {
    test(`${book} 에 접근성 위반이 없다, ${theme}`, async ({ page, sites }) => {
      for (const place of PLACES) {
        // biome-ignore lint/performance/noAwaitInLoops: 한 페이지에서 차례로 본다
        await openChapter(page, sites, { xhtml: await chapterAt(book, place), theme });
        const { violations, passes } = await new AxeBuilder({ page })
          .options({ rules: { "heading-order": { enabled: true } } })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        expect(violations).toEqual([]);
        expect(passes.map(({ id }) => id)).toEqual(
          expect.arrayContaining(["color-contrast", "html-has-lang", "html-lang-valid"]),
        );
      }
    });
  }
}
