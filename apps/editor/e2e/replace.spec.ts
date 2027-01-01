/** 책 전체에서 찾고 바꾸기(docs/SCREENS.md §9.8). 이 챕터에서 찾기는 `find.spec.ts` 가 본다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ChapterDoc } from "@epub/chapter";
import { expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, type SeededChapter, seedBook } from "./support/books.js";
import { failFunction } from "./support/failure.js";
import { seedImage } from "./support/images.js";
import { controlNetwork } from "./support/network.js";
import { expectSoundScreen, tabTo } from "./support/screen.js";
import { test } from "./support/test.js";

type ChapterId = Id<"chapters">;

const MANY = 1000;

const manuscript = (page: Page): Locator => page.getByRole("textbox", { name: "원고" });
const panel = (page: Page): Locator => page.getByRole("region", { name: "찾기와 바꾸기" });
const query = (page: Page): Locator => panel(page).getByRole("textbox", { name: "찾는 말" });
const replacement = (page: Page): Locator => panel(page).getByRole("textbox", { name: "바꿀 말" });
const wholeBook = (page: Page): Locator => panel(page).getByRole("radio", { name: "책 전체" });
const group = (page: Page, title: string): Locator =>
  panel(page).getByRole("region", { name: title, exact: true });
const rows = (within: Locator): Locator => within.getByRole("listitem").getByRole("button");
const outcome = (page: Page): Locator => panel(page).getByRole("region", { name: "바꾼 결과" });
const button = (page: Page, name: string): Locator =>
  panel(page).getByRole("button", { name, exact: true });

/** 시안의 책. 「서윤」이 일곱 번 나온다. */
const SEOYUN: SeededChapter[] = [
  {
    title: "1화 돌아온 사람",
    doc: paragraphs("비가 그쳤다.", "서윤은 우산을 접고 섰다.", "“늦었네, 서윤아.”"),
  },
  {
    title: "2화 푸른 문",
    doc: paragraphs(
      "문 앞에서 서윤은 숨을 골랐다.",
      "“서윤이 맞지?”",
      "서윤당 골목의 간판이 보였다.",
    ),
  },
  { title: "3화 편지", doc: paragraphs("받는 사람은 서윤이었다.", "봉투에는 서윤의 글씨로.") },
  { title: "4화 빈 방", doc: paragraphs("아무도 없었다.") },
];

async function openBook(page: Page, author: Author, chapters: SeededChapter[], index = 0) {
  const { projectId, chapterIds } = await seedBook(author, { chapters });
  await page.goto(`/books/${projectId}/chapters/${chapterIds[index]}`);
  await expect(manuscript(page)).toBeVisible();
  return { projectId, chapterIds };
}

async function searchBook(page: Page, text: string): Promise<void> {
  await page.getByRole("button", { name: "검색", exact: true }).press("Enter");
  await wholeBook(page).click();
  await query(page).fill(text);
}

async function savedBody(author: Author, chapterId: ChapterId | undefined) {
  if (chapterId === undefined) {
    throw new Error("챕터가 없다");
  }
  const { doc, version } = await author.convex.query(api.chapters.getBody, { chapterId });
  return { doc: JSON.parse(doc) as ChapterDoc, version };
}

const savedTexts = async (author: Author, chapterIds: readonly ChapterId[]): Promise<string[]> =>
  await Promise.all(
    chapterIds.map(async (chapterId) => {
      const { doc } = await savedBody(author, chapterId);
      return doc.content.map(textOf).join("\n");
    }),
  );

interface Textual {
  text?: string;
  content?: readonly Textual[];
}
const textOf = (node: object): string => {
  const { text = "", content = [] } = node as Textual;
  return text + content.map(textOf).join("");
};

/** 다른 탭이나 기기에서 저장한다. */
async function saveElsewhere(
  author: Author,
  chapterId: ChapterId | undefined,
  doc: ChapterDoc,
): Promise<void> {
  const { version } = await savedBody(author, chapterId);
  await author.convex.mutation(api.chapters.save, {
    ...{ chapterId: chapterId as ChapterId, doc: JSON.stringify(doc), baseVersion: version },
  });
}

test("책 전체에서 찾으면 챕터별로 묶이고, 누르면 그 자리로 간다", async ({ page, author }) => {
  await openBook(page, author, SEOYUN);
  await searchBook(page, "서윤");
  await expect(panel(page)).toContainText("7곳");
  await expect(panel(page).getByRole("heading", { level: 3 })).toHaveText([
    "1화 돌아온 사람",
    "2화 푸른 문",
    "3화 편지",
  ]);
  await expect(rows(group(page, "2화 푸른 문"))).toHaveText([
    "문 앞에서 서윤은 숨을 골랐다.",
    "“서윤이 맞지?”",
    "서윤당 골목의 간판이 보였다.",
  ]);

  await rows(group(page, "1화 돌아온 사람")).nth(1).click();
  const current = manuscript(page).locator("p", { has: page.locator(".bg-found-current") });
  await expect(current).toHaveText("“늦었네, 서윤아.”");
  await rows(group(page, "2화 푸른 문")).nth(2).click();
  await expect(page.getByRole("textbox", { name: "챕터 제목" })).toHaveValue("2화 푸른 문");
  await expect(current).toHaveText("서윤당 골목의 간판이 보였다.");
  await expect(panel(page)).toContainText("7곳");

  // 아직 저장하지 않은 글에서도 찾는다.
  await manuscript(page).getByText("맞지").click();
  await page.keyboard.press("End");
  await page.keyboard.type("서윤");
  await expect(panel(page)).toContainText("8곳");
});

test("바뀔 모습을 보고 고른 곳만 바꾼다. 원고는 새 글에서 이어진다", async ({ page, author }) => {
  const { chapterIds } = await openBook(page, author, SEOYUN);
  await searchBook(page, "서윤");
  await expect(panel(page)).toContainText("7곳");
  await expect(panel(page).getByRole("checkbox")).toHaveCount(0);
  await replacement(page).fill("서연");
  const second = group(page, "2화 푸른 문");
  await expect(second.locator("del")).toHaveText(["서윤", "서윤", "서윤"]);
  await expect(second.locator("ins")).toHaveText(["서연", "서연", "서연"]);
  await expect(button(page, "7곳 바꾸기")).toBeEnabled();
  await second.getByRole("checkbox", { name: /서윤당/u }).click();
  await expect(panel(page)).toContainText("1곳은 그대로 둡니다");

  await button(page, "6곳 바꾸기").click();
  await expect(outcome(page)).toContainText("3개 챕터에서 6곳을 바꿨습니다.");
  await expect(outcome(page)).toBeFocused();
  await expect(button(page, "0곳 바꾸기")).toBeDisabled();
  await expect(manuscript(page)).toContainText("서연은 우산을 접고 섰다.");
  expect(await savedTexts(author, chapterIds)).toEqual([
    "비가 그쳤다.\n서연은 우산을 접고 섰다.\n“늦었네, 서연아.”",
    "문 앞에서 서연은 숨을 골랐다.\n“서연이 맞지?”\n서윤당 골목의 간판이 보였다.",
    "받는 사람은 서연이었다.\n봉투에는 서연의 글씨로.",
    "아무도 없었다.",
  ]);

  await manuscript(page).getByText("비가 그쳤다.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 끝.");
  await expect
    .poll(async () => (await savedTexts(author, chapterIds.slice(0, 1)))[0])
    .toBe("비가 그쳤다. 끝.\n서연은 우산을 접고 섰다.\n“늦었네, 서연아.”");
  await expect(page.getByText("다른 탭이나 기기에서 먼저")).toHaveCount(0);
});

test("이 챕터에서 바꾼 것은 되돌리기 한 번으로 돌아온다", async ({ page, author }) => {
  const { chapterIds } = await openBook(page, author, SEOYUN, 1);
  await page.getByRole("button", { name: "검색", exact: true }).press("Enter");
  await query(page).fill("서윤");
  await replacement(page).fill("서연");
  await button(page, "3곳 바꾸기").click();
  await expect(outcome(page)).toContainText("3곳을 바꿨습니다.");
  await expect(manuscript(page)).toContainText("서연당 골목");
  await expect(manuscript(page)).not.toContainText("서윤");
  await outcome(page).getByRole("button", { name: "되돌리기" }).click();
  await expect(manuscript(page).getByText("서윤")).toHaveCount(3);

  // 비운 채로 바꾸면 지운다. 원고에서 누르는 되돌리기도 한 번이면 된다.
  await replacement(page).fill("");
  await button(page, "3곳 지우기").click();
  await expect(manuscript(page)).toContainText("문 앞에서 은 숨을 골랐다.");
  await manuscript(page).focus();
  await page.keyboard.press("ControlOrMeta+KeyZ");
  await expect(manuscript(page)).toContainText("서윤당 골목의 간판이 보였다.");
  await expect(manuscript(page)).toContainText("문 앞에서 서윤은 숨을 골랐다.");
  const [, second = ""] = await savedTexts(author, chapterIds);
  expect(second).toContain("“서윤이 맞지?”");
});

test("책 전체에서 바꾼 것을 되돌리고, 그 뒤에 고친 챕터는 그대로 둔다", async ({
  page,
  author,
}) => {
  const { chapterIds } = await openBook(page, author, SEOYUN);
  const before = await savedTexts(author, chapterIds);
  await searchBook(page, "서윤");
  await replacement(page).fill("서연");
  await button(page, "7곳 바꾸기").click();
  await expect(outcome(page)).toContainText("3개 챕터에서 7곳을 바꿨습니다.");
  await saveElsewhere(author, chapterIds[2], paragraphs("서연이 고쳤다."));

  await outcome(page).getByRole("button", { name: "되돌리기" }).click();
  await expect(outcome(page)).toContainText("2개 챕터를 바꾸기 전의 글로 되돌렸습니다.");
  await expect(outcome(page).getByRole("listitem")).toHaveText([
    /3화 편지.*바꾼 뒤에 글을 고쳤습니다/u,
  ]);
  expect(await savedTexts(author, chapterIds)).toEqual([
    ...before.slice(0, 2),
    "서연이 고쳤다.",
    before[3],
  ]);
  await expect(manuscript(page)).toContainText("서윤은 우산을 접고 섰다.");
});

test("다음 말을 찾아도 되돌릴 수 있고, 되돌리다 실패한 챕터는 다시 되돌린다", async ({
  page,
  author,
}) => {
  const failure = await failFunction(page, "chapters:save");
  const { chapterIds } = await openBook(page, author, SEOYUN);
  const before = await savedTexts(author, chapterIds);
  await searchBook(page, "서윤");
  await replacement(page).fill("서연");
  await button(page, "7곳 바꾸기").click();
  await expect(outcome(page)).toContainText("7곳을 바꿨습니다.");
  await query(page).fill("서연");
  await expect(panel(page)).toContainText("7곳");
  await expect(outcome(page)).toContainText("앞에서 3개 챕터를 바꿨습니다");
  await outcome(page).getByRole("button", { name: "되돌리기" }).click();
  await expect(outcome(page)).toContainText("되돌린 챕터가 없습니다.");
  failure.repair();
  await outcome(page).getByRole("button", { name: "나머지 되돌리기" }).click();
  await expect(outcome(page)).toContainText("3개 챕터를 바꾸기 전의 글로 되돌렸습니다.");
  await expect(outcome(page).getByRole("button")).toHaveCount(0);
  expect(await savedTexts(author, chapterIds)).toEqual(before);
});

test("바꾸기 전의 글이 버전 기록에 남아 거기서도 되돌린다", async ({ page, author }) => {
  await openBook(page, author, SEOYUN, 2);
  await searchBook(page, "서윤");
  await replacement(page).fill("서연");
  await button(page, "7곳 바꾸기").click();
  await expect(outcome(page)).toContainText("7곳을 바꿨습니다.");
  // 열려 있지 않은 1화의 기록이다.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "더 보기", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "버전 기록" }).click();
  await page.getByText("찾아 바꾸기 전", { exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("서윤은 우산을 접고 섰다.");
});

test("저장하지 못한 글을 먼저 보내고 그 글에서 바꾼다", async ({ page, author }) => {
  const { chapterIds } = await openBook(page, author, SEOYUN);
  await searchBook(page, "서윤");
  await replacement(page).fill("서연");
  await manuscript(page).getByText("비가 그쳤다.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 막 쓴 글.");
  await button(page, "7곳 바꾸기").click();
  await expect(outcome(page)).toContainText("3개 챕터에서 7곳을 바꿨습니다.");
  expect((await savedTexts(author, chapterIds))[0]).toBe(
    "비가 그쳤다. 막 쓴 글.\n서연은 우산을 접고 섰다.\n“늦었네, 서연아.”",
  );
});

test("찾은 뒤 다른 곳에서 바뀐 챕터는 덮지 않고, 어디까지 바꿨는지 알린다", async ({
  page,
  author,
}) => {
  const { chapterIds } = await openBook(page, author, SEOYUN);
  await searchBook(page, "서윤");
  await replacement(page).fill("서연");
  await expect(button(page, "7곳 바꾸기")).toBeEnabled();
  await saveElsewhere(author, chapterIds[1], paragraphs("다른 기기에서 서윤을 고쳐 썼다."));

  await button(page, "7곳 바꾸기").click();
  await expect(outcome(page)).toContainText("2개 챕터에서 4곳을 바꿨습니다.");
  await expect(outcome(page)).toContainText("1개 챕터는 그대로 두었습니다.");
  await expect(outcome(page).getByRole("listitem")).toHaveText([
    /2화 푸른 문.*찾은 뒤에 글이 바뀌었습니다/u,
  ]);
  const texts = await savedTexts(author, chapterIds);
  expect(texts[1]).toBe("다른 기기에서 서윤을 고쳐 썼다.");
  expect(texts[2]).toContain("서연");
  // 바뀐 글에서 다시 찾은 것이 보인다.
  await expect(rows(group(page, "2화 푸른 문"))).toContainText(["다른 기기에서"]);
  await expect(button(page, "1곳 바꾸기")).toBeEnabled();
});

test("끊겨서 저장하지 못한 글이 있으면 바꾸지 않고 알린다", async ({ context, page, author }) => {
  const network = await controlNetwork(context);
  const { chapterIds } = await openBook(page, author, SEOYUN);
  const before = await savedTexts(author, chapterIds);
  await searchBook(page, "서윤");
  await replacement(page).fill("서연");
  await expect(button(page, "7곳 바꾸기")).toBeEnabled();
  await network.cut();
  await manuscript(page).getByText("비가 그쳤다.").click();
  await page.keyboard.type("끊긴 채 쓴 글");
  await expect(page.getByText("오프라인").first()).toBeVisible();

  await button(page, "7곳 바꾸기").click();
  await expect(outcome(page)).toContainText("바꾼 곳이 없습니다.");
  await expect(outcome(page).getByRole("listitem")).toHaveCount(3);
  await expect(outcome(page)).toContainText("서버와 이어지지 않았습니다.");
  await expect(manuscript(page)).toContainText("끊긴 채 쓴 글");
  await network.restore();
  // 이어진 뒤에 저절로 바뀌지 않는다.
  await expect
    .poll(async () => (await savedTexts(author, chapterIds))[0], { timeout: 20_000 })
    .toContain("끊긴 채 쓴 글");
  expect((await savedTexts(author, chapterIds)).slice(1)).toEqual(before.slice(1));
});

test("서버가 거절하면 글을 그대로 두고 챕터마다 알린다", async ({ page, author }) => {
  const failure = await failFunction(page, "bookText:replace");
  const { chapterIds } = await openBook(page, author, SEOYUN);
  const before = await savedTexts(author, chapterIds);
  await searchBook(page, "서윤");
  await replacement(page).fill("서연");
  await button(page, "7곳 바꾸기").click();
  await expect(outcome(page)).toContainText("3개 챕터는 그대로 두었습니다.");
  await expect(outcome(page)).toContainText("저장하지 못했습니다. 다시 시도해 주세요.");
  expect(await savedTexts(author, chapterIds)).toEqual(before);
  failure.repair();
  await button(page, "7곳 바꾸기").click();
  await expect(outcome(page)).toContainText("3개 챕터에서 7곳을 바꿨습니다.");
});

test("서식, 루비, 각주, 이미지가 든 챕터를 바꿔도 깨지지 않고 NFD 에서도 바꾼다", async ({
  page,
  author,
}) => {
  const { projectId, chapterIds } = await seedBook(author, {
    chapters: [{ title: "1화" }, { title: "2화" }],
  });
  const [openId, chapterId] = chapterIds;
  const src = await seedImage(author, projectId);
  const bold = { type: "bold" } as const;
  const italic = { type: "italic" } as const;
  const ruby = { type: "ruby", attrs: { reading: "瑞允" } } as const;
  const footnote = { type: "footnote", attrs: { id: "n1" } } as const;
  /** 뒤의 각주와 이미지는 바뀌지 않아야 한다. */
  const chapterWith = (...lines: object[][]) =>
    ({
      type: "doc",
      content: [
        ...lines.map((content) => ({ type: "paragraph", content })),
        {
          type: "paragraph",
          content: [
            { type: "text", text: "주석" },
            { type: "text", text: "1", marks: [footnote] },
          ],
        },
        { type: "image", attrs: { src, alt: "문" }, content: [{ type: "text", text: "푸른 문" }] },
        {
          type: "footnote_block",
          attrs: { id: "n1" },
          content: [{ type: "paragraph", content: [{ type: "text", text: "각주의 글" }] }],
        },
      ],
    }) as unknown as ChapterDoc;
  const text = (value: string, ...marks: object[]) => ({
    ...{ type: "text", text: value },
    ...(marks.length > 0 && { marks }),
  });
  await saveElsewhere(
    author,
    chapterId,
    chapterWith(
      [text("서", bold), text("윤", italic), text("이 왔다.")],
      [text("서윤", ruby), text("이 왔다.")],
      [text("서윤".normalize("NFD")), text("이 왔다.")],
    ),
  );
  await page.goto(`/books/${projectId}/chapters/${openId}`);
  await searchBook(page, "서윤");
  await expect(panel(page)).toContainText("3곳");
  await replacement(page).fill("서연");
  await expect(group(page, "2화")).toContainText("루비가 빠집니다");
  await button(page, "3곳 바꾸기").click();
  await expect(outcome(page)).toContainText("1개 챕터에서 3곳을 바꿨습니다.");
  const { doc } = await savedBody(author, chapterId);
  expect(doc).toEqual(
    chapterWith(
      [text("서", bold), text("연", italic), text("이 왔다.")],
      [text("서연이 왔다.")],
      [text("서연이 왔다.")],
    ),
  );
});

test("챕터 1,000개에서 진행을 보이며 바꾸고, 멈추거나 창을 닫아도 결과를 알린다", async ({
  page,
  author,
}) => {
  test.setTimeout(240_000);
  const { chapterIds } = await openBook(
    page,
    author,
    Array.from({ length: MANY }, (_, index) => ({
      title: `${index + 1}화`,
      doc: paragraphs(`${index + 1}번째 서윤`, "가나다라마바사아자차 ".repeat(20)),
    })),
  );
  await searchBook(page, "서윤");
  await expect(panel(page)).toContainText("1,000곳", { timeout: 20_000 });
  await expect(rows(panel(page))).toHaveCount(100);
  await replacement(page).fill("서연");
  await button(page, "1,000곳 바꾸기").click();
  await expect(outcome(page)).toContainText(/바꾸는 중 · 챕터 [\d,]+ \/ 1,000/u);
  await expect(outcome(page).getByRole("progressbar")).toBeVisible();
  await button(page, "멈추기").click();
  await expect(outcome(page)).toContainText("그 전에 멈췄습니다.");
  await expect(outcome(page)).toBeFocused();
  await expect(outcome(page)).toContainText(/개 챕터에서 [\d,]+곳을 바꿨습니다/u);

  // 남은 것을 마저 바꾸는 동안 창을 닫는다.
  await button(page, "닫기").click();
  await searchBook(page, "서윤");
  await replacement(page).fill("서연");
  await panel(page)
    .getByRole("button", { name: /[\d,]+곳 바꾸기/u })
    .click();
  await button(page, "닫기").click();
  const notice = page.getByRole("status").filter({ hasText: "바꿨습니다" });
  await expect(notice).toBeVisible({ timeout: 120_000 });
  await notice.getByRole("button", { name: "보기" }).click();
  await expect(outcome(page)).toContainText("바꿨습니다.");
  const bodies = await savedTexts(
    author,
    chapterIds.filter((_, index) => index % 50 === 0),
  );
  expect(bodies.every((body) => body.includes("서연") && !body.includes("서윤"))).toBe(true);
});

test("마우스 없이 범위를 고르고 몇 곳을 뺀 뒤 바꾼다", async ({ page, author, browserName }) => {
  const { chapterIds } = await openBook(page, author, SEOYUN);
  await manuscript(page).focus();
  await page.keyboard.press(browserName === "webkit" ? "Meta+KeyF" : "Control+KeyF");
  await page.keyboard.type("서윤");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("ArrowRight");
  await expect(wholeBook(page)).toBeChecked();
  await tabTo(page, replacement(page));
  await page.keyboard.type("서연");
  await tabTo(page, group(page, "2화 푸른 문").getByRole("checkbox").nth(2));
  await page.keyboard.press("Space");
  await tabTo(page, button(page, "6곳 바꾸기"));
  await page.keyboard.press("Enter");
  await expect(outcome(page)).toContainText("6곳을 바꿨습니다.");
  await tabTo(page, outcome(page).getByRole("button", { name: "되돌리기" }));
  await page.keyboard.press("Enter");
  await expect(outcome(page)).toContainText("되돌렸습니다.");
  expect((await savedTexts(author, chapterIds))[0]).toContain("서윤은");
});

test("폭 세 가지와 두 화면색에서 접근성 위반이 없고 가로로 밀리지 않는다", async ({
  page,
  author,
}) => {
  test.setTimeout(120_000);
  await openBook(page, author, [
    ...SEOYUN,
    { title: `서윤 ${"긴".repeat(60)}`, doc: paragraphs(`서윤${"가".repeat(200)}`) },
  ]);
  await searchBook(page, "서윤");
  await expect(panel(page)).toContainText("8곳");
  await expectSoundScreen(page);
  await replacement(page).fill("서연");
  await expect(button(page, "8곳 바꾸기")).toBeVisible();
  await expectSoundScreen(page);
  await button(page, "8곳 바꾸기").click();
  await expect(outcome(page)).toContainText("8곳을 바꿨습니다.");
  await expectAccessible(page);
});
