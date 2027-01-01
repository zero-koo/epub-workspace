import process from "node:process";
import { api, internal } from "@epub/backend/convex/_generated/api.js";
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ChapterDoc } from "@epub/chapter";
import { expect, type Locator, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import { failFunction } from "./support/failure.js";
import { seedImage } from "./support/images.js";
import { controlNetwork } from "./support/network.js";
import { type StackAddress, test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

type ChapterId = Id<"chapters">;
type Version = Doc<"chapterVersions">;

const DAY = 24 * 60 * 60 * 1000;

const windowOf = (page: Page): Locator => page.getByRole("dialog", { name: /^버전 기록/u });
const listOf = (page: Page): Locator => page.getByRole("listbox", { name: "버전 기록" });
const optionsOf = (page: Page): Locator => listOf(page).getByRole("option");
const oldTextOf = (page: Page): Locator => page.getByRole("region", { name: "고른 기록의 글" });
const manuscriptOf = (page: Page): Locator => page.getByRole("textbox", { name: "원고" });
const buttonOf = (page: Page, name: string): Locator =>
  page.getByRole("button", { name, exact: true });
/** 복원 버튼은 고른 글이 보인 뒤에 켜진다. */
async function pressButton(page: Page, name: string) {
  await expect(buttonOf(page, name)).toBeEnabled();
  await buttonOf(page, name).press("Enter");
}
const noticeOf = (page: Page): Locator => page.getByRole("status", { name: "알림" });

async function versionsOf({ convex }: Author, chapterId: ChapterId): Promise<Version[]> {
  const { page } = await convex.query(api.chapterOps.listVersions, {
    chapterId,
    paginationOpts: { numItems: 200, cursor: null },
  });
  return page;
}

async function textsOf(author: Author, chapterId: ChapterId): Promise<string[]> {
  const versions = await versionsOf(author, chapterId);
  return await Promise.all(
    versions.map(async ({ _id }) => {
      const { doc } = await author.convex.query(api.chapterOps.getVersionBody, { versionId: _id });
      return [...doc.matchAll(/"text":"(?<text>[^"]*)"/gu)]
        .map(({ groups }) => groups?.text)
        .join();
    }),
  );
}

async function save(
  { convex }: Author,
  chapterId: ChapterId,
  doc: ChapterDoc | string,
  options: { memo?: string } | null = null,
): Promise<void> {
  const edit = {
    chapterId,
    doc: JSON.stringify(typeof doc === "string" ? paragraphs(doc) : doc),
    baseVersion: await convex.query(api.chapters.currentVersion, { chapterId }),
  };
  const saved =
    options === null
      ? await convex.mutation(api.chapters.save, edit)
      : await convex.mutation(api.chapters.saveManual, { ...edit, ...options });
  expect(saved.stale).toBe(false);
}

/** 첫 챕터에 글을 차례로 저장한 책. */
async function seedVersions(author: Author, ...texts: string[]) {
  const { projectId, chapterIds } = await seedBook(author, {
    chapters: [{ title: "1화" }, { title: "2화" }],
  });
  const [chapterId, otherId] = chapterIds as [ChapterId, ChapterId];
  for (const text of texts) {
    // biome-ignore lint/performance/noAwaitInLoops: 저장한 순서가 기록의 순서다
    await save(author, chapterId, text);
  }
  return { projectId, chapterId, otherId };
}

async function openChapter(page: Page, projectId: Id<"projects">, chapterId: ChapterId) {
  await page.goto(`/books/${projectId}/chapters/${chapterId}`);
  await expect(manuscriptOf(page)).toBeVisible();
}

/** `End` 는 Mac 에서 커서를 옮기지 않는다. */
async function typeAtEnd(page: Page, text: string) {
  await manuscriptOf(page).press("ControlOrMeta+a");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type(text);
}

/** 저장 상태 메뉴에서 고른다. */
async function chooseFromSaveMenu(page: Page, item: string) {
  await page
    .getByRole("banner")
    .getByRole("button", { name: /^저장|^오프라인/u })
    .press("Enter");
  await page.getByRole("menuitem", { name: item }).press("Enter");
}

async function openHistory(page: Page) {
  await chooseFromSaveMenu(page, "버전 기록");
  await expect(optionsOf(page).first()).toBeVisible();
}

/** 화면에 나오지 않는 길로 문서를 고친다. 시각과 출처는 공개 함수로 정할 수 없다. */
async function patch(
  { convexUrl, adminKey }: StackAddress,
  table: "assets" | "chapterVersions",
  id: string,
  fields: object,
): Promise<void> {
  await adminOf({ convexUrl, adminKey }).mutation(
    makeFunctionReference<"mutation">("_system/frontend/patchDocumentsFields"),
    { table, ids: [id], fields, componentId: null },
  );
}

function adminOf({ convexUrl, adminKey }: StackAddress) {
  const admin = new ConvexHttpClient(convexUrl, { logger: false }) as ConvexHttpClient & {
    setAdminAuth: (key: string) => void;
    function: (ref: unknown, component: string | undefined, args: object) => Promise<unknown>;
  };
  admin.setAdminAuth(adminKey);
  return admin;
}

test("출처 넷의 라벨과 메모를 날짜로 묶어 보이고, 고르면 그 글을 읽기만 하게 보인다", async ({
  page,
  author,
  stack,
}) => {
  const { projectId, chapterId } = await seedVersions(author, "첫 글");
  await save(author, chapterId, "둘째 글", {});
  await save(author, chapterId, "셋째 글", { memo: "결말을 바꾸기 전" });
  await save(author, chapterId, "넷째 글");
  await save(author, chapterId, "지금 글");
  const [first, second] = (await versionsOf(author, chapterId)).slice(-2).reverse();
  if (first === undefined || second === undefined) {
    throw new Error("기록이 없다");
  }
  // 한국 시각으로 2025-12-26 09:05 와 2025-12-25 14:32
  await patch(stack, "chapterVersions", first._id, {
    source: "import",
    savedAt: Date.UTC(2025, 11, 25, 5, 32),
  });
  await patch(stack, "chapterVersions", second._id, {
    source: "pre-import-overwrite",
    savedAt: Date.UTC(2025, 11, 26, 0, 5),
  });

  await openChapter(page, projectId, chapterId);
  await openHistory(page);

  await expect(page.getByRole("dialog", { name: "버전 기록 · 1화" })).toBeVisible();
  await expect(optionsOf(page)).toHaveText([
    /^현재\d\d:\d\d · 자동 저장$/u,
    /^\d\d:\d\d자동 저장$/u,
    /^\d\d:\d\d직접 저장 · 메모결말을 바꾸기 전$/u,
    /^\d\d:\d\d직접 저장$/u,
    "09:05가져오기 전",
    "14:32가져온 첫 본문",
  ]);
  const days = listOf(page).getByRole("group");
  await expect(days).toHaveCount(3);
  await expect(days.nth(1)).toHaveAccessibleName(/^(?:2025년 )?12월 26일$/u);
  await expect(days.nth(2)).toHaveAccessibleName(/^(?:2025년 )?12월 25일$/u);

  // 열면 바로 앞의 기록이 골라져 있다.
  await expect(optionsOf(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(oldTextOf(page)).toContainText("넷째 글");
  await optionsOf(page).nth(2).dispatchEvent("click");
  await expect(oldTextOf(page)).toContainText("셋째 글");
  await expect(oldTextOf(page)).toContainText("결말을 바꾸기 전");
  await expect(oldTextOf(page).locator("[contenteditable=true], [role=textbox]")).toHaveCount(0);

  await optionsOf(page).first().dispatchEvent("click");
  await expect(oldTextOf(page)).toContainText("지금 글");
  await expect(buttonOf(page, "현재로 복원")).toBeDisabled();
  await expect(buttonOf(page, "새 챕터로 복원")).toBeDisabled();
});

test("현재로 복원하면 원고가 바뀌고, 저장하지 못했던 글까지 기록에 남는다", async ({
  context,
  page,
  author,
}) => {
  const network = await controlNetwork(context);
  const { projectId, chapterId } = await seedVersions(author, "옛 글", "지금 글");
  await openChapter(page, projectId, chapterId);
  await network.cut();
  await expect(page.getByRole("banner").getByRole("button", { name: /^오프라인/u })).toBeVisible();
  await typeAtEnd(page, " 더 쓴 글");
  // 끊긴 채 창을 열면 그 글은 되돌리기를 누를 때까지 저장되지 않은 채다.
  await chooseFromSaveMenu(page, "버전 기록");
  await expect(windowOf(page)).toBeVisible();
  await network.restore();
  await expect(optionsOf(page)).toHaveCount(3);
  expect((await textsOf(author, chapterId))[0]).toBe("지금 글");
  await expect(oldTextOf(page)).toContainText("옛 글");
  await pressButton(page, "현재로 복원");

  await expect(windowOf(page)).toHaveCount(0);
  await expect(manuscriptOf(page)).toHaveText("옛 글");
  await expect(noticeOf(page)).toContainText(
    /\d\d:\d\d의 글로 되돌렸습니다\. 되돌리기 전 글은 버전 기록에 있습니다\./u,
  );
  expect(await textsOf(author, chapterId)).toEqual([
    "옛 글",
    "지금 글 더 쓴 글",
    "지금 글",
    "옛 글",
    "",
  ]);
  const [restored, replaced] = await versionsOf(author, chapterId);
  expect([restored?.source, replaced?.source]).toEqual(["manual", "manual"]);

  // 되돌린 글에 이어서 쓴다. 자기 복원을 다른 곳의 저장으로 여기지 않는다.
  await typeAtEnd(page, " 이어서");
  await expect.poll(async () => (await textsOf(author, chapterId))[0]).toBe("옛 글 이어서");
});

test("새 챕터로 복원하면 책 끝에 생기고 원래 챕터는 그대로다", async ({ page, author }) => {
  const { projectId, chapterId, otherId } = await seedVersions(author, "옛 글", "지금 글");
  await openChapter(page, projectId, chapterId);
  await openHistory(page);
  await pressButton(page, "새 챕터로 복원");

  await expect(noticeOf(page)).toContainText("새 챕터로 꺼냈습니다.");
  await expect(manuscriptOf(page)).toHaveText("지금 글");
  const chapters = await author.convex.query(api.chapters.list, { projectId });
  expect(chapters.map(({ title }) => title)).toEqual(["1화", "2화", "1화"]);
  expect(chapters.slice(0, 2).map(({ _id }) => _id)).toEqual([chapterId, otherId]);
  expect((await textsOf(author, chapterId))[0]).toBe("지금 글");

  await noticeOf(page).getByRole("button", { name: "열기" }).press("Enter");
  await expect(page).toHaveURL(new RegExp(`${chapters[2]?._id}$`, "u"));
  await expect(manuscriptOf(page)).toHaveText("옛 글");
});

test("지워진 이미지는 자리에 적고, 되살리면 뺀 수를 알린다", async ({ page, author, stack }) => {
  const { projectId, chapterId } = await seedVersions(author);
  const [kept, ...gone] = await Promise.all(
    [0, 1, 2].map(async () => await seedImage(author, projectId)),
  );
  const image = (src: string | undefined, caption: string) =>
    ({
      type: "image",
      attrs: { src: src ?? "", alt: caption },
      content: [{ type: "text", text: caption }],
    }) as const;
  await save(author, chapterId, {
    type: "doc",
    content: [image(kept, "남은 그림"), image(gone[0], "강가"), image(gone[1], "언덕")],
  });
  await save(author, chapterId, { type: "doc", content: [image(kept, "남은 그림")] });
  await Promise.all(
    gone.map(async (id) => await patch(stack, "assets", id, { orphanedAt: Date.now() - 31 * DAY })),
  );
  await adminOf(stack).function(internal.cleanup.orphans.run, undefined, {});

  await openChapter(page, projectId, chapterId);
  await openHistory(page);
  await expect(oldTextOf(page).getByText("지워진 이미지")).toHaveCount(2);
  await expect(oldTextOf(page).getByRole("img", { name: "남은 그림" })).toHaveJSProperty(
    "naturalWidth",
    7,
  );
  await pressButton(page, "새 챕터로 복원");
  await expect(noticeOf(page)).toContainText(
    "새 챕터로 꺼냈습니다. 지워진 이미지 2장은 되살리지 못하고 캡션만 남겼습니다.",
  );

  await openHistory(page);
  await pressButton(page, "현재로 복원");
  await expect(noticeOf(page)).toContainText(
    "버전 기록에 있습니다. 지워진 이미지 2장은 되살리지 못하고 캡션만 남겼습니다.",
  );
  await expect(manuscriptOf(page).locator("p")).toHaveText(["강가", "언덕"]);
});

test("창을 연 동안 다른 탭이 저장하면 덮어쓰지 않고 알린다", async ({ page, author }) => {
  const { projectId, chapterId } = await seedVersions(author, "옛 글", "지금 글");
  await openChapter(page, projectId, chapterId);
  await openHistory(page);
  await expect(oldTextOf(page)).toContainText("옛 글");
  await save(author, chapterId, "다른 탭의 글");
  await pressButton(page, "현재로 복원");

  await expect(windowOf(page).getByRole("status")).toContainText(
    "다른 곳에서 바뀌었습니다. 목록을 새로 불러왔습니다.",
  );
  await expect(optionsOf(page)).toHaveCount(4);
  expect((await textsOf(author, chapterId))[0]).toBe("다른 탭의 글");
  // 보던 기록이 그대로 골라져 있어, 한 번 더 누르면 그 글로 되돌린다.
  await expect(oldTextOf(page)).toContainText("옛 글");
  await pressButton(page, "현재로 복원");
  await expect(manuscriptOf(page)).toHaveText("옛 글");
  expect((await textsOf(author, chapterId)).slice(0, 2)).toEqual(["옛 글", "다른 탭의 글"]);
});

test("기록을 남기면 메모와 함께 목록에 있고, 501자는 막는다", async ({ page, author }) => {
  const { projectId, chapterId } = await seedVersions(author, "지금 글");
  await openChapter(page, projectId, chapterId);
  await typeAtEnd(page, " 더");
  await chooseFromSaveMenu(page, "기록 남기기…");
  const dialog = page.getByRole("dialog", { name: "기록 남기기" });
  await expect(dialog).toContainText("직접 남긴 기록은 저절로 지워지지 않습니다.");
  const memo = dialog.getByRole("textbox", { name: "메모" });
  await memo.fill("가".repeat(501));
  await expect(dialog).toContainText("메모는 500자까지 쓸 수 있습니다.");
  await expect(dialog.getByRole("button", { name: "기록 남기기" })).toBeDisabled();
  await memo.fill("가".repeat(500));
  await expect(dialog.getByRole("button", { name: "기록 남기기" })).toBeEnabled();
  await dialog.getByRole("button", { name: "기록 남기기" }).press("Enter");
  await expect(noticeOf(page)).toContainText("기록을 남겼습니다.");
  await expect(dialog).toHaveCount(0);
  expect((await versionsOf(author, chapterId))[0]).toMatchObject({
    source: "manual",
    memo: "가".repeat(500),
  });
  expect((await textsOf(author, chapterId))[0]).toBe("지금 글 더");

  // 자기 기록을 다른 곳의 저장으로 여기지 않고 이어서 쓴다.
  await typeAtEnd(page, " 이어서");
  await expect.poll(async () => (await textsOf(author, chapterId))[0]).toBe("지금 글 더 이어서");

  await openHistory(page);
  await buttonOf(page, "기록 남기기…").press("Enter");
  await memo.fill("창에서 남김");
  await dialog.getByRole("button", { name: "기록 남기기" }).press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(windowOf(page).getByRole("status")).toContainText("기록을 남겼습니다.");
  await expect(optionsOf(page).first()).toContainText("창에서 남김");
  await optionsOf(page).nth(1).dispatchEvent("click");
  await pressButton(page, "현재로 복원");
  await expect(manuscriptOf(page)).toHaveText("지금 글 더 이어서");
});

test("기록 120개가 50개씩 온다", async ({ page, author }) => {
  const { projectId, chapterId } = await seedVersions(
    author,
    ...Array.from({ length: 119 }, (_, index) => `글 ${index + 2}`),
  );
  await openChapter(page, projectId, chapterId);
  await openHistory(page);
  await expect(optionsOf(page)).toHaveCount(50);
  await optionsOf(page).last().scrollIntoViewIfNeeded();
  await expect(optionsOf(page)).toHaveCount(100);
  // 키로 끝까지 가도 더 받는다.
  await listOf(page).press("End");
  await expect(optionsOf(page)).toHaveCount(120);
  await listOf(page).press("End");
  await expect(optionsOf(page).last()).toHaveAttribute("aria-selected", "true");
  await listOf(page).press("ArrowUp");
  await expect(oldTextOf(page)).toContainText("글 2");
});

test("이전 기록이 없으면 그렇게 적는다", async ({ page, author }) => {
  const { projectId, chapterId } = await seedVersions(author);
  await openChapter(page, projectId, chapterId);
  await openHistory(page);
  await expect(optionsOf(page)).toHaveCount(1);
  await expect(windowOf(page)).toContainText("아직 이전 기록이 없습니다.");
  await expect(buttonOf(page, "현재로 복원")).toBeDisabled();
});

const switchOf = (page: Page): Locator =>
  page.getByRole("switch", { name: "지금 글과 달라진 곳 보기" });
/** 본문을 받는 동안에는 본문 자리에도 상태가 있다. */
const countOf = (page: Page): Locator => windowOf(page).getByRole("status").last();
async function compareWithNow(page: Page) {
  await switchOf(page).press("Enter");
  await expect(switchOf(page)).toBeChecked();
}

/** 오너가 확인한 시안의 글. */
const DRAFT = paragraphs(
  "비가 그친 골목에 가로등이 모두 켜졌다.",
  "서윤은 우산을 접고 오래된 문 앞에 섰다. 문패는 떨어지고 없었다.",
  "“늦었네, 서윤아.”",
  "문 너머에서 들려온 목소리는 그대로였다.",
);
const REVISED = paragraphs(
  "비가 그친 골목에 가로등이 하나씩 켜졌다.",
  "서윤은 우산을 접고 오래된 문 앞에 섰다. 문패의 글자는 반쯤 지워져 있었지만, 손끝으로 더듬으면 아직 읽을 수 있었다.",
  "“늦었네, 서윤아.”",
  "문 너머에서 들려온 목소리는 칠 년 전 그대로였다.",
);

test("스위치를 켜면 지금 글과 다른 곳과 그 수가 보이고, 기록을 바꿔도 켜져 있으며, 그 글로 되돌린다", async ({
  page,
  author,
}) => {
  const { projectId, chapterId } = await seedVersions(author);
  await save(author, chapterId, DRAFT, { memo: "퇴고 전" });
  await save(author, chapterId, REVISED);
  await save(author, chapterId, REVISED, { memo: "퇴고 뒤" });
  await openChapter(page, projectId, chapterId);
  await openHistory(page);
  await optionsOf(page).nth(2).dispatchEvent("click");
  await expect(oldTextOf(page)).toContainText("모두 켜졌다");
  await expect(oldTextOf(page).locator("del, ins")).toHaveCount(0);

  await compareWithNow(page);
  await expect(countOf(page)).toHaveText("3곳");
  await expect(oldTextOf(page).locator("del")).toHaveText(["모두", "문패는 떨어지고 없었다"]);
  await expect(oldTextOf(page).locator("ins")).toHaveText([
    "하나씩",
    "문패의 글자는 반쯤 지워져 있었지만, 손끝으로 더듬으면 아직 읽을 수 있었다",
    "칠 년 전 ",
  ]);
  await expect(windowOf(page)).toContainText("빨간 줄 그때 있던 글");
  await expect(windowOf(page)).toContainText("초록 지금 새로 생긴 글");
  // 색을 못 보아도 줄로 구별한다.
  await expect(oldTextOf(page).locator("del").first()).toHaveCSS(
    "text-decoration-line",
    "line-through",
  );
  await expect(oldTextOf(page).locator("ins").first()).toHaveCSS(
    "text-decoration-line",
    "underline",
  );
  // `<del>` 과 `<ins>` 를 읽지 않는 화면 낭독기도 앞뒤의 말로 구별한다.
  await expect(oldTextOf(page)).toMatchAriaSnapshot(`
    - paragraph:
      - text: 비가 그친 골목에 가로등이
      - deletion: "그때 글: 모두 그때 글 끝."
      - insertion: "지금 새 글: 하나씩 지금 새 글 끝."
      - text: 켜졌다.
  `);

  // 글이 지금과 같은 기록
  await listOf(page).press("ArrowUp");
  await expect(countOf(page)).toHaveText("지금 글과 다른 곳이 없습니다.");
  await expect(oldTextOf(page).locator("del, ins")).toHaveCount(0);
  await expect(oldTextOf(page)).toContainText("칠 년 전");
  await listOf(page).press("ArrowUp");
  await expect(countOf(page)).toHaveText("지금 글입니다. 앞의 기록을 고르면 달라진 곳이 보입니다.");
  await expect(buttonOf(page, "현재로 복원")).toBeDisabled();
  await expect(switchOf(page)).toBeChecked();

  // 비어 있던 첫 기록
  await listOf(page).press("End");
  await expect(countOf(page)).toHaveText("1곳");
  await listOf(page).press("ArrowUp");
  await expect(countOf(page)).toHaveText("3곳");
  await pressButton(page, "현재로 복원");
  await expect(manuscriptOf(page).locator("p")).toHaveText([
    "비가 그친 골목에 가로등이 모두 켜졌다.",
    "서윤은 우산을 접고 오래된 문 앞에 섰다. 문패는 떨어지고 없었다.",
    "“늦었네, 서윤아.”",
    "문 너머에서 들려온 목소리는 그대로였다.",
  ]);
});

test("서식, 이미지, 각주만 바뀐 곳도 보이고, 지워진 이미지는 자리에 적는다", async ({
  page,
  author,
  stack,
}) => {
  const { projectId, chapterId } = await seedVersions(author);
  const [gone, kept] = await Promise.all([
    seedImage(author, projectId),
    seedImage(author, projectId),
  ]);
  const written = (src: string, isBold: boolean, footnote: string): ChapterDoc => ({
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "그는 " },
          { type: "text", text: "오래된", ...(isBold ? { marks: [{ type: "bold" }] } : {}) },
          { type: "text", text: " 문을 열었다." },
          { type: "text", text: "1", marks: [{ type: "footnote", attrs: { id: "n" } }] },
        ],
      },
      { type: "image", attrs: { src, alt: "문" }, content: [{ type: "text", text: "낡은 문" }] },
      {
        type: "footnote_block",
        attrs: { id: "n" },
        content: [{ type: "paragraph", content: [{ type: "text", text: footnote }] }],
      },
    ],
  });
  await save(author, chapterId, written(gone, false, "북쪽 문이다."));
  await save(author, chapterId, written(kept, true, "남쪽 문이다."));
  await patch(stack, "assets", gone, { orphanedAt: Date.now() - 31 * DAY });
  await adminOf(stack).function(internal.cleanup.orphans.run, undefined, {});

  await openChapter(page, projectId, chapterId);
  await openHistory(page);
  await compareWithNow(page);
  await expect(countOf(page)).toHaveText("3곳");
  await expect(oldTextOf(page).locator(".restyled")).toHaveText("오래된굵게 넣음");
  await expect(windowOf(page)).toContainText("점선 서식이 바뀐 글");
  await expect(oldTextOf(page).locator("del").first()).toContainText("뺀 이미지지워진 이미지");
  await expect(oldTextOf(page).locator("ins").first()).toContainText("새 이미지");
  await expect(oldTextOf(page).locator("ins").getByRole("img", { name: "문" })).toHaveJSProperty(
    "naturalWidth",
    7,
  );
  await expect(oldTextOf(page).locator("aside")).toHaveText("북쪽남쪽 문이다.");
  await atEachWidth(page, async () => await expectAccessible(page));
});

/** 화면이 멈춘 가장 긴 시간. 견주는 동안과 다 그린 뒤까지 잰다. */
async function longestFreeze(page: Page, act: () => Promise<void>): Promise<number> {
  await page.evaluate(() => {
    const seen = { last: performance.now(), longest: 0 };
    Object.assign(globalThis, { seen });
    const beat = () => {
      const now = performance.now();
      seen.longest = Math.max(seen.longest, now - seen.last);
      seen.last = now;
      setTimeout(beat);
    };
    beat();
  });
  await act();
  return await page.evaluate(
    () => (globalThis as unknown as { seen: { longest: number } }).seen.longest,
  );
}

test("25만 자 챕터를 모두 고쳤어도 견주는 동안 창이 멈추지 않는다", async ({ page, author }) => {
  test.setTimeout(90_000);
  const sentence = "비가 그친 골목에 가로등이 하나씩 켜졌다. ";
  const [first = "", ...rest] = Array.from(
    { length: 4700 },
    (_, at) => `${sentence.repeat(2)}${at}`,
  );
  const change = (line: string) => line.replaceAll("가로등", "네온등");
  const { projectId, chapterId } = await seedVersions(author);
  await save(author, chapterId, paragraphs(first, ...rest));
  await save(author, chapterId, paragraphs(change(first), ...rest.map(change)));
  await openChapter(page, projectId, chapterId);
  await openHistory(page);
  await expect(oldTextOf(page)).toContainText("4699");
  const freeze = await longestFreeze(page, async () => {
    await compareWithNow(page);
    await expect(countOf(page)).toHaveText("9,400곳", { timeout: 30_000 });
    await expect(oldTextOf(page).locator("ins").last()).toHaveText("네온등이");
  });
  expect(freeze).toBeLessThan(1000);
});

test("18만 자가 한 문단이어도 견주고 복원할 수 있다", async ({ page, author }) => {
  test.setTimeout(90_000);
  const long = "비가 그친 골목에 가로등이 켜졌다. ".repeat(9000);
  const { projectId, chapterId } = await seedVersions(author);
  await save(author, chapterId, paragraphs(long));
  await save(author, chapterId, paragraphs(`${long}끝.`));
  await page.goto(`/books/${projectId}/chapters/${chapterId}`);
  // 이만큼 긴 문단은 편집기가 여는 데만 몇 초가 걸린다.
  await expect(manuscriptOf(page)).toBeVisible({ timeout: 30_000 });
  await openHistory(page);
  await compareWithNow(page);
  await expect(countOf(page)).toHaveText("1곳", { timeout: 30_000 });
  await expect(oldTextOf(page).locator("ins")).toHaveText("끝.");
  await expect(buttonOf(page, "현재로 복원")).toBeEnabled();
});

test("두 창이 두 화면색과 폭 세 가지에서 접근성 위반이 없고 가로로 밀리지 않는다", async ({
  page,
  author,
}) => {
  test.setTimeout(90_000);
  const { projectId, chapterId } = await seedVersions(author, "가".repeat(2000), "지금 글");
  await save(author, chapterId, "더 새 글", { memo: "띄어쓰기없이아주긴메모".repeat(10) });
  await openChapter(page, projectId, chapterId);
  await openHistory(page);
  await listOf(page).press("End");
  await listOf(page).press("ArrowUp");
  await expect(oldTextOf(page)).toContainText("가가가");
  // 글이 보이면 복원 버튼이 서서히 켜진다. 흐린 동안의 색은 재지 않는다.
  await expect(buttonOf(page, "현재로 복원")).toBeEnabled();
  await expect(buttonOf(page, "현재로 복원")).toHaveCSS("opacity", "1");
  const look = async () => {
    await expectAccessible(page);
    expect(
      await page.evaluate(() => {
        const { scrollWidth, clientWidth } = document.documentElement;
        const inner = [...document.querySelectorAll("[role=dialog], [role=dialog] *")].filter(
          (element) =>
            element.scrollWidth > element.clientWidth &&
            ["auto", "scroll"].includes(getComputedStyle(element).overflowX),
        );
        return [scrollWidth <= clientWidth, inner.length];
      }),
    ).toEqual([true, 0]);
  };
  await atEachWidth(page, look);
  await compareWithNow(page);
  await expect(countOf(page)).toHaveText("1곳");
  await expect(buttonOf(page, "현재로 복원")).toBeEnabled();
  await expect(buttonOf(page, "현재로 복원")).toHaveCSS("opacity", "1");
  await atEachWidth(page, look);
  await buttonOf(page, "기록 남기기…").press("Enter");
  await expect(page.getByRole("dialog", { name: "기록 남기기" })).toBeVisible();
  await atEachWidth(page, look);
});

test("챕터 목록을 받지 못해도 버전 기록이 열리고, 닫으면 이어서 쓴다", async ({ page, author }) => {
  await failFunction(page, "chapters:list");
  const { projectId, chapterId } = await seedVersions(author, "옛 글", "지금 글");
  await openChapter(page, projectId, chapterId);
  await openHistory(page);
  await expect(windowOf(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(windowOf(page)).toBeHidden();
  await typeAtEnd(page, " more");
  await expect.poll(async () => (await textsOf(author, chapterId))[0]).toBe("지금 글 more");
});

test("마우스 없이 기록을 남기고, 고르고, 되돌린다", async ({ page, author, browserName }) => {
  // Mac 의 Safari 는 Option 을 함께 눌러야 버튼으로 간다.
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  const tabTo = async (target: Locator) =>
    await expect(async () => {
      await page.keyboard.press(tab);
      await expect(target).toBeFocused({ timeout: 50 });
    }).toPass({ intervals: [0] });
  const { projectId, chapterId } = await seedVersions(author, "옛 글", "지금 글");
  await openChapter(page, projectId, chapterId);
  const status = page.getByRole("banner").getByRole("button", { name: /^저장됨/u });
  await tabTo(status);
  await page.keyboard.press("Enter");
  // 메뉴가 보인 다음에 초점이 들어온다. 그 전에 누른 키는 메뉴로 가지 않는다.
  await expect(page.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("menuitem", { name: "버전 기록" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(optionsOf(page)).toHaveCount(3);

  await tabTo(buttonOf(page, "기록 남기기…"));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "메모" })).toBeFocused();
  await page.keyboard.type("memo");
  await tabTo(buttonOf(page, "기록 남기기"));
  await page.keyboard.press("Enter");
  await expect(optionsOf(page).first()).toContainText("memo");
  await expect(buttonOf(page, "기록 남기기…")).toBeFocused();

  await tabTo(listOf(page));
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowUp");
  await expect(oldTextOf(page)).toContainText("옛 글");
  await expect(buttonOf(page, "현재로 복원")).toBeEnabled();
  await tabTo(oldTextOf(page));
  await tabTo(buttonOf(page, "현재로 복원"));
  await page.keyboard.press("Enter");
  await expect(manuscriptOf(page)).toHaveText("옛 글");
  // 연 버튼으로 돌아온다.
  await expect(status).toBeFocused();
});
