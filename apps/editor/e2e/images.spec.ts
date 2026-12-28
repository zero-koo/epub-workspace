import { Buffer } from "node:buffer";
import process from "node:process";
import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ChapterDoc } from "@epub/chapter";
import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { PREVIEW_ORIGINS } from "../csp.js";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import { PNG, seedImage } from "./support/images.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

const PUTS = /\/api\/blob\//u;
const FILES = /\/files\/[0-9a-z]+\.png/u;
const MINUTE = 60_000;
/** 쓰는 것이 이어지면 저장은 8초까지 미뤄진다(docs/SCREENS.md §9.4). */
const SAVED = { timeout: 10_000 };

interface TestFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}
const file = (name: string, mimeType = "image/png"): TestFile => ({ name, mimeType, buffer: PNG });

/** 나란히 올리는 가운데 끊을 한 장. 어느 것이 먼저 도착할지 모르므로 형식으로 가려 낸다. */
const CUT: TestFile = {
  name: "끊긴 것.gif",
  mimeType: "image/gif",
  buffer: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"),
};
const isCutFile = (route: Route) => route.request().headers()["content-type"] === CUT.mimeType;

const image = (src: string, alt = "") => ({ type: "image", attrs: { src, alt } }) as const;
const manuscript = (page: Page) => page.getByRole("textbox", { name: "원고" });
const pictures = (page: Page) => manuscript(page).locator("figure img");
const drawer = (page: Page) => page.getByRole("dialog", { name: "이미지", exact: true });
const alerts = (page: Page) => manuscript(page).getByRole("alert");

/** `text` 문단의 처음이나 끝에 커서를 둔다. 그 일을 하는 키는 운영 체제마다 다르다. */
async function putCursor(page: Page, text: string, edge: "end" | "start") {
  await manuscript(page).focus();
  await manuscript(page)
    .getByText(text, { exact: true })
    .evaluate((paragraph, isEnd) => {
      const selection = getSelection();
      selection?.selectAllChildren(paragraph);
      if (isEnd) {
        selection?.collapseToEnd();
      } else {
        selection?.collapseToStart();
      }
    }, edge === "end");
}

async function openChapter(page: Page, author: Author, doc: ChapterDoc = paragraphs("하나", "둘")) {
  const { projectId, chapterIds } = await seedBook(author, { chapters: [{ title: "1화" }] });
  const [chapterId] = chapterIds;
  if (chapterId === undefined) {
    throw new Error("챕터가 없다");
  }
  await author.convex.mutation(api.chapters.save, {
    chapterId,
    doc: JSON.stringify(doc),
    baseVersion: 1,
  });
  await page.goto(`/books/${projectId}/chapters/${chapterId}`);
  await expect(manuscript(page)).toBeVisible();
  return { projectId, chapterId };
}

/** 서버에 저장된 본문의 블록. */
async function savedBlocks({ convex }: Author, chapterId: Id<"chapters">) {
  const { doc } = await convex.query(api.chapters.getBody, { chapterId });
  return (JSON.parse(doc) as { content: SavedBlock[] }).content;
}
interface SavedBlock {
  type: string;
  attrs?: { src: string; alt: string };
  content?: { text: string; marks?: { type: string }[] }[];
}
const outline = async (author: Author, chapterId: Id<"chapters">) =>
  (await savedBlocks(author, chapterId)).map(({ type, content }) =>
    type === "image" ? "그림" : (content ?? []).map(({ text }) => text).join(""),
  );

/** 파일을 원고에 끌어 놓거나 붙여 넣는다. Playwright 에는 밖에서 파일을 끌어 오는 길이 없다. */
async function give(target: Locator, kind: "drop" | "paste", files: TestFile[]) {
  await target.evaluate(
    (element, [event, given]) => {
      const data = new DataTransfer();
      for (const { name, mimeType, bytes } of given) {
        data.items.add(new File([Uint8Array.from(bytes)], name, { type: mimeType }));
      }
      const { left, bottom } = element.getBoundingClientRect();
      const common = { bubbles: true, cancelable: true };
      element.dispatchEvent(
        event === "drop"
          ? new DragEvent("drop", {
              ...common,
              dataTransfer: data,
              clientX: left + 20,
              clientY: bottom - 5,
            })
          : new ClipboardEvent("paste", { ...common, clipboardData: data }),
      );
    },
    [
      kind,
      files.map(({ name, mimeType, buffer }) => ({ name, mimeType, bytes: [...buffer] })),
    ] as const,
  );
}

/** 폭 세 가지에서 접근성 위반이 없고 가로로 밀리지 않는다. */
const expectFits = (page: Page) =>
  atEachWidth(page, async () => {
    await expectAccessible(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= globalThis.innerWidth),
    ).toBe(true);
  });

/** `target` 까지 `Tab` 으로 간다. macOS 의 WebKit 은 `Alt+Tab` 이어야 버튼을 거친다. */
async function tabTo(page: Page, target: Locator) {
  const isSafari = page.context().browser()?.browserType().name() === "webkit";
  const tab = isSafari && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  await expect(target).toBeVisible();
  await expect(async () => {
    await page.keyboard.press(tab);
    await expect(target).toBeFocused({ timeout: 50 });
  }).toPass({ intervals: [0] });
}

/** 창이 열리는 동안의 옅은 글을 대비가 모자란 것으로 보지 않게 한다. */
const stopMotion = (page: Page) => page.emulateMedia({ reducedMotion: "reduce" });

const isLoaded = (picture: Locator) =>
  picture.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0);

/** 여러 장을 한 번에 심는다. */
async function seedImages({ convex }: Author, projectId: Id<"projects">, count: number) {
  const reserved = await convex.action(api.assets.requestUploads, {
    projectId,
    uploads: Array.from({ length: count }, () => ({
      kind: "image" as const,
      contentType: "image/png",
      byteSize: PNG.length,
    })),
  });
  await Promise.all(
    reserved.map(({ uploadUrl }) => fetch(uploadUrl, { method: "PUT", body: PNG })),
  );
  await convex.action(api.assets.register, {
    projectId,
    fileIds: reserved.map(({ fileId }) => fileId),
  });
}

/** 이미지 목록의 구독만 답을 늦추거나 실패로 바꾼다. */
async function controlList(page: Page, change: "fail" | "hold") {
  let isOn = true;
  const listQueries = new Set<number>();
  await page.routeWebSocket(/^ws:/u, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const sent = JSON.parse(String(message)) as {
        modifications?: { type: string; queryId: number; udfPath?: string }[];
      };
      for (const { type, queryId, udfPath } of sent.modifications ?? []) {
        if (type === "Add" && udfPath === "assets:list") {
          listQueries.add(queryId);
        }
      }
      server.send(message);
    });
    server.onMessage((message) => {
      const received = JSON.parse(String(message)) as {
        type: string;
        modifications?: { type: string; queryId: number }[] | undefined;
      };
      if (isOn && received.type === "Transition") {
        received.modifications = received.modifications?.flatMap((modification) => {
          if (!listQueries.has(modification.queryId)) {
            return [modification];
          }
          return change === "hold"
            ? []
            : [
                {
                  type: "QueryFailed",
                  queryId: modification.queryId,
                  errorMessage: "시험",
                  logLines: [],
                  journal: null,
                },
              ];
        });
      }
      socket.send(JSON.stringify(received));
    });
  });
  return {
    stop: () => {
      isOn = false;
    },
  };
}

test("고르기, 끌어 놓기, 붙여 넣기로 넣은 이미지가 새로고침 뒤에도 보인다", async ({
  page,
  author,
}) => {
  const { chapterId } = await openChapter(page, author);
  const text = manuscript(page);

  await give(text.getByText("하나"), "drop", [file("끌기.png")]);
  await expect(pictures(page)).toHaveCount(1);

  await putCursor(page, "둘", "end");
  await give(text, "paste", [file("붙이기.png")]);
  await expect(pictures(page)).toHaveCount(2);

  await page.getByRole("button", { name: "이미지", exact: true }).press("Enter");
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    drawer(page).getByRole("button", { name: "올리기" }).press("Enter"),
  ]);
  await chooser.setFiles([file("고르기.png")]);
  // 원고에 넣은 둘이 먼저 있다. 새것이 맨 앞이다.
  await expect(drawer(page).getByRole("listitem")).toHaveCount(3);
  await drawer(page).getByRole("button", { name: "1번째 이미지 넣기" }).press("Enter");
  await expect(drawer(page)).toBeHidden();
  await expect(pictures(page)).toHaveCount(3);

  await expect
    .poll(() => outline(author, chapterId), SAVED)
    .toEqual(["하나", "그림", "둘", "그림", "그림"]);
  await page.reload();
  await expect(pictures(page)).toHaveCount(3);
  for (const picture of await pictures(page).all()) {
    // biome-ignore lint/performance/noAwaitInLoops: 한 장씩 본다
    await expect.poll(() => isLoaded(picture)).toBe(true);
  }
});

test("올리는 동안 저장한 본문에는 이미지가 없고, 앞의 글을 고쳐도 제자리에 들어간다", async ({
  page,
  author,
}) => {
  const { chapterId } = await openChapter(page, author);
  const gate = Promise.withResolvers<void>();
  await page.route(PUTS, async (route) => {
    await gate.promise;
    await route.continue();
  });
  const text = manuscript(page);
  await give(text.getByText("하나"), "drop", [file("가.png")]);
  await expect(text.getByRole("progressbar")).toBeVisible();

  await putCursor(page, "하나", "start");
  await page.keyboard.type("앞에 쓴 글");
  await page.keyboard.press("Enter");
  await expect.poll(() => outline(author, chapterId), SAVED).toEqual(["앞에 쓴 글", "하나", "둘"]);

  gate.resolve();
  await expect
    .poll(() => outline(author, chapterId), SAVED)
    .toEqual(["앞에 쓴 글", "하나", "그림", "둘"]);
  await expect(text.getByRole("progressbar")).toHaveCount(0);
});

test("거절된 한 장만 까닭이 남고, 다시 시도는 실패한 것만 한다", async ({ page, author }) => {
  const { chapterId } = await openChapter(page, author);
  await stopMotion(page);
  let puts = 0;
  let isFirstTry = true;
  await page.route(PUTS, async (route) => {
    puts += 1;
    const cut = isFirstTry && isCutFile(route);
    await (cut ? route.abort() : route.continue());
  });
  const text = manuscript(page);
  await give(text.getByText("하나"), "drop", [
    CUT,
    file("이름만 사진.jpg", "image/jpeg"),
    file("멀쩡한 것.png"),
    file("문서.pdf", "application/pdf"),
  ]);
  await expect(pictures(page)).toHaveCount(1);
  await expect(alerts(page)).toHaveText([
    /끊긴 것\.gif.*다 올라가지 않았습니다/u,
    /이름만 사진\.jpg.*형식이 다릅니다/u,
    /문서\.pdf.*쓸 수 없는 형식/u,
  ]);
  expect(puts).toBe(3);
  await expectFits(page);

  // 다시 해도 같은 것에는 「다시 시도」가 없다.
  isFirstTry = false;
  await text.getByRole("button", { name: "다시 시도" }).press("Enter");
  await expect(pictures(page)).toHaveCount(2);
  expect(puts).toBe(4);
  await text.getByRole("button", { name: "빼기" }).first().press("Enter");
  await expect(alerts(page)).toHaveCount(1);
  await text.getByRole("button", { name: "빼기" }).press("Enter");
  await expect(alerts(page)).toHaveCount(0);
  await expect
    .poll(() => outline(author, chapterId), SAVED)
    .toEqual(["하나", "그림", "그림", "둘"]);
});

test("마우스 없이 서랍에서 넣고, 이미지를 골라 설명과 굵은 캡션을 쓴다", async ({
  page,
  author,
}) => {
  const { chapterId } = await openChapter(page, author);
  const text = manuscript(page);
  await tabTo(page, page.getByRole("button", { name: "이미지", exact: true }));
  await page.keyboard.press("Enter");
  await expect(drawer(page).getByText("올린 이미지가 없습니다.")).toBeVisible();
  await tabTo(page, drawer(page).getByRole("button", { name: "올리기" }));
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.keyboard.press("Enter"),
  ]);
  await chooser.setFiles([file("가.png")]);
  await tabTo(page, drawer(page).getByRole("button", { name: "1번째 이미지 넣기" }));
  await page.keyboard.press("Enter");

  // 커서가 처음에 있었으므로 맨 앞에 들어가고, 초점은 원고로 온다.
  await expect(pictures(page)).toHaveCount(1);
  await expect(text).toBeFocused();
  await page.keyboard.press("ArrowUp");
  const menu = page.getByRole("group", { name: "고른 이미지" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("Alt+F10");
  await expect(menu.getByRole("textbox", { name: "이미지 설명" })).toBeFocused();
  await page.keyboard.type("달밤의 강가");
  await page.keyboard.press("Enter");
  await expect(text).toBeFocused();
  await expect(pictures(page)).toHaveAttribute("alt", "달밤의 강가");

  await page.keyboard.press("Alt+F10");
  await tabTo(page, menu.getByRole("button", { name: "캡션 쓰기" }));
  await page.keyboard.press("Enter");
  await expect(text).toBeFocused();
  await page.keyboard.type("그림 1. ");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type("강가");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.type("이어 쓴 글");

  await expect
    .poll(() => savedBlocks(author, chapterId), SAVED)
    .toMatchObject([
      {
        type: "image",
        attrs: { alt: "달밤의 강가" },
        content: [{ text: "그림 1. " }, { text: "강가", marks: [{ type: "bold" }] }],
      },
      { type: "paragraph", content: [{ text: "이어 쓴 글" }] },
      { type: "paragraph", content: [{ text: "하나" }] },
      { type: "paragraph", content: [{ text: "둘" }] },
    ]);
});

test("주소가 죽으면 새 주소를 한 번 받아 원고와 미리보기에 다시 보인다", async ({
  page,
  author,
}) => {
  await page.clock.install();
  const { projectId, chapterIds } = await seedBook(author, {
    chapters: [{ title: "1화" }, { title: "2화", doc: paragraphs("다른 챕터") }],
  });
  const [chapterId, otherId] = chapterIds as [Id<"chapters">, Id<"chapters">];
  const assetId = await seedImage(author, projectId);
  await author.convex.mutation(api.chapters.save, {
    chapterId,
    doc: JSON.stringify({ type: "doc", content: [image(assetId)] }),
    baseVersion: 1,
  });
  // 진짜 미리보기 사이트는 `preview.spec.ts` 가 본다. 여기서는 받은 글을 그리고 죽은 이미지를 알리기만 한다.
  await page.route(
    `${PREVIEW_ORIGINS.development}/**`,
    async (route) =>
      await route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<body><script>
          addEventListener("message", ({ data }) => { document.body.innerHTML = data.xhtml; });
          addEventListener("error", ({ target }) =>
            parent.postMessage({ type: "image-error", src: target.getAttribute("src") }, "*"), true);
          parent.postMessage({ type: "ready" }, "*");
        </script></body>`,
      }),
  );
  // 처음 받은 주소를 죽은 것으로 한다. 한 번 그린 이미지는 WebKit 이 주소를 묻지 않고 다시 그려 죽었는지 모른다.
  const asked: string[] = [];
  let dead: string | null = null;
  await page.route(FILES, async (route) => {
    const url = route.request().url();
    dead ??= url;
    asked.push(url);
    // Chromium 은 대역이 준 프레임에서 로컬 서버로 바로 가지 못하게 막는다.
    await route.fulfill(url === dead ? { status: 403 } : { response: await route.fetch() });
  });

  await page.goto(`/books/${projectId}/chapters/${chapterId}`);
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await page.clock.fastForward(16 * MINUTE);

  // 화면을 새로 열지 않고 챕터를 오간다. 받아 둔 주소를 다시 쓴다.
  const move = (id: string) =>
    page.evaluate((path) => {
      history.pushState({}, "", path);
      globalThis.dispatchEvent(new PopStateEvent("popstate"));
    }, `/books/${projectId}/chapters/${id}`);
  await move(otherId);
  await expect(manuscript(page).getByText("다른 챕터")).toBeVisible();
  await page.getByRole("button", { name: "미리보기", exact: true }).press("Enter");
  const previewed = page.frameLocator("iframe[title=미리보기]");
  await expect(previewed.getByText("다른 챕터")).toBeVisible();
  asked.length = 0;
  await move(chapterId);
  await expect.poll(() => isLoaded(pictures(page))).toBe(true);
  await expect.poll(() => isLoaded(previewed.locator("img"))).toBe(true);
  await expect(pictures(page)).not.toHaveAttribute("src", String(dead));
  expect(new Set(asked).size).toBe(2);
});

test("서랍은 50장씩 받고, 쓰지 않는 이미지에만 남은 날이 보인다", async ({ page, author }) => {
  const { projectId, chapterId } = await openChapter(page, author);
  await stopMotion(page);
  await seedImages(author, projectId, 50);
  await seedImage(author, projectId);
  await page.getByRole("button", { name: "이미지", exact: true }).press("Enter");
  const tiles = drawer(page).getByRole("listitem");
  await expect(tiles).toHaveCount(50);
  await drawer(page).getByRole("button", { name: "더 보기" }).press("Enter");
  await expect(tiles).toHaveCount(51);
  await expect(drawer(page).getByRole("button", { name: "더 보기" })).toHaveCount(0);
  await expect(tiles.last().getByRole("button")).toBeFocused();
  await expectFits(page);
  await expect(tiles.first()).toContainText("30일 뒤 지워짐");
  await tiles.first().scrollIntoViewIfNeeded();
  await expect.poll(() => isLoaded(tiles.first().locator("img"))).toBe(true);

  await page.keyboard.press("Escape");
  await putCursor(page, "둘", "end");
  await page.getByRole("button", { name: "이미지", exact: true }).press("Enter");
  await tiles.first().getByRole("button").press("Enter");
  await expect.poll(() => outline(author, chapterId), SAVED).toEqual(["하나", "둘", "그림"]);
  await page.getByRole("button", { name: "이미지", exact: true }).press("Enter");
  await expect(tiles.first()).not.toContainText("지워짐");
  await expect(tiles.nth(1)).toContainText("30일 뒤 지워짐");
});

test("서랍에서도 한 장이 거절되면 나머지는 올라가고 까닭이 보인다", async ({ page, author }) => {
  await openChapter(page, author);
  await page.getByRole("button", { name: "이미지", exact: true }).press("Enter");
  await stopMotion(page);
  let isFirstTry = true;
  await page.route(PUTS, async (route) => {
    const cut = isFirstTry && isCutFile(route);
    await (cut ? route.abort() : route.continue());
  });
  const input = drawer(page).locator("input[type=file]");
  await input.setInputFiles([CUT, file("멀쩡한 것.png"), file("이름만 사진.jpg", "image/jpeg")]);
  const uploads = drawer(page).getByRole("region", { name: "올리는 이미지" });
  await expect(uploads.getByRole("listitem")).toHaveCount(2);
  await expect(uploads.getByRole("alert")).toHaveText([/다 올라가지/u, /형식이 다릅니다/u]);
  await expectFits(page);
  isFirstTry = false;
  await uploads.getByRole("button", { name: "다시 시도" }).press("Enter");
  await expect(uploads.getByRole("listitem")).toHaveCount(1);
  await expect(drawer(page).getByRole("button", { name: "올리기" })).toBeFocused();
  await uploads.getByRole("button", { name: "목록에서 지우기" }).press("Enter");
  await expect(uploads).toHaveCount(0);
  await expect(drawer(page).getByRole("listitem")).toHaveCount(2);

  await input.setInputFiles(Array.from({ length: 51 }, (_, index) => file(`${index}.png`)));
  await expect(uploads.getByRole("alert")).toHaveText("한 번에 50개까지 올릴 수 있습니다.");
});

test("서랍의 비어 있음, 불러오는 중, 실패", async ({ page, author }) => {
  await stopMotion(page);
  const list = await controlList(page, "hold");
  await openChapter(page, author);
  const rail = page.getByRole("button", { name: "이미지", exact: true });
  await rail.press("Enter");
  await expect(drawer(page).getByRole("status")).toHaveText("이미지를 불러오는 중");
  await expect(drawer(page).getByRole("status")).toHaveAttribute("aria-busy", "true");
  await expectFits(page);
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toBeHidden();
  list.stop();
  await rail.press("Enter");
  await expect(drawer(page).getByText("올린 이미지가 없습니다.")).toBeVisible();
  await expectFits(page);
});

test("서랍을 불러오지 못하면 다시 시도한다", async ({ page, author }) => {
  await stopMotion(page);
  const list = await controlList(page, "fail");
  await openChapter(page, author);
  await page.getByRole("button", { name: "이미지", exact: true }).press("Enter");
  await expect(drawer(page).getByRole("alert")).toHaveText(
    "이미지를 불러오지 못했습니다. 글은 그대로 있습니다.",
  );
  await expectFits(page);
  list.stop();
  await drawer(page).getByRole("button", { name: "다시 시도" }).press("Enter");
  await expect(drawer(page).getByText("올린 이미지가 없습니다.")).toBeVisible();
  await expect(drawer(page).getByRole("button", { name: "올리기" })).toBeFocused();
});

test("주소를 받지 못한 서랍의 이미지는 다시 열면 보인다", async ({ page, author }) => {
  let refused = 0;
  await page.routeWebSocket(/^ws:/u, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const { type, udfPath, requestId } = JSON.parse(String(message)) as {
        type: string;
        udfPath?: string;
        requestId?: number;
      };
      if (refused === 0 && type === "Action" && udfPath === "assets:getUrls") {
        refused += 1;
        const answer = { type: "ActionResponse", requestId, success: false, result: "시험" };
        socket.send(JSON.stringify({ ...answer, logLines: [] }));
      } else {
        server.send(message);
      }
    });
  });
  const { projectId } = await openChapter(page, author);
  await seedImage(author, projectId);
  const rail = page.getByRole("button", { name: "이미지", exact: true });
  await rail.press("Enter");
  await expect.poll(() => refused).toBe(1);
  const picture = drawer(page).getByRole("listitem").locator("img");
  await expect(picture).not.toHaveAttribute("src");
  await page.keyboard.press("Escape");
  await expect(drawer(page)).toBeHidden();
  await rail.press("Enter");
  await expect.poll(() => isLoaded(picture)).toBe(true);
});

test("지워진 이미지가 든 본문은 그 이미지를 빼면 저장된다", async ({ page, author }) => {
  const { chapterId } = await openChapter(page, author);
  const other = await seedBook(author, { title: "지울 책" });
  const goneId = await seedImage(author, other.projectId);
  await author.convex.mutation(api.trash.move, { projectId: other.projectId });
  await author.convex.mutation(api.trash.purgeNow, { projectId: other.projectId });

  await expect
    .poll(async () => {
      const urls = author.convex.action(api.assets.getUrls, { assetIds: [goneId] });
      return await urls.then(
        () => "있음",
        () => "없음",
      );
    })
    .toBe("없음");

  await putCursor(page, "하나", "end");
  await manuscript(page).evaluate((element, src) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/html",
      `<figure data-asset="${src}"><img alt=""><figcaption>남을 캡션</figcaption></figure>`,
    );
    element.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }),
    );
  }, goneId);
  await expect(page.getByText("이미지 1장이 지워져 저장할 수 없습니다.")).toBeVisible();
  await page.getByRole("button", { name: "그 이미지 빼기" }).press("Enter");
  await expect.poll(() => outline(author, chapterId), SAVED).toContain("남을 캡션");
  expect(await outline(author, chapterId)).not.toContain("그림");
});

test("이미지가 든 원고와 서랍에 접근성 위반이 없고 가로로 밀리지 않는다", async ({
  page,
  author,
}) => {
  await stopMotion(page);
  const { projectId, chapterId } = await openChapter(page, author);
  const assetId = await seedImage(author, projectId);
  await author.convex.mutation(api.chapters.save, {
    chapterId,
    doc: JSON.stringify({ type: "doc", content: [image(assetId), ...paragraphs("하나").content] }),
    baseVersion: 2,
  });
  await page.reload();
  await expect.poll(() => isLoaded(pictures(page))).toBe(true);

  // macOS 의 WebKit 은 Playwright 의 마우스를 창 밖의 좌표로 보낸다. 이벤트를 이미지에 바로 보낸다.
  await pictures(page).evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const at = { bubbles: true, cancelable: true, detail: 1 };
    const center = { clientX: left + width / 2, clientY: top + height / 2 };
    for (const type of ["mousedown", "mouseup", "click"]) {
      element.dispatchEvent(new MouseEvent(type, { ...at, ...center }));
    }
  });
  const menu = page.getByRole("group", { name: "고른 이미지" });
  await atEachWidth(page, async () => {
    await expect(menu).toBeInViewport({ ratio: 1 });
  });
  await expectFits(page);

  await page.getByRole("button", { name: "이미지", exact: true }).press("Enter");
  await expect(drawer(page).getByRole("listitem")).toHaveCount(1);
  await expectFits(page);
});
