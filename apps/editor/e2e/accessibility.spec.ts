/**
 * 모든 주소와 모든 창의 WCAG 2.1 AA 게이트(docs/ARCHITECTURE.md §12.1). 밝은 화면과 어두운 화면을 모두 본다.
 *
 * 창이나 메뉴를 새로 만들면 `WINDOWS` 에 한 줄을 더한다. 빈 화면, 실패, 좁은 폭 같은 상태는 화면마다의 파일이 본다.
 */

import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { api } from "@epub/backend/convex/_generated/api.js";
import { expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import { dragOver } from "./support/dropFile.js";
import { seedImage } from "./support/images.js";
import { controlNetwork } from "./support/network.js";
import { connectPreview, startPreviewSite } from "./support/previewSite.js";
import { test } from "./support/test.js";
import { closeWhileWriting } from "./support/unsaved.js";

const SCREENS = join(import.meta.dirname, "../../../docs/SCREENS.md");
const ROUTES = join(import.meta.dirname, "../src/routes");
const BOOK = join(import.meta.dirname, "../../../fixtures/synthetic/crlf-mixed.epub");
const NARROW = { width: 320, height: 800 };

/** 심은 것. 주소의 빈자리를 채운다. */
interface Seeded {
  projectId: string;
  chapterId: string;
  importId: string;
}

/** 제목, 표지, 이미지, 초안이 있는 책과 끝난 가져오기, 휴지통의 책, 상용구 하나. */
async function seed(author: Author): Promise<Seeded> {
  const { convex } = author;
  const { projectId, chapterIds } = await seedBook(author, {
    title: "봄밤",
    chapters: [{ title: "1화" }, { title: "2화", doc: paragraphs("둘째 화") }],
  });
  const [chapterId, draftId] = [chapterIds[0]!, chapterIds[1]!];
  const [src, coverAssetId] = await Promise.all([
    seedImage(author, projectId),
    seedImage(author, projectId, { kind: "cover" }),
  ]);
  const { content } = paragraphs("무림의 고수", "다음 문단");
  await convex.mutation(api.chapters.save, {
    chapterId,
    doc: JSON.stringify({
      type: "doc",
      content: [...content, { type: "image", attrs: { src, alt: "" } }, { type: "paragraph" }],
    }),
    baseVersion: 1,
  });
  await convex.mutation(api.projects.save, { projectId, coverAssetId });
  await convex.mutation(api.chapters.setDraft, { chapterId: draftId, isDraft: true });
  await convex.mutation(api.clips.create, {
    name: "작가의 말",
    doc: JSON.stringify(paragraphs("오늘도 읽어 주셔서 고맙습니다.")),
  });
  const { projectId: trashed } = await seedBook(author, { title: "버린 책" });
  await convex.mutation(api.trash.move, { projectId: trashed });
  return { projectId, chapterId, importId: await seedImport(author) };
}

async function seedImport({ convex }: Author): Promise<string> {
  const bytes = await readFile(BOOK);
  const { importId, uploadUrl } = await convex.action(api.imports.requestUpload, {
    byteSize: bytes.length,
    requestKey: crypto.randomUUID(),
  });
  await fetch(uploadUrl ?? "", { method: "PUT", body: Uint8Array.from(bytes) });
  await convex.action(api.imports.begin, { importId });
  await expect
    .poll(async () => (await convex.query(api.imports.get, { importId })).progress, {
      timeout: 30_000,
    })
    .toMatchObject({ status: "done" });
  return importId;
}

const button = (within: Locator | Page, name: RegExp | string) =>
  within.getByRole("button", { name, exact: true });
const press = async (within: Locator | Page, name: RegExp | string) =>
  await button(within, name).press("Enter");
const choose = async (page: Page, name: RegExp | string) =>
  await page.getByRole("menuitem", { name }).press("Enter");

const banner = (page: Page) => page.getByRole("banner");
const manuscript = (page: Page) => page.getByRole("textbox", { name: "원고" });
const chapterRow = (page: Page) =>
  page.getByRole("navigation", { name: "챕터", exact: true }).getByRole("listitem").first();
const dialog = (page: Page, name: RegExp | string) =>
  page.getByRole("dialog", { name, exact: true });
const question = (page: Page, name: RegExp | string) => page.getByRole("alertdialog", { name });
const menuWith = (page: Page, item: RegExp | string) => page.getByRole("menuitem", { name: item });

/** 첫 문단의 앞 두 글자를 고른다. */
async function selectText(page: Page): Promise<void> {
  await manuscript(page).focus();
  await manuscript(page).evaluate((element) => {
    const text = element.querySelector("p")?.firstChild;
    if (text) {
      getSelection()?.setBaseAndExtent(text, 0, text, 2);
    }
  });
  await expect(page.getByRole("toolbar", { name: "고른 글의 서식" })).toBeVisible();
}

/** docs/SCREENS.md §1 의 주소와, 다 그려졌을 때 보이는 것. */
const ADDRESSES: Record<string, (page: Page) => Locator> = {
  "/login": (page) => button(page, "Google로 계속하기"),
  "/": (page) => page.getByRole("main").getByRole("link", { name: "봄밤" }),
  "/trash": (page) => button(page, /영구 삭제/u),
  "/imports/$importId": (page) => page.getByRole("link", { name: "편집기에서 열기" }),
  "/books/$projectId": manuscript,
  "/books/$projectId/chapters/$chapterId": manuscript,
};

const addressOf = (route: string, { projectId, chapterId, importId }: Seeded) =>
  route
    .replace("$projectId", projectId)
    .replace("$chapterId", chapterId)
    .replace("$importId", importId);

let site: ReturnType<typeof startPreviewSite> | undefined;

test.afterAll(async () => {
  await (await site)?.close();
});

/** 진짜 미리보기 사이트를 이어 준다. */
async function connectSite(page: Page): Promise<void> {
  site ??= startPreviewSite(
    resolve(import.meta.dirname, "../../.."),
    test.info().outputPath("preview"),
  );
  await connectPreview(page, (await site).origin);
}

async function openPreview(page: Page): Promise<void> {
  await connectSite(page);
  await press(banner(page), "미리보기");
}

/** 틀 안에 그려진 원고. 사이트가 뜨기 전이나 실패한 뒤에는 없다. */
const drawnPreview = (page: Page) =>
  page.frameLocator('iframe[title="미리보기"]').getByText("무림의 고수");

interface Surface {
  name: string;
  open: (page: Page) => Promise<void>;
  /** 열린 것. */
  shown: (page: Page) => Locator;
}

const LIBRARY = "/";
const WRITING = "/books/$projectId/chapters/$chapterId";

/** 주소마다 그 위에 열리는 창과 메뉴. */
const WINDOWS: Record<string, Surface[]> = {
  [LIBRARY]: [
    {
      name: "새 책",
      open: async (page) => await press(banner(page), "새 책"),
      shown: (page) => dialog(page, "새 책"),
    },
    {
      name: "언어 목록",
      open: async (page) => {
        await press(banner(page), "새 책");
        await page.getByRole("combobox", { name: "언어" }).press("Enter");
      },
      shown: (page) => page.getByRole("option", { name: "일본어" }),
    },
    {
      name: "버릴지 묻는 창",
      open: async (page) => {
        await press(banner(page), "새 책");
        await page.getByLabel("제목").fill("쓰다 만 제목");
        await page.keyboard.press("Escape");
      },
      shown: (page) => question(page, "저장하지 않은 내용이 있습니다."),
    },
    {
      name: "계정 메뉴",
      open: async (page) => await press(banner(page), "계정"),
      shown: (page) => menuWith(page, "로그아웃"),
    },
    {
      name: "단축키",
      open: async (page) => {
        await press(banner(page), "계정");
        await choose(page, "단축키");
      },
      shown: (page) => dialog(page, "단축키"),
    },
    {
      name: "책의 메뉴",
      open: async (page) =>
        await press(page.getByRole("listitem").filter({ hasText: "봄밤" }), "더 보기"),
      shown: (page) => menuWith(page, "휴지통으로 옮기기"),
    },
    {
      name: "책 정보",
      open: async (page) => {
        await press(page.getByRole("listitem").filter({ hasText: "봄밤" }), "더 보기");
        await choose(page, "책 정보");
      },
      shown: (page) => dialog(page, "책 정보").getByRole("textbox", { name: "제목" }),
    },
    {
      name: "파일을 끄는 동안의 안내",
      open: async (page) => {
        await dragOver(page, { name: "a.epub", bytes: new Uint8Array(1) });
      },
      shown: (page) => page.getByText("여기에 놓으면 새 책으로 가져옵니다"),
    },
    {
      name: "가져오기 진행 창",
      open: async () => undefined,
      shown: (page) =>
        page.getByRole("region", { name: "가져오기" }).getByRole("link", { name: "보고서 보기" }),
    },
    {
      name: "옮긴 뒤의 알림",
      open: async (page) => {
        await press(page.getByRole("listitem").filter({ hasText: "봄밤" }), "더 보기");
        await choose(page, "휴지통으로 옮기기");
      },
      shown: (page) => button(page, "되돌리기"),
    },
  ],
  "/trash": [
    {
      name: "영구 삭제를 묻는 창",
      open: async (page) => await press(page, /영구 삭제/u),
      shown: (page) => question(page, /영구히 지울까요/u),
    },
  ],
  "/imports/$importId": [
    {
      name: "펼친 경고",
      open: async (page) => await press(page, /문단으로 바꾼 구조/u),
      shown: (page) => page.getByRole("main").getByRole("listitem").getByRole("link"),
    },
  ],
  [WRITING]: [
    {
      name: "미리보기",
      open: openPreview,
      shown: drawnPreview,
    },
    {
      name: "책 정보",
      open: async (page) => await press(banner(page), "책 정보"),
      shown: (page) => dialog(page, "책 정보").getByRole("textbox", { name: "제목" }),
    },
    {
      name: "책 스타일",
      open: async (page) => {
        await connectSite(page);
        await press(banner(page), "책 스타일");
      },
      shown: drawnPreview,
    },
    {
      name: "내보내기",
      open: async (page) => await press(banner(page), "내보내기"),
      shown: (page) => dialog(page, "내보내기").getByText("아직 내보낸 파일이 없습니다."),
    },
    {
      name: "저장 상태 메뉴",
      open: async (page) => await press(banner(page), /^저장됨/u),
      shown: (page) => menuWith(page, "버전 기록"),
    },
    {
      name: "버전 기록",
      open: async (page) => {
        await press(banner(page), /^저장됨/u);
        await choose(page, "버전 기록");
      },
      shown: (page) =>
        dialog(page, /^버전 기록/u)
          .getByRole("option")
          .first(),
    },
    {
      name: "기록 남기기",
      open: async (page) => {
        await press(banner(page), /^저장됨/u);
        await choose(page, /기록 남기기/u);
      },
      shown: (page) => dialog(page, "기록 남기기"),
    },
    {
      name: "이미지",
      open: async (page) => await press(page, "이미지"),
      shown: (page) => dialog(page, "이미지").getByRole("listitem").first(),
    },
    {
      name: "찾기와 바꾸기",
      open: async (page) => {
        await press(page, "검색");
        await page.getByRole("textbox", { name: "찾는 말" }).fill("화");
      },
      shown: (page) => page.getByRole("region", { name: "챕터 제목" }).getByRole("link").first(),
    },
    {
      name: "상용구",
      open: async (page) => await press(page, "상용구"),
      shown: (page) => button(page, /^작가의 말 오늘도/u),
    },
    {
      name: "상용구의 메뉴",
      open: async (page) => {
        await press(page, "상용구");
        await press(page, "작가의 말 더 보기");
      },
      shown: (page) => menuWith(page, "고른 글로 바꾸기"),
    },
    {
      name: "상용구로 저장",
      open: async (page) => {
        await selectText(page);
        await press(page, "상용구");
        await press(page, "고른 글을 상용구로 저장");
      },
      shown: (page) => dialog(page, "상용구로 저장"),
    },
    {
      name: "상용구를 지울지 묻는 창",
      open: async (page) => {
        await press(page, "상용구");
        await press(page, "작가의 말 더 보기");
        await choose(page, "지우기");
      },
      shown: (page) => question(page, /지울까요/u),
    },
    {
      name: "상용구를 저장하지 못한 까닭",
      open: async (page) => {
        await press(page, "상용구");
        await press(page, "고른 글을 상용구로 저장");
      },
      shown: (page) => page.getByText("글을 먼저 골라 주세요"),
    },
    {
      name: "통계",
      open: async (page) => await press(page, "통계"),
      shown: (page) => page.getByRole("region", { name: "통계" }),
    },
    {
      name: "원고 글꼴 메뉴",
      open: async (page) => await press(page, /^원고 글꼴/u),
      shown: (page) => page.getByRole("menuitemradio", { name: "명조" }),
    },
    {
      name: "단축키",
      open: async (page) => await press(page, "단축키"),
      shown: (page) => dialog(page, "단축키"),
    },
    {
      name: "챕터의 메뉴",
      open: async (page) => await press(chapterRow(page), "더 보기"),
      shown: (page) => menuWith(page, "지우기"),
    },
    {
      name: "챕터의 이름 바꾸기",
      open: async (page) => {
        await press(chapterRow(page), "더 보기");
        await choose(page, /^이름 바꾸기/u);
      },
      shown: (page) => dialog(page, "이름 바꾸기"),
    },
    {
      name: "챕터를 지울지 묻는 창",
      open: async (page) => {
        await press(chapterRow(page), "더 보기");
        await choose(page, "지우기");
      },
      shown: (page) => question(page, /지울까요/u),
    },
    {
      name: "고른 글의 메뉴",
      open: selectText,
      shown: (page) => page.getByRole("toolbar", { name: "고른 글의 서식" }),
    },
    {
      name: "문단 종류 메뉴",
      open: async (page) => {
        await selectText(page);
        await page.keyboard.press("Alt+F10");
        await page.keyboard.press("Enter");
      },
      shown: (page) => page.getByRole("menuitemradio", { name: "본문" }),
    },
    {
      name: "정렬 메뉴",
      open: async (page) => {
        await selectText(page);
        await page.keyboard.press("Alt+F10");
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("Enter");
      },
      shown: (page) => page.getByRole("menuitemradio", { name: "가운데" }),
    },
    {
      name: "루비 칸",
      open: async (page) => {
        await selectText(page);
        await press(page, "루비");
      },
      shown: (page) => page.getByRole("textbox", { name: /^읽기/u }),
    },
    {
      name: "넣기 메뉴",
      open: async (page) => {
        await manuscript(page).focus();
        await manuscript(page).evaluate((element) =>
          getSelection()?.collapse(element.lastElementChild, 0),
        );
        await expect(button(page, "넣기")).toBeVisible();
        await page.keyboard.press("Alt+F10");
        await page.keyboard.press("Enter");
      },
      shown: (page) => menuWith(page, "장면 전환"),
    },
    {
      name: "이미지 메뉴",
      open: async (page) => {
        // 이미지 설명이 비어 있어 `img` 역할이 없다.
        const image = manuscript(page).locator("figure img");
        await expect(image).toBeVisible();
        await image.click();
      },
      shown: (page) => page.getByRole("textbox", { name: "이미지 설명" }),
    },
  ],
};

/** 320px 에서만 있는 것(docs/SCREENS.md §3.6). */
const NARROW_WINDOWS: Surface[] = [
  {
    name: "챕터 서랍",
    open: async (page) => await press(banner(page), "챕터"),
    shown: (page) => dialog(page, "챕터").getByRole("listitem").first(),
  },
  {
    name: "더 보기 메뉴",
    open: async (page) => await press(banner(page), "더 보기"),
    shown: (page) => menuWith(page, "책 정보"),
  },
  {
    name: "책 스타일",
    open: async (page) => {
      await connectSite(page);
      await press(banner(page), "더 보기");
      await choose(page, "책 스타일");
    },
    shown: drawnPreview,
  },
  {
    name: "화면을 채운 미리보기",
    open: openPreview,
    shown: drawnPreview,
  },
];

test("표가 docs/SCREENS.md §1 과 실제 주소를 모두 담는다", async () => {
  const [, table = ""] = (await readFile(SCREENS, "utf8")).split("## 1. 화면과 주소");
  const documented = [
    ...table.split("\n## ")[0]!.matchAll(/^\| [^|]+ \| `(?<address>[^`]+)` \|/gmu),
  ];
  expect(new Set(documented.map(({ groups }) => groups?.address))).toEqual(
    new Set(Object.keys(ADDRESSES)),
  );
  // 운영 빌드에 없는 부품 모음과, 모든 화면을 감싸는 `__root` 는 주소가 아니다.
  const files = (await readdir(ROUTES)).filter((file) => !/^(?:__root|dev\.)/u.test(file));
  expect(files).toHaveLength(Object.keys(ADDRESSES).length);
});

async function openAddress(page: Page, route: string, seeded: Seeded): Promise<void> {
  await page.goto(addressOf(route, seeded));
  await expect(ADDRESSES[route]!(page)).toBeVisible();
}

test.describe("로그인하지 않은 화면", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("/login 에 접근성 위반이 없다", async ({ page }) => {
    await page.goto("/login");
    await expect(ADDRESSES["/login"]!(page)).toBeVisible();
    await expectAccessible(page);
  });
});

for (const route of Object.keys(ADDRESSES).filter((address) => address !== "/login")) {
  test(`${route} 에 접근성 위반이 없다`, async ({ page, author }) => {
    await openAddress(page, route, await seed(author));
    await expectAccessible(page);
  });
}

for (const [route, surfaces] of Object.entries(WINDOWS)) {
  for (const { name, open, shown } of surfaces) {
    test(`${route} 의 「${name}」에 접근성 위반이 없다`, async ({ page, author }) => {
      await openAddress(page, route, await seed(author));
      await open(page);
      await expect(shown(page)).toBeVisible();
      await expectAccessible(page);
    });
  }
}

for (const { name, open, shown } of NARROW_WINDOWS) {
  test(`폭 320px 의 「${name}」에 접근성 위반이 없다`, async ({ page, author }) => {
    await page.setViewportSize(NARROW);
    await openAddress(page, WRITING, await seed(author));
    await open(page);
    await expect(shown(page)).toBeVisible();
    await expectAccessible(page);
  });
}

test("저장하지 못한 글이 있을 때의 배너와 창에 접근성 위반이 없다", async ({
  page,
  context,
  author,
}) => {
  const network = await controlNetwork(context);
  const seeded = await seed(author);
  const address = addressOf(WRITING, seeded);
  await closeWhileWriting(context, network, { address, text: "잃을 뻔한 글. " });

  await openAddress(page, WRITING, seeded);
  await expect(button(page, "되살리기")).toBeVisible();
  await expectAccessible(page);

  await openAddress(page, LIBRARY, seeded);
  await press(page, "보기");
  await expect(dialog(page, "저장하지 못한 글")).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await press(banner(page), "계정");
  await choose(page, "로그아웃");
  await expect(question(page, "저장하지 못한 글이 이 기기에 있습니다.")).toBeVisible();
  await expectAccessible(page);
});
