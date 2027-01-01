/** 서재와 집필 화면이 기준 그림과 같은지 본다. 다시 찍는 법은 docs/runbooks/visual-regression.md 에 있다. */

import process from "node:process";
import { api } from "@epub/backend/convex/_generated/api.js";
import { expect, type Page } from "@playwright/test";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook, seedBookLooking } from "./support/books.js";
import { seedImage, stripedCover } from "./support/images.js";
import { test } from "./support/test.js";

test.use({ contextOptions: { reducedMotion: "reduce" } });

test.skip(
  ({ browserName }) => browserName !== "chromium" || process.platform !== "linux",
  "기준 그림은 CI 의 컨테이너에서 chromium 으로 찍는다(docs/runbooks/visual-regression.md)",
);

/** 표지가 있는 책과 없는 책. 앞의 것의 첫 챕터를 연다. */
async function seedScreens(author: Author): Promise<string> {
  const { convex } = author;
  const { projectId, chapterIds } = await seedBook(author, {
    title: "봄밤",
    chapters: [
      {
        title: "1화 돌아온 사람",
        doc: paragraphs(
          "비가 그친 골목에 가로등이 하나씩 켜졌다.",
          "그는 우산을 접고 오래된 문 앞에 섰다. 문패의 글자는 반쯤 지워져 있었지만, 손끝으로 더듬으면 아직 읽을 수 있었다.",
          "“늦었네.”",
        ),
      },
      { title: "2화 푸른 문", doc: paragraphs("아침이 왔다.") },
      { title: "3화 편지", doc: paragraphs("봉투에는 이름이 없었다.") },
    ],
  });
  const [chapterId, , draftId] = chapterIds;
  const bytes = stripedCover("#1f2a55", "#1f2a55", "#ffe3a3", "#35427c", "#141c3d");
  const coverAssetId = await seedImage(author, projectId, { kind: "cover", bytes });
  await convex.mutation(api.projects.save, { projectId, coverAssetId, coverColor: "indigo" });
  await convex.mutation(api.chapters.setDraft, { chapterId: draftId!, isDraft: true });
  return `/books/${projectId}/chapters/${chapterId}`;
}

async function expectPictures(page: Page, name: string): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 화면의 색을 차례로 바꾼다
    await page.emulateMedia({ colorScheme });
    await expect(page).toHaveScreenshot(`${name}-${colorScheme}.png`);
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
}

test("서재가 기준 그림과 같다", async ({ page, author }) => {
  await seedScreens(author);
  const looks = { color: "rose", shape: "arcs" } as const;
  await seedBookLooking(author, looks, "표지를 아직 만들지 않은 긴 제목의 책");
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(2);
  const cover = page.getByRole("main").locator("img");
  await expect(cover).toHaveJSProperty("complete", true);
  await expect(cover).not.toHaveJSProperty("naturalWidth", 0);
  await expectPictures(page, "library");
});

test("집필 화면이 기준 그림과 같다", async ({ page, author }) => {
  await page.goto(await seedScreens(author));
  await expect(page.getByRole("textbox", { name: "원고" })).toContainText("“늦었네.”");
  await expect(page.locator("html")).toHaveAttribute("data-book-color", "indigo");
  await page.evaluate(() => document.fonts.ready);
  await expectPictures(page, "writing");
});
