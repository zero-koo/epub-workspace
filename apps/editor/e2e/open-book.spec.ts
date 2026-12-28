/** 책의 주소를 열면 집필 화면이나 「찾을 수 없습니다」가 나오는지 진짜 백엔드로 본다(docs/SCREENS.md §1, §3.1). */

import { expect } from "@playwright/test";
import { paragraphs, seedBook } from "./support/books.js";
import { test } from "./support/test.js";

const TITLE = "봄밤";

test("책을 열면 첫 챕터로, 다시 열면 마지막으로 연 챕터로 간다", async ({ page, author }) => {
  const { projectId, chapterIds } = await seedBook(author, {
    title: TITLE,
    chapters: [
      { title: "1화", doc: paragraphs("첫 문단") },
      { title: "2화", doc: paragraphs("둘째 문단") },
    ],
  });
  const [first = "", second = ""] = chapterIds;

  await page.goto(`/books/${projectId}`);
  await expect(page).toHaveURL(new RegExp(`/chapters/${first}$`, "u"));
  await expect(page.getByRole("banner").getByText(TITLE)).toBeVisible();

  await page.goto(`/books/${projectId}/chapters/${second}`);
  await expect(page.getByRole("banner").getByText(TITLE)).toBeVisible();
  await page.goto(`/books/${projectId}`);
  await expect(page).toHaveURL(new RegExp(`/chapters/${second}$`, "u"));
});

test("챕터가 없는 책에서 새 챕터를 만든다", async ({ page, author }) => {
  const { projectId } = await seedBook(author, { title: TITLE, chapters: [] });

  await page.goto(`/books/${projectId}`);
  await expect(page.getByRole("main").getByText("챕터가 없습니다.")).toBeVisible();
  await page.getByRole("main").getByRole("button", { name: "새 챕터" }).press("Enter");
  await expect(page).toHaveURL(/\/chapters\/\w+$/u);
});

test("남의 책과 모양이 틀린 주소는 똑같이 찾을 수 없다고 한다", async ({ page, stranger }) => {
  const { projectId } = await seedBook(stranger, { title: TITLE, chapters: [] });

  for (const id of [projectId, "nonsense"]) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 화면에서 주소를 차례로 연다
    await page.goto(`/books/${id}`);
    await expect(page.getByRole("heading", { name: "찾을 수 없습니다." })).toBeVisible();
    await expect(page.getByText(TITLE)).toHaveCount(0);
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
});
