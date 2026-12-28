import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ChapterDoc } from "@epub/chapter";
import { expect, type Page } from "@playwright/test";
import { PREVIEW_ORIGINS } from "../csp.js";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import { PNG, seedImage } from "./support/images.js";
import { controlNetwork } from "./support/network.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

type ChapterId = Id<"chapters">;

const SAVED = /^저장됨/u;
const PARAGRAPH = 1000;

const manuscript = (page: Page) => page.getByRole("textbox", { name: "원고" });
const titleField = (page: Page) => page.getByRole("textbox", { name: "챕터 제목" });
/** 읽어 주는 저장 상태. */
const saveStatus = (page: Page) => page.getByRole("banner").getByRole("status");

const addressOf = (projectId: string, chapterId: string) =>
  `/books/${projectId}/chapters/${chapterId}`;

/** 챕터가 있는 책을 심고 첫 챕터를 연다. */
async function openBook(
  page: Page,
  author: Author,
  docs: ChapterDoc[] = [paragraphs("첫 문단", "둘째 문단")],
) {
  const { projectId, chapterIds } = await seedBook(author, {
    chapters: docs.map((doc, index) => ({ title: `${index + 1}화`, doc })),
  });
  const [chapterId = "" as ChapterId] = chapterIds;
  await page.goto(addressOf(projectId, chapterId));
  await expect(manuscript(page)).toBeVisible();
  return { projectId, chapterId, chapterIds };
}

const stored = async ({ convex }: Author, chapterId: ChapterId) =>
  await convex.query(api.chapters.getBody, { chapterId });
/** 서버에 있는 글. 문단마다 한 줄이다. */
async function storedText(author: Author, chapterId: ChapterId): Promise<string> {
  const { doc } = await stored(author, chapterId);
  const { content } = JSON.parse(doc) as { content: { content?: { text?: string }[] }[] };
  return content.map((block) => block.content?.map(({ text }) => text).join("") ?? "").join("\n");
}

/** 다른 탭이 저장한 것과 같다. */
async function saveElsewhere(author: Author, chapterId: ChapterId, doc: ChapterDoc) {
  const { version } = await stored(author, chapterId);
  await author.convex.mutation(api.chapters.save, {
    ...{ chapterId, doc: JSON.stringify(doc), baseVersion: version },
  });
}

/** 새로고침하지 않고 주소를 옮긴다. */
async function moveTo(page: Page, address: string) {
  await page.evaluate((to) => history.pushState(null, "", to), address);
}

/** 커서를 원고의 끝으로 옮긴다. 그 일을 하는 키는 운영 체제마다 다르다. */
async function goToEnd(page: Page) {
  await manuscript(page).focus();
  await manuscript(page).evaluate((element) => {
    const selection = getSelection();
    selection?.selectAllChildren(element.lastElementChild ?? element);
    selection?.collapseToEnd();
  });
}

/** 커서가 있는 문단의 글과 그 안의 자리. */
const cursor = async (page: Page) =>
  await page.evaluate(() => {
    const { anchorNode, anchorOffset } = getSelection() ?? {};
    return { text: anchorNode?.textContent, offset: anchorOffset };
  });

/** 공백 없이 `length` 자인 본문. */
function longChapter(length: number): ChapterDoc {
  const line = "가".repeat(PARAGRAPH);
  const rest = Array.from({ length: length / PARAGRAPH - 1 }, () => line);
  return paragraphs(line, ...rest);
}

test("쓰고 멈추면 저장되고, 다시 열면 그 글이 있다", async ({ page, author }) => {
  const { chapterId } = await openBook(page, author, [paragraphs("첫 문단")]);
  await goToEnd(page);
  await page.keyboard.type(" 뒤에 쓴 글");
  await expect(saveStatus(page)).toHaveText("저장 중");
  await expect(saveStatus(page)).toHaveText(SAVED);
  expect(await storedText(author, chapterId)).toBe("첫 문단 뒤에 쓴 글");

  await page.reload();
  await expect(manuscript(page)).toHaveText("첫 문단 뒤에 쓴 글");
});

test("고친 것이 없을 때 다른 탭이 저장하면 새 글이 보이고, 이어서 쓸 수 있다", async ({
  page,
  author,
}) => {
  const { chapterId } = await openBook(page, author);
  await saveElsewhere(author, chapterId, paragraphs("다른 탭의 글"));
  await expect(manuscript(page)).toHaveText("다른 탭의 글");
  await expect(page.getByText("다른 곳에서 저장한 글을 불러왔습니다.")).toBeVisible();

  await goToEnd(page);
  await page.keyboard.type("!");
  await expect.poll(async () => await storedText(author, chapterId)).toBe("다른 탭의 글!");
});

test("고친 것이 있을 때 다른 탭이 저장하면 덮지 않고 멈춘다", async ({ context, page, author }) => {
  const network = await controlNetwork(context);
  const { chapterId } = await openBook(page, author, [paragraphs("처음")]);
  await network.cut();
  await goToEnd(page);
  await page.keyboard.type(" 내 글");
  await saveElsewhere(author, chapterId, paragraphs("다른 탭의 글"));
  await network.restore();

  await expect(saveStatus(page)).toHaveText("저장 멈춤 · 다른 곳에서 바뀜");
  await expect(manuscript(page)).toHaveText("처음 내 글");
  expect(await storedText(author, chapterId)).toBe("다른 탭의 글");
});

test("네트워크를 끊으면 오프라인이고, 이으면 저장된다", async ({ context, page, author }) => {
  const network = await controlNetwork(context);
  const { chapterId } = await openBook(page, author, [paragraphs("처음")]);
  await network.cut();
  await expect(saveStatus(page)).toHaveText("오프라인 · 이 기기에 보관 중");
  await goToEnd(page);
  await page.keyboard.type(" 끊긴 채 쓴 글");
  await expect(saveStatus(page)).toHaveText("오프라인 · 이 기기에 보관 중");

  await network.restore();
  await expect(saveStatus(page)).toHaveText(SAVED, { timeout: 20_000 });
  expect(await storedText(author, chapterId)).toBe("처음 끊긴 채 쓴 글");
});

test("25만 자를 넘기면 까닭을 알리고, 줄이면 다시 저장한다", async ({ page, author }) => {
  test.slow();
  const { chapterId } = await openBook(page, author, [longChapter(250_000)]);
  const count = page.getByRole("contentinfo").getByRole("button", { name: "250,000자" });
  await count.focus();
  await expect(page.getByText("한 챕터는 25만 자까지입니다.").last()).toBeVisible();

  await manuscript(page).focus();
  await page.keyboard.type("넘침");
  await expect(saveStatus(page)).toHaveText("저장할 수 없음 · 챕터가 너무 깁니다");
  const banner = page.getByText(/^챕터가 너무 깁니다\. 25만 자까지 저장할 수 있습니다\./u);
  await expect(banner).toBeVisible();
  await expect(manuscript(page)).toContainText("넘침");
  expect((await stored(author, chapterId)).version).toBe(2);

  for (const _ of "넘침") {
    // biome-ignore lint/performance/noAwaitInLoops: 한 글자씩 지운다
    await page.keyboard.press("Backspace");
  }
  await expect(saveStatus(page)).toHaveText(SAVED);
  await expect(banner).toBeHidden();
  expect((await stored(author, chapterId)).version).toBe(3);
});

test("챕터를 빨리 옮겨 다녀도 글이 제 챕터에만 저장된다", async ({ page, author }) => {
  const { projectId, chapterIds } = await openBook(
    page,
    author,
    ["가", "나", "다"].map((name) => paragraphs(name)),
  );
  const names = ["가", "나", "다"];
  for (const round of ["1", "2"]) {
    for (const [index, chapterId] of chapterIds.entries()) {
      // biome-ignore-start lint/performance/noAwaitInLoops: 차례로 옮겨 다닌다
      await moveTo(page, addressOf(projectId, chapterId));
      await expect(manuscript(page)).toContainText(names[index] ?? "");
      await goToEnd(page);
      await page.keyboard.type(round);
      // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
    }
  }
  await expect
    .poll(async () => await Promise.all(chapterIds.map((id) => storedText(author, id))))
    .toEqual(["가12", "나12", "다12"]);
});

test("조합하는 동안 저장하고 단축키를 누르고 다시 그려도 조합이 끊기지 않는다", async ({
  page,
  author,
}) => {
  const { chapterId } = await openBook(page, author, [paragraphs("처음")]);
  await goToEnd(page);
  // 입력기는 글자를 DOM 에 바로 적고 이벤트로 알린다.
  await page.evaluate(() => {
    const editor = document.querySelector(".manuscript");
    const written = editor?.querySelector("p")?.firstChild;
    if (!(written instanceof Text && editor)) {
      throw new Error("원고에 글이 없다");
    }
    const fire = (type: string, data: string) =>
      editor.dispatchEvent(new CompositionEvent(type, { bubbles: true, data }));
    const compose = (text: string) => {
      fire("compositionupdate", text);
      written.data = `처음${text}`;
      getSelection()?.collapse(written, written.length);
      editor.dispatchEvent(
        new InputEvent("input", {
          ...{ bubbles: true, data: text, inputType: "insertCompositionText", isComposing: true },
        }),
      );
    };
    fire("compositionstart", "");
    compose("하");
    Object.assign(globalThis, { compose, composed: written, fire });
  });
  // 멈춘 사이에 저장이 가고 상태 줄과 글자 수를 다시 그린다.
  await expect.poll(async () => await storedText(author, chapterId)).toBe("처음하");
  await expect(saveStatus(page)).toHaveText(SAVED);
  const isShortcutTaken = await page.evaluate(() => {
    const isMac = navigator.userAgent.includes("Mac");
    const save = { code: "KeyS", key: "s", metaKey: isMac, ctrlKey: !isMac };
    const press = new KeyboardEvent("keydown", {
      ...{ ...save, bubbles: true, cancelable: true, isComposing: true },
    });
    document.querySelector(".manuscript")?.dispatchEvent(press);
    return press.defaultPrevented;
  });
  expect(isShortcutTaken).toBe(false);
  // 배치가 바뀌면 틀을 모두 다시 그린다.
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(page.getByRole("button", { name: "더 보기" })).toBeVisible();

  const kept = await page.evaluate(() => {
    const { compose, composed, fire } = globalThis as unknown as {
      compose: (text: string) => void;
      composed: Text;
      fire: (type: string, data: string) => void;
    };
    compose("한");
    const isSameNode = composed.isConnected && getSelection()?.anchorNode === composed;
    fire("compositionend", "한");
    return isSameNode;
  });
  expect(kept).toBe(true);
  await page.keyboard.type("글");
  await expect(manuscript(page)).toHaveText("처음한글");
  await expect.poll(async () => await storedText(author, chapterId)).toBe("처음한글");
});

test("원고 글꼴을 바꿔도 저장된 글이 같다", async ({ page, author }) => {
  const { chapterId } = await openBook(page, author);
  const before = await stored(author, chapterId);
  await page.getByRole("button", { name: "원고 글꼴 고딕" }).press("Enter");
  await page.getByRole("menuitemradio", { name: "명조" }).press("Enter");
  await expect(manuscript(page)).toHaveCSS("font-family", /Noto Serif KR/u);
  await goToEnd(page);
  await page.keyboard.type("!");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(async () => (await stored(author, chapterId)).version)
    .toBeGreaterThan(before.version);
  expect((await stored(author, chapterId)).doc).toBe(before.doc);
});

test("쓰는 도중 로그인이 풀려도 원고가 남고, 다시 로그인하면 이어서 저장된다", async ({
  context,
  page,
  author,
}) => {
  const { chapterId } = await openBook(page, author, [paragraphs("처음")]);
  // 다른 탭에서 로그아웃하면 이 탭의 로그인도 풀린다.
  const other = await context.newPage();
  await other.goto("/assets/none");
  const tokens = await other.evaluate(() => {
    const kept = Object.entries(localStorage).filter(([key]) => key.startsWith("__convexAuth"));
    for (const [key] of kept) {
      localStorage.removeItem(key);
    }
    return kept;
  });
  await expect(page.getByRole("alert")).toContainText(
    "로그인이 풀렸습니다. 쓰던 글은 이 기기에 남아 있습니다.",
  );
  await page.bringToFront();
  await goToEnd(page);
  await page.keyboard.type(" 풀린 채 쓴 글");
  await expect(saveStatus(page)).toHaveText("저장하지 못함 · 다시 시도하는 중");
  await expect(manuscript(page)).toHaveText("처음 풀린 채 쓴 글");

  await other.evaluate((kept) => {
    for (const [key, value] of kept) {
      localStorage.setItem(key, value);
    }
  }, tokens);
  await expect(page.getByRole("alert")).toBeHidden();
  await expect(saveStatus(page)).toHaveText(SAVED);
  expect(await storedText(author, chapterId)).toBe("처음 풀린 채 쓴 글");
});

for (const [at, text] of [
  ["1", "둘째 문단"],
  ["1.0", "둘째 문단"],
  ["9.9", "첫 문단"],
] as const) {
  test(`?at=${at} 로 열면 「${text}」의 처음에 커서가 있다`, async ({ page, author }) => {
    const { projectId, chapterIds } = await seedBook(author, {
      chapters: [{ title: "1화", doc: paragraphs("첫 문단", "둘째 문단") }],
    });
    await page.goto(`${addressOf(projectId, chapterIds[0] ?? "")}?at=${at}`);
    await expect(manuscript(page)).toBeFocused();
    await expect.poll(async () => await cursor(page)).toEqual({ text, offset: 0 });
  });
}

test("챕터가 없는 책에서 새 챕터를 만들어 쓴다", async ({ page, author }) => {
  const { projectId } = await seedBook(author);
  await page.goto(`/books/${projectId}`);
  await expect(page.getByRole("main").getByText("챕터가 없습니다.")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("main").getByRole("button", { name: "새 챕터" }).press("Enter");
  await expect(titleField(page)).toBeFocused();
  await expect(manuscript(page).locator("p").first()).toHaveAttribute(
    "data-placeholder",
    "여기에 이야기를 쓰세요",
  );
});

test("방금 만든 챕터로 옮기면 제목 칸에 초점이 있고, 다시 열면 가져오지 않는다", async ({
  page,
  author,
}) => {
  const { projectId, chapterIds } = await openBook(page, author, [
    paragraphs("하나"),
    paragraphs("둘"),
  ]);
  await page.evaluate(
    (to) => history.pushState({ focusTitle: true }, "", to),
    addressOf(projectId, chapterIds[1] ?? ""),
  );
  await expect(manuscript(page)).toHaveText("둘");
  await expect(titleField(page)).toBeFocused();
  await page.reload();
  await expect(manuscript(page)).toHaveText("둘");
  await expect(titleField(page)).not.toBeFocused();
});

test("본문을 받는 동안 원고 자리에 회색 줄이 있다", async ({ context, page, author }) => {
  const network = await controlNetwork(context);
  const { projectId, chapterIds } = await openBook(page, author, [
    paragraphs("하나"),
    paragraphs("둘"),
  ]);
  await network.cut();
  await moveTo(page, addressOf(projectId, chapterIds[1] ?? ""));
  await expect(page.getByText("원고를 불러오는 중")).toBeAttached();
  await expect(titleField(page)).toHaveValue("2화");
  await expect(titleField(page)).not.toBeEditable();
  await network.restore();
  await expect(manuscript(page)).toHaveText("둘");
});

test("없는 챕터면 원고 자리에 「찾을 수 없습니다.」가 있다", async ({ page, author, stranger }) => {
  const other = await seedBook(stranger, { chapters: [{ title: "남의 챕터" }] });
  const { projectId } = await openBook(page, author);
  await page.goto(addressOf(projectId, other.chapterIds[0] ?? ""));
  await expect(page.getByText("찾을 수 없습니다.")).toBeVisible();
});

test("새로 배포해 없는 파일을 부르면 새로고침을 권하고 원고는 남는다", async ({ page, author }) => {
  await openBook(page, author);
  await page.route("**/assets/**", async (route) => await route.abort());
  await page.getByRole("button", { name: "원고 글꼴 고딕" }).press("Enter");
  await page.getByRole("menuitemradio", { name: "명조" }).press("Enter");
  await expect(page.getByText("편집기가 새로워졌습니다.")).toBeVisible();
  await expect(manuscript(page)).toContainText("첫 문단");
  await expectAccessible(page);

  await page.unroute("**/assets/**");
  await page.getByRole("button", { name: "새로고침" }).press("Enter");
  await expect(page.getByText("편집기가 새로워졌습니다.")).toBeHidden();
  await expect(manuscript(page)).toContainText("첫 문단");
});

test("본문의 이미지가 보인다", async ({ page, author }) => {
  const { projectId, chapterId } = await openBook(page, author);
  const assetId = await seedImage(author, projectId, { bytes: PNG });
  await saveElsewhere(author, chapterId, {
    type: "doc",
    content: [
      {
        type: "image",
        attrs: { src: assetId, alt: "푸른 문" },
        content: [{ type: "text", text: "캡션" }],
      },
    ],
  });
  const image = page.getByRole("img", { name: "푸른 문" });
  await expect(image).toBeVisible();
  await expect
    .poll(async () => await image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBe(7);
});

test("미리보기를 켜면 지금 쓰는 글이 보이고, 고치면 따라온다", async ({ page, author }) => {
  // 진짜 미리보기 사이트는 `preview.spec.ts` 가 본다. 여기서는 받은 글을 그대로 적는다.
  await page.route(
    `${PREVIEW_ORIGINS.development}/**`,
    async (route) =>
      await route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<body><script>
          addEventListener("message", ({ data }) => { document.body.textContent = data.xhtml; });
          parent.postMessage({ type: "ready" }, "*");
        </script></body>`,
      }),
  );
  await openBook(page, author, [paragraphs("첫 문단")]);
  await page.getByRole("button", { name: "미리보기" }).press("Enter");
  const preview = page.frameLocator("iframe").locator("body");
  await expect(preview).toContainText("첫 문단");
  await goToEnd(page);
  await page.keyboard.type(" 이어 쓴 글");
  await expect(preview).toContainText("첫 문단 이어 쓴 글");
});

test("서버가 받지 않는 이미지를 빼면 다시 저장된다", async ({ page, author }) => {
  const { chapterId } = await openBook(page, author, [paragraphs("첫 문단")]);
  const other = await seedBook(author, { title: "다른 책" });
  const foreign = await seedImage(author, other.projectId, { bytes: PNG });
  await goToEnd(page);
  await manuscript(page).evaluate((element, assetId) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/html",
      `<figure data-asset="${assetId}"><img alt=""><figcaption>캡션</figcaption></figure>`,
    );
    element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData }));
  }, foreign);
  await expect(saveStatus(page)).toHaveText("저장할 수 없음");
  await page.getByRole("button", { name: "그 이미지 빼기" }).press("Enter");

  await expect(saveStatus(page)).toHaveText(SAVED);
  await expect(page.getByRole("button", { name: "그 이미지 빼기" })).toBeHidden();
  expect(await storedText(author, chapterId)).toContain("캡션");
});

test("마우스 없이 제목을 고치고, 본문에 넣고, 글을 쓰고, 저장한다", async ({ page, author }) => {
  const { chapterId } = await openBook(page, author, [paragraphs("첫 문단")]);
  // macOS 의 webkit 은 `Tab` 으로 링크에 가지 않는다.
  await page.getByRole("link", { name: "원고로 건너뛰기" }).press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(titleField(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("푸른 문");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "본문 맨 앞에도 넣기" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(manuscript(page)).toBeFocused();
  await expect(manuscript(page).getByRole("heading", { name: "푸른 문" })).toBeVisible();
  await expect(page.getByRole("button", { name: "본문 맨 앞에도 넣기" })).toBeHidden();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("새 글, ");
  await page.keyboard.press("ControlOrMeta+s");

  await expect(saveStatus(page)).toHaveText(SAVED);
  expect(await storedText(author, chapterId)).toBe("푸른 문\n새 글, 첫 문단");
  await page.reload();
  await expect(titleField(page)).toHaveValue("푸른 문");
});

test("폭 세 가지에서 접근성 위반이 없고 가로로 밀리지 않는다", async ({ page, author }) => {
  await openBook(page, author, [paragraphs("첫 문단", "띄어쓰기없는글".repeat(100))]);
  await atEachWidth(page, async (width) => {
    await expect(manuscript(page)).toBeVisible();
    await expectAccessible(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    const main = page.getByRole("main");
    expect(await main.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });
});
