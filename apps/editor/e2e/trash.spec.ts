import { api } from "@epub/backend/convex/_generated/api.js";
import { expect, type Page } from "@playwright/test";
import type { Author } from "./support/authors.js";
import { seedBook } from "./support/books.js";
import { failFunction } from "./support/failure.js";
import { expectSoundScreen, tabTo } from "./support/screen.js";
import { test } from "./support/test.js";

const seedTrashed = async (author: Author, title: string) => {
  const { projectId } = await seedBook(author, { title });
  await author.convex.mutation(api.trash.move, { projectId });
};
const row = (page: Page, title: string) =>
  page.getByRole("main").getByRole("listitem").filter({ hasText: title });

test("키보드만으로 되살리면 서재에 돌아온다", async ({ page, author }) => {
  await seedTrashed(author, "봄밤");
  await page.goto("/trash");
  await expect(row(page, "봄밤")).toContainText("에 옮김 · 30일 남음");
  await tabTo(page, row(page, "봄밤").getByRole("button", { name: "되살리기" }));
  await page.keyboard.press("Enter");
  await expect(page.getByText("휴지통이 비어 있습니다.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "휴지통" })).toBeFocused();

  await tabTo(page, page.getByRole("link", { name: "← 서재" }));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("main").getByRole("link", { name: "봄밤" })).toBeVisible();
});

test("영구 삭제는 묻고 난 뒤에만 지운다", async ({ page, author }) => {
  await seedTrashed(author, "봄밤");
  await seedTrashed(author, "나무");
  await page.goto("/trash");
  const purge = row(page, "봄밤").getByRole("button", { name: "영구 삭제" });
  await tabTo(page, purge);
  await page.keyboard.press("Enter");
  const question = page.getByRole("alertdialog", { name: "『봄밤』을 영구히 지울까요?" });
  await expect(question).toContainText(
    "챕터, 버전 기록, 이미지가 모두 지워지고 되살릴 수 없습니다.",
  );
  expect(await author.convex.query(api.trash.list, {})).toHaveLength(2);

  await page.keyboard.press("Escape");
  await expect(question).toBeHidden();
  await expect(purge).toBeFocused();
  expect(await author.convex.query(api.trash.list, {})).toHaveLength(2);

  await page.keyboard.press("Enter");
  await tabTo(page, question.getByRole("button", { name: "영구 삭제" }));
  await page.keyboard.press("Enter");
  await expect(row(page, "봄밤")).toBeHidden();
  await expect(row(page, "나무")).toBeVisible();
  expect(await author.convex.query(api.trash.list, {})).toMatchObject([{ title: "나무" }]);
});

test("책이 20권이면 되살리지 못하고 까닭이 화면에 남는다", async ({ page, author }) => {
  await seedTrashed(author, "봄밤");
  await Promise.all(Array.from({ length: 20 }, async () => await seedBook(author)));
  await page.goto("/trash");
  await row(page, "봄밤").getByRole("button", { name: "되살리기" }).press("Enter");
  await expect(row(page, "봄밤").getByRole("alert")).toHaveText(
    "책은 20권까지 둘 수 있습니다. 다른 책을 휴지통으로 옮긴 뒤 되살려 주세요.",
  );
  await expectSoundScreen(page);
});

test("휴지통을 못 불러오면 키보드로 다시 시도한다", async ({ page, author }) => {
  await seedTrashed(author, "봄밤");
  const failure = await failFunction(page, "trash:list");
  await page.goto("/trash");
  await expect(page.getByRole("alert")).toHaveText("휴지통을 불러오지 못했습니다.");
  await expectSoundScreen(page);

  failure.repair();
  await tabTo(page, page.getByRole("button", { name: "다시 시도" }));
  await page.keyboard.press("Enter");
  await expect(row(page, "봄밤")).toBeVisible();
  await expect(page.getByRole("heading", { name: "휴지통" })).toBeFocused();
});

test("접근성 위반이 없고 가로로 밀리지 않는다", async ({ page, author }) => {
  await page.goto("/trash");
  await expect(page.getByText("휴지통이 비어 있습니다.")).toBeVisible();
  await expectSoundScreen(page);

  await seedTrashed(author, "띄어쓰지않은아주긴제목".repeat(20));
  await expect(page.getByRole("button", { name: "되살리기" })).toBeVisible();
  await expectSoundScreen(page);
  await page.getByRole("button", { name: "영구 삭제" }).press("Enter");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expectSoundScreen(page);
});
