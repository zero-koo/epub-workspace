import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ChapterDoc } from "@epub/chapter";
import { type BrowserContext, expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { paragraphs, seedBook } from "./support/books.js";
import { failFunction } from "./support/failure.js";
import { seedImage } from "./support/images.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

const LEFT = "에 쓰던 글이 저장되지 않은 채 남아 있습니다.";
const AHEAD = "그 뒤에 다른 탭이나 기기에서 저장한 글도 있습니다.";
const CONFLICT = "이 챕터가 다른 탭이나 기기에서 먼저 저장되었습니다.";
const NO_BACKUP = "이 기기에 보관할 수 없음";
const DAY = 24 * 60 * 60 * 1000;
const MAX_TABS = 60;
/** 한 챕터는 25만 자까지다. */
const TOO_LONG = 250_001;

const SAVES = /"chapters(?:\.js)?:(?:save|rename)"/u;
const CREATES = /"chapters(?:\.js)?:create"/u;
const COUNTERS = /"editorEvents(?:\.js)?:record"/u;
const NOTHING = /(?!)/u;

interface Opened {
  projectId: Id<"projects">;
  chapterId: Id<"chapters">;
  address: string;
}

async function seedChapter(author: Author, doc = paragraphs("처음 글")): Promise<Opened> {
  const { projectId, chapterIds } = await seedBook(author, {
    title: "봄밤",
    chapters: [{ title: "1화", doc }],
  });
  const chapterId = chapterIds[0]!;
  return { projectId, chapterId, address: `/books/${projectId}/chapters/${chapterId}` };
}

const manuscript = (page: Page): Locator => page.getByRole("textbox", { name: "원고" });
const titleOf = (page: Page): Locator => page.getByRole("textbox", { name: "챕터 제목" });
const banner = (page: Page, text: string): Locator =>
  page.getByRole("status").filter({ hasText: text });

/** 버튼은 `Enter` 로 누른다. 이 테스트를 만든 Mac 의 webkit 에서 `click()` 이 끝나지 않는 때가 있다. */
const press = async (within: Locator | Page, name: string) =>
  await within.getByRole("button", { name, exact: true }).press("Enter");

/** 첫 문단의 맨 앞에 쓴다. */
async function write(page: Page, text: string): Promise<void> {
  // 글을 막 바꾼 ProseMirror 는 잠깐 동안 밖에서 옮긴 선택을 되돌린다. 머무를 때까지 다시 옮긴다.
  await expect(async () => {
    const isKept = await manuscript(page).evaluate(async (element) => {
      (element as HTMLElement).focus();
      const selection = getSelection();
      selection?.collapse(element.querySelector("p"), 0);
      await new Promise((resolve) => setTimeout(resolve, 50));
      const before = document.createRange();
      before.selectNodeContents(element);
      if (selection?.anchorNode) {
        before.setEnd(selection.anchorNode, selection.anchorOffset);
      }
      return before.toString() === "";
    });
    expect(isKept).toBe(true);
  }).toPass({ timeout: 5000 });
  await page.keyboard.insertText(text);
}

/** 이 탭이 보내는 것 가운데 `lost` 가 서버에 닿지 않는다. 다른 탭은 그대로 이어져 있다. 보낸 카운터를 모은다. */
async function tapSocket(page: Page, lost = NOTHING): Promise<unknown[]> {
  const counted: unknown[] = [];
  await page.routeWebSocket(/^wss?:/u, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const text = String(message);
      if (COUNTERS.test(text)) {
        counted.push(JSON.parse(text).args[0]);
      }
      if (!lost.test(text)) {
        server.send(message);
      }
    });
  });
  return counted;
}

type Stored = Record<string, unknown> & { doc: string };

/** 이 기기에 남은 기록. `added` 가 있으면 먼저 넣는다. */
const readDrafts = async (page: Page, added: Stored[] = []): Promise<Stored[]> =>
  await page.evaluate(
    async (records) =>
      await new Promise<Stored[]>((resolve) => {
        const opening = indexedDB.open("epub-drafts");
        // 편집기보다 먼저 만들지 않는다.
        opening.onupgradeneeded = () => opening.transaction?.abort();
        opening.onerror = () => resolve([]);
        opening.onsuccess = () => {
          const store = opening.result.transaction("drafts", "readwrite").objectStore("drafts");
          for (const record of records) {
            store.put(record);
          }
          const reading = store.getAll();
          reading.onsuccess = () => {
            opening.result.close();
            resolve(reading.result);
          };
        };
      }),
    added,
  );

const localDrafts = async (page: Page): Promise<string[]> =>
  (await readDrafts(page)).map(({ doc }) => doc);

/** 기록을 읽거나 지우려는 다른 탭을 기다리게 한다. 돌려준 것을 부르면 풀린다. */
async function holdDrafts(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(
    async () =>
      await new Promise<void>((resolve) => {
        const opening = indexedDB.open("epub-drafts");
        opening.onsuccess = () => {
          const store = opening.result.transaction("drafts", "readwrite").objectStore("drafts");
          // 물음이 이어지는 동안 트랜잭션이 끝나지 않는다.
          const hold = () => {
            if (document.title === "풀기") {
              opening.result.close();
            } else {
              store.count().onsuccess = hold;
            }
          };
          hold();
          resolve();
        };
      }),
  );
  return async () => {
    await page.evaluate(() => {
      document.title = "풀기";
    });
  };
}

/** 남은 기록의 끝에 캡션이 있는 이미지를 넣는다. */
async function leaveImage(page: Page, assetId: Id<"assets">): Promise<void> {
  const image = {
    type: "image",
    attrs: { src: assetId, alt: "" },
    content: [{ type: "text", text: "그림 설명" }],
  };
  const drafts = await readDrafts(page);
  await readDrafts(
    page,
    drafts.map((draft) => {
      const doc = JSON.parse(draft.doc);
      return { ...draft, doc: JSON.stringify({ ...doc, content: [...doc.content, image] }) };
    }),
  );
}

/** 서버에 닿지 않은 글이 이 기기에 남은 탭. 닫으면 죽은 탭이 된다. */
async function writeUnsaved(
  context: BrowserContext,
  { address }: Opened,
  { text, title }: { text: string; title?: string },
): Promise<Page> {
  const page = await context.newPage();
  await tapSocket(page, SAVES);
  await page.goto(address);
  await expect(manuscript(page)).toBeVisible();
  if (title !== undefined) {
    await titleOf(page).fill(title);
  }
  await write(page, text);
  await expect
    .poll(async () => (await localDrafts(page)).some((doc) => doc.includes(text)))
    .toBe(true);
  return page;
}

const dieWriting = async (
  context: BrowserContext,
  opened: Opened,
  left: { text: string; title?: string },
): Promise<void> => await (await writeUnsaved(context, opened, left)).close();

const bodyOf = async ({ convex }: Author, chapterId: Id<"chapters">): Promise<string> =>
  (await convex.query(api.chapters.getBody, { chapterId })).doc;

async function saveElsewhere(
  { convex }: Author,
  { chapterId }: Opened,
  doc: ChapterDoc,
): Promise<void> {
  const baseVersion = await convex.query(api.chapters.currentVersion, { chapterId });
  await convex.mutation(api.chapters.save, { chapterId, doc: JSON.stringify(doc), baseVersion });
}

const chaptersOf = async ({ convex }: Author, projectId: Id<"projects">) =>
  await convex.query(api.chapters.list, { projectId });

/** 버전 기록에 `text` 가 정리 작업이 지우지 않는 직접 저장으로 있다. */
async function expectKept({ convex }: Author, { chapterId }: Opened, text: string): Promise<void> {
  const { page: versions } = await convex.query(api.chapterOps.listVersions, {
    chapterId,
    paginationOpts: { numItems: 20, cursor: null },
  });
  const manual = versions.filter(({ source }) => source === "manual");
  const bodies = await Promise.all(
    manual.map(
      async ({ _id }) => await convex.query(api.chapterOps.getVersionBody, { versionId: _id }),
    ),
  );
  expect(bodies.some(({ doc }) => doc.includes(text))).toBe(true);
}

/** 키보드만으로 초점을 옮긴다. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  // Safari 의 기본 설정에서 `Tab` 은 링크를 건너뛰고 `Alt+Tab` 이 모두 거친다.
  const key = page.context().browser()?.browserType().name() === "webkit" ? "Alt+Tab" : "Tab";
  for (let count = 0; count < MAX_TABS; count++) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 한 칸씩 옮기며 본다
    await page.keyboard.press(key);
    if (await target.evaluate((element) => element === document.activeElement)) {
      return;
    }
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
  throw new Error("Tab 으로 갈 수 없다");
}

/** 누른 버튼이 사라져도 초점이 페이지의 처음으로 돌아가지 않는다. */
const expectFocusKept = async (page: Page): Promise<void> =>
  await expect
    .poll(async () => await page.evaluate(() => document.activeElement !== document.body))
    .toBe(true);

/** 폭 세 가지, 두 화면색에서 가로로 밀리지 않고 접근성 위반이 없다. */
async function expectFits(page: Page): Promise<void> {
  // 창이 떠오르는 동안에는 반쯤 비쳐 명암비를 잴 수 없다.
  // 전환은 창이 붙고 한 프레임 뒤에 시작하므로 투명도까지 본다.
  await expect
    .poll(
      async () =>
        await page.evaluate(
          () =>
            document.getAnimations().length === 0 &&
            [...document.querySelectorAll("[role=dialog]")].every(
              (dialog) => getComputedStyle(dialog).opacity === "1",
            ),
        ),
    )
    .toBe(true);
  await atEachWidth(page, async (width) => {
    // 폭을 바꾼 바로 뒤에는 아직 앞의 배치다.
    await expect
      .poll(async () => await page.evaluate(() => document.documentElement.scrollWidth), {
        message: `${width}`,
      })
      .toBeLessThanOrEqual(width);
    await expectAccessible(page);
  });
}

test("쓰는 도중 닫힌 탭의 글과 제목을 키보드만으로 되살린다", async ({ page, context, author }) => {
  const opened = await seedChapter(author);
  await dieWriting(context, opened, { text: "잃을 뻔한 글. ", title: "고친 제목" });
  expect(await bodyOf(author, opened.chapterId)).not.toContain("잃을 뻔한");

  const counted = await tapSocket(page);
  await page.goto(opened.address);
  await expect(banner(page, LEFT)).toBeVisible();
  await expect(manuscript(page)).toHaveAttribute("contenteditable", "false");
  await expect(manuscript(page)).toHaveText("처음 글");
  await expectFits(page);

  await tabTo(page, page.getByRole("button", { name: "되살리기", exact: true }));
  await page.keyboard.press("Enter");
  await expect(banner(page, LEFT)).toBeHidden();
  await expect(manuscript(page)).toHaveText("잃을 뻔한 글. 처음 글");
  await expect(titleOf(page)).toHaveValue("고친 제목");
  await expect(manuscript(page)).toBeFocused();
  expect(await bodyOf(author, opened.chapterId)).toContain("잃을 뻔한 글. 처음 글");
  await expect.poll(async () => await localDrafts(page)).toEqual([]);
  expect(counted).toEqual([{ event: "editor.restore_offered", serverAhead: false }]);

  // 이어서 쓴다. 되살리기가 올린 버전을 다른 곳의 저장으로 여기지 않는다.
  await write(page, "이어서 ");
  await expect
    .poll(async () => await bodyOf(author, opened.chapterId))
    .toContain("이어서 잃을 뻔한");
  await expect(banner(page, CONFLICT)).toBeHidden();
});

test("저장은 되고 답만 잃었으면 묻지 않고 기록을 지운다", async ({ page, context, author }) => {
  const opened = await seedChapter(author);
  await dieWriting(context, opened, { text: "닿은 글. " });
  await saveElsewhere(author, opened, paragraphs("닿은 글. 처음 글"));
  await page.goto(opened.address);
  await expect(manuscript(page)).toHaveText("닿은 글. 처음 글");
  await expect.poll(async () => await localDrafts(page)).toEqual([]);
  await expect(banner(page, LEFT)).toBeHidden();
  await expect(manuscript(page)).toHaveAttribute("contenteditable", "true");
});

test("서버가 앞섰으면 되살린 뒤 다른 곳의 글이 버전 기록에 직접 저장으로 남는다", async ({
  page,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  await dieWriting(context, opened, { text: "내 글. " });
  await saveElsewhere(author, opened, paragraphs("다른 곳의 글"));
  const counted = await tapSocket(page);
  await page.goto(opened.address);
  await expect(banner(page, AHEAD)).toBeVisible();
  await press(page, "되살리기");
  await expect(manuscript(page)).toHaveText("내 글. 처음 글");
  await expectKept(author, opened, "다른 곳의 글");
  expect(counted).toEqual([{ event: "editor.restore_offered", serverAhead: true }]);
});

test("버리면 되돌릴 수 있고, 새 챕터로 되살리면 지금 글이 그대로다", async ({
  page,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  await dieWriting(context, opened, { text: "내 글. " });
  await saveElsewhere(author, opened, paragraphs("다른 곳의 글"));
  await page.goto(opened.address);
  await press(page, "버리기");
  await expect(banner(page, LEFT)).toBeHidden();
  await expect(manuscript(page)).toHaveAttribute("contenteditable", "true");
  expect(await localDrafts(page)).toEqual([]);

  await press(page, "되돌리기");
  await expect(banner(page, AHEAD)).toBeVisible();
  await press(page, "새 챕터로 되살리기");
  await expect(banner(page, LEFT)).toBeHidden();
  await expect(manuscript(page)).toHaveText("다른 곳의 글");
  const [, made] = await chaptersOf(author, opened.projectId);
  expect(made).toMatchObject({ title: "1화 (다른 글)", isDraft: true });
  expect(await bodyOf(author, made!._id)).toContain("내 글. 처음 글");
  expect(await bodyOf(author, opened.chapterId)).toContain("다른 곳의 글");
});

test("한 챕터에 죽은 탭의 기록이 둘이면 둘 다 보고 고를 수 있다", async ({
  page,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  const first = await writeUnsaved(context, opened, { text: "먼저 쓴 글. " });
  const second = await writeUnsaved(context, opened, { text: "나중에 쓴 글. " });
  await first.close();
  await second.close();

  await page.goto(opened.address);
  await expect(page.getByText("이 밖에 1개 더 있습니다")).toBeVisible();
  await press(page, "보기");
  const dialog = page.getByRole("dialog", { name: "저장하지 못한 글" });
  const rows = dialog.getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("나중에 쓴 글. 처음 글");
  await expect(rows.last()).toContainText("먼저 쓴 글. 처음 글");
  await expectFits(page);

  await press(rows.last(), "되살리기");
  await expect(dialog).toBeHidden();
  await expect(manuscript(page)).toHaveText("먼저 쓴 글. 처음 글");
  // 남은 하나를 이어서 묻는다.
  await expect(banner(page, AHEAD)).toBeVisible();
  await expect(manuscript(page)).toHaveAttribute("contenteditable", "false");
  await expectFocusKept(page);
  await press(page, "되살리기");
  await expect(manuscript(page)).toHaveText("나중에 쓴 글. 처음 글");
  await expect(manuscript(page)).toHaveAttribute("contenteditable", "true");
  await expectKept(author, opened, "먼저 쓴 글.");
});

test("살아 있는 다른 탭의 글은 묻지 않다가 그 탭이 죽으면 묻는다", async ({
  page,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  const other = await writeUnsaved(context, opened, { text: "다른 탭의 글. " });
  await page.goto(opened.address);
  await expect(manuscript(page)).toHaveText("처음 글");
  // 기록을 살펴본 뒤에도 쓸 수 있다.
  await expect
    .poll(
      async () =>
        await page.evaluate(async () => (await navigator.locks.query()).pending?.length ?? 0),
    )
    .toBeGreaterThan(0);
  await expect(banner(page, LEFT)).toBeHidden();
  await expect(manuscript(page)).toHaveAttribute("contenteditable", "true");

  await other.close();
  await expect(banner(page, LEFT)).toBeVisible();
});

test("두 탭이 같은 챕터를 고치면 뒤의 탭에 배너가 뜨고, 「내 글로 저장」이 두 글을 다 남긴다", async ({
  page: one,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  const two = await context.newPage();
  await Promise.all([one.goto(opened.address), two.goto(opened.address)]);
  await expect(manuscript(one)).toHaveText("처음 글");
  await expect(manuscript(two)).toHaveText("처음 글");
  await Promise.all([write(one, "하나의 글. "), write(two, "둘의 글. ")]);
  // 어느 탭의 저장이 먼저 닿을지는 정해져 있지 않다.
  const isOneLate = async () => await banner(one, CONFLICT).isVisible();
  await expect
    .poll(async () => (await isOneLate()) || (await banner(two, CONFLICT).isVisible()))
    .toBe(true);
  const [late, early] = (await isOneLate())
    ? [{ page: one, text: "하나의 글. 처음 글" }, "둘의 글. 처음 글"]
    : [{ page: two, text: "둘의 글. 처음 글" }, "하나의 글. 처음 글"];
  const { page } = late;
  await expectFits(page);

  // 계속 쓸 수 있고 이 기기에 남는다.
  await write(page, "더 쓴 ");
  await expect.poll(async () => (await localDrafts(page)).join("")).toContain(`더 쓴 ${late.text}`);

  await tabTo(page, page.getByRole("button", { name: "내 글로 저장" }));
  await page.keyboard.press("Enter");
  await expect(banner(page, CONFLICT)).toBeHidden();
  await expect(manuscript(page)).toHaveText(`더 쓴 ${late.text}`);
  await expect(manuscript(page)).toBeFocused();
  expect(await bodyOf(author, opened.chapterId)).toContain(`더 쓴 ${late.text}`);
  await expectKept(author, opened, early);
  await expect.poll(async () => await localDrafts(page)).toEqual([]);
});

test("내 글을 새 챕터로 두고 불러온다. 만들다 실패하면 원래 글이 그대로다", async ({
  page,
  author,
}) => {
  const opened = await seedChapter(author);
  let isFailing = true;
  await page.routeWebSocket(/^wss?:/u, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const text = String(message);
      // 인자의 모양이 틀리면 서버가 거절한다.
      server.send(
        isFailing && CREATES.test(text) ? text.replace('"isDraft":true', '"isDraft":1') : message,
      );
    });
  });
  await page.goto(opened.address);
  await expect(manuscript(page)).toHaveText("처음 글");
  await write(page, "내 글. ");
  await saveElsewhere(author, opened, paragraphs("다른 탭의 글"));
  await expect(banner(page, CONFLICT)).toBeVisible();
  await press(page, "내 글은 새 챕터로 두고 불러오기");
  await expect(page.getByRole("alert")).toHaveText(
    "문제가 생겼습니다. 잠시 뒤에 다시 시도해 주세요.",
  );
  await expect(manuscript(page)).toHaveText("내 글. 처음 글");
  await expect(manuscript(page)).toHaveAttribute("contenteditable", "true");
  expect(await chaptersOf(author, opened.projectId)).toHaveLength(1);

  isFailing = false;
  await press(page, "내 글은 새 챕터로 두고 불러오기");
  await expect(banner(page, CONFLICT)).toBeHidden();
  await expect(manuscript(page)).toHaveText("다른 탭의 글");
  const [, made] = await chaptersOf(author, opened.projectId);
  expect(made).toMatchObject({ title: "1화 (다른 글)", isDraft: true });
  expect(await bodyOf(author, made!._id)).toContain("내 글. 처음 글");
  expect(await bodyOf(author, opened.chapterId)).toContain("다른 탭의 글");
});

test("저장되면 이 기기에 원고가 없다", async ({ page, author }) => {
  const opened = await seedChapter(author);
  await page.goto(opened.address);
  await expect(manuscript(page)).toHaveText("처음 글");
  await write(page, "저장될 글. ");
  await expect.poll(async () => (await localDrafts(page)).join("")).toContain("저장될 글.");
  await expect.poll(async () => await bodyOf(author, opened.chapterId)).toContain("저장될 글.");
  await expect.poll(async () => await localDrafts(page)).toEqual([]);
});

test("로그아웃하면 이 기기에 원고가 없다", async ({ page, context, author }) => {
  const opened = await seedChapter(author);
  const other = await writeUnsaved(context, opened, { text: "다른 탭의 글. " });
  await dieWriting(context, opened, { text: "남은 글. " });
  await page.goto("/");
  await expect(banner(page, "저장하지 못한 글이 1개 있습니다")).toBeVisible();
  await press(page, "계정");
  await page.getByRole("menuitem", { name: "로그아웃" }).press("Enter");
  await press(page, "지우고 로그아웃");
  await expect(page).toHaveURL(/\/login/u);
  await expect.poll(async () => await localDrafts(page)).toEqual([]);
  // 함께 열려 있던 탭의 글도 다음 사람에게 보이지 않는다.
  await expect(other.getByText("다른 탭의 글.")).toBeHidden();
  expect(await localDrafts(page)).toEqual([]);
});

test("로그아웃의 답이 오기 전에 다시 열어도 로그인 화면이고, 이 기기에 원고와 파일 이름이 없다", async ({
  page,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  await dieWriting(context, opened, { text: "남은 글. " });
  await page.goto("/");
  await expect(banner(page, "저장하지 못한 글이 1개 있습니다")).toBeVisible();
  await page.evaluate(() =>
    localStorage.setItem(
      "imports",
      JSON.stringify({ i1: { fileName: "봄밤.epub", at: Date.now() } }),
    ),
  );
  let asked = 0;
  // 끝내 답하지 않는다.
  await context.route("**/api/mutation", () => {
    asked += 1;
  });
  await press(page, "계정");
  await page.getByRole("menuitem", { name: "로그아웃" }).press("Enter");
  await press(page, "지우고 로그아웃");
  await expect(page).toHaveURL("/login");
  await expect.poll(() => asked).toBe(1);

  // 이 탭을 새로고침하면 요청이 끊기면서 로그인이 지워지기도 한다. 새 탭은 남은 로그인을 그대로 쓴다.
  const again = await context.newPage();
  await again.goto("/");
  await expect(again).toHaveURL("/login");
  expect(await localDrafts(page)).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("봄밤");
});

/** 첫 로그인 갱신의 답을 `answer` 할 때까지 잡아 둔다. 로그아웃에는 끝내 답하지 않는다. */
async function holdRefresh(context: BrowserContext) {
  const refreshing = Promise.withResolvers<void>();
  const answered = Promise.withResolvers<void>();
  let revoked = 0;
  await context.route(/\/api\/(?:mutation|action)$/u, async (route) => {
    const isRefresh = /refresh/iu.test(JSON.parse(route.request().postData() ?? "{}").path);
    if (isRefresh) {
      const response = await route.fetch();
      refreshing.resolve();
      await answered.promise;
      await route.fulfill({ response });
    } else {
      revoked += 1;
    }
  });
  return { refreshing: refreshing.promise, answer: answered.resolve, revoked: () => revoked };
}

const leftSession = async (page: Page): Promise<string[]> =>
  await page.evaluate(() => Object.keys(localStorage).filter((key) => /convexAuth/u.test(key)));

test("로그인을 갱신하던 중에 로그아웃해도, 늦게 온 새 로그인이 이 기기에 남지 않는다", async ({
  page,
  context,
  author,
}) => {
  await seedChapter(author);
  const { refreshing, answer, revoked } = await holdRefresh(context);
  await page.goto("/");
  await refreshing;
  await press(page, "계정");
  await page.getByRole("menuitem", { name: "로그아웃" }).press("Enter");
  await expect(page).toHaveURL("/login");
  answer();
  // 로그아웃은 갱신의 답을 받은 뒤에 나간다.
  await expect.poll(revoked).toBe(1);

  const again = await context.newPage();
  await again.goto("/");
  await expect(again).toHaveURL("/login");
  await expect.poll(async () => await leftSession(again)).toEqual([]);
});

test("다른 탭이 로그인을 갱신하던 중에 로그아웃하고 닫아도, 새로 연 화면이 다시 로그인되지 않는다", async ({
  page,
  context,
  author,
}) => {
  await seedChapter(author);
  const { refreshing, answer } = await holdRefresh(context);
  const other = await context.newPage();
  await other.goto("/");
  await refreshing;
  await page.goto("/");
  await press(page, "계정");
  await page.getByRole("menuitem", { name: "로그아웃" }).press("Enter");
  await expect(page).toHaveURL("/login");
  await page.close();

  const again = await context.newPage();
  await again.goto("/");
  await expect(again).toHaveURL("/login");
  const written = again.evaluate(
    async () =>
      await new Promise((resolve) => addEventListener("storage", resolve, { once: true })),
  );
  answer();
  // 화면을 곧바로 새로 읽으면 기다리던 것이 끊긴다.
  await written.catch(() => undefined);
  await expect(again.getByRole("button", { name: "Google로 계속하기" })).toBeVisible();
  await expect.poll(async () => await leftSession(again)).toEqual([]);
  await again.reload();
  await expect(again.getByRole("button", { name: "Google로 계속하기" })).toBeVisible();
});

test("원고를 지우는 도중에 탭을 닫아도 다시 열면 로그인 화면이고, 원고를 마저 지운다", async ({
  page,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  await dieWriting(context, opened, { text: "남은 글. " });
  const holder = await context.newPage();
  await holder.goto("/login");
  await page.goto("/");
  await expect(banner(page, "저장하지 못한 글이 1개 있습니다")).toBeVisible();
  await press(page, "계정");
  await page.getByRole("menuitem", { name: "로그아웃" }).press("Enter");
  await expect(page.getByRole("button", { name: "지우고 로그아웃" })).toBeVisible();
  const release = await holdDrafts(holder);
  await press(page, "지우고 로그아웃");
  await expect(page.getByRole("button", { name: "지우고 로그아웃" })).toBeDisabled();
  await page.close();

  const again = await context.newPage();
  await again.goto("/");
  await expect(again).toHaveURL("/login");
  await release();
  await expect.poll(async () => await localDrafts(again)).toEqual([]);
});

test("챕터 목록을 받지 못해 제목을 몰라도 쓴 글이 이 기기에 남는다", async ({
  page,
  context,
  author,
}) => {
  await failFunction(page, "chapters:list");
  await page.goto((await seedChapter(author)).address);
  await expect(page.getByText("챕터 목록을 불러오지 못했습니다.")).toBeVisible();
  // 저장이 가지 않게 한다.
  await context.setOffline(true);
  await write(page, "제목 모르고 쓴 글. ");
  await expect
    .poll(async () => await readDrafts(page))
    .toMatchObject([
      { doc: expect.stringContaining("제목 모르고 쓴 글."), title: "", isTitleUnsaved: false },
    ]);
});

test("버린 글은 로그아웃한 뒤에 되돌려도 이 기기에 남지 않는다", async ({
  page,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  await dieWriting(context, opened, { text: "버릴 글. " });
  const other = await context.newPage();
  await other.goto(opened.address);
  await press(other, "버리기");
  await expect(other.getByRole("button", { name: "되돌리기" })).toBeVisible();

  await page.goto("/");
  await press(page, "계정");
  await page.getByRole("menuitem", { name: "로그아웃" }).press("Enter");
  await expect(page).toHaveURL(/\/login/u);
  await press(other, "되돌리기");
  await expect(other.getByRole("button", { name: "되돌리기" })).toBeHidden();
  expect(await localDrafts(page)).toEqual([]);
});

const libraryNotice = (page: Page) => banner(page, "저장하지 못한 글이");

async function moveToTrash(page: Page): Promise<void> {
  await page
    .getByRole("banner")
    .getByRole("button", { name: "책 정보", exact: true })
    .press("Enter");
  await press(page, "휴지통으로 옮기기");
  await expect(page).toHaveURL("/");
}

test("쓰자마자 책을 휴지통으로 옮겨도 쓴 글이 서버에 있고, 되돌리면 이어서 쓴다", async ({
  page,
  author,
}) => {
  const opened = await seedChapter(author);
  await page.goto(opened.address);
  await write(page, "옮기기 직전의 글. ");
  await moveToTrash(page);
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeVisible();
  await expect.poll(async () => await localDrafts(page)).toEqual([]);
  await expect(libraryNotice(page)).toBeHidden();
  await press(page, "되돌리기");
  await expect
    .poll(async () => await bodyOf(author, opened.chapterId).catch(() => ""))
    .toContain("옮기기 직전의 글.");
  await page.getByRole("link", { name: /봄밤/u }).press("Enter");
  await write(page, "이어 쓴 글. ");
  await expect.poll(async () => await bodyOf(author, opened.chapterId)).toContain("이어 쓴 글.");
});

test("다른 기기에서 책을 휴지통으로 옮기면 못 보낸 글이 이 기기에 남고, 되살린 책을 열면 저장한다", async ({
  page,
  author,
}) => {
  const opened = await seedChapter(author);
  await page.goto(opened.address);
  await expect(manuscript(page)).toBeVisible();
  await write(page, "늦은 글. ");
  // 다른 기기에서 옮겼다. 이 탭의 글은 저장할 곳이 없어진다.
  await author.convex.mutation(api.trash.move, { projectId: opened.projectId });
  await expect(page.getByText("찾을 수 없습니다.")).toBeVisible();
  await expect.poll(async () => (await localDrafts(page)).join("")).toContain("늦은 글.");
  await author.convex.mutation(api.trash.restore, { projectId: opened.projectId });
  await page.getByRole("link", { name: "서재로" }).press("Enter");
  await page.getByRole("link", { name: /봄밤/u }).press("Enter");
  await expect(manuscript(page)).toBeVisible();
  await expect.poll(async () => await bodyOf(author, opened.chapterId)).toContain("늦은 글.");
});

test("쓰는 도중 챕터가 지워지면 이 탭의 글을 새 챕터로 되살린다", async ({ page, author }) => {
  const opened = await seedChapter(author);
  await page.goto(opened.address);
  await expect(manuscript(page)).toBeVisible();
  await author.convex.mutation(api.chapters.remove, { chapterId: opened.chapterId });
  await write(page, "지워진 뒤 쓴 글. ");
  await expect(banner(page, "에 쓰던 챕터가 지워졌습니다.")).toBeVisible();
  await press(page, "새 챕터로 되살리기");
  await expect(page).not.toHaveURL(new RegExp(opened.chapterId, "u"));
  await expect(manuscript(page)).toHaveText("지워진 뒤 쓴 글. 처음 글");
  await expect.poll(async () => await localDrafts(page)).toEqual([]);
  // 답한 글을 서재에서 또 묻지 않는다.
  await page.goto("/");
  await expect(page.getByText("봄밤").first()).toBeVisible();
  await expect(banner(page, "저장하지 못한 글이")).toBeHidden();
});

test("이 탭의 글을 서버가 받지 않으면, 다른 글을 묻는 동안에도 고칠 수 있다", async ({
  page,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  const other = await writeUnsaved(context, opened, { text: "다른 탭의 글. " });
  await page.goto(opened.address);
  await write(page, "가".repeat(TOO_LONG));
  await expect(page.getByText("저장할 수 없음", { exact: false }).first()).toBeVisible();
  await other.close();
  await expect(banner(page, LEFT)).toBeVisible();
  await expect(manuscript(page)).toHaveAttribute("contenteditable", "true");
  await press(page, "되살리기");
  await expect(page.getByText("지금 화면의 글을 저장하지 못해 되살릴 수 없습니다.")).toBeVisible();
  await expect(manuscript(page)).toHaveAttribute("contenteditable", "true");
});

/** 이 탭의 로그인을 푼다. 부르면 다시 로그인하는 함수를 준다. */
async function endSession(context: BrowserContext): Promise<() => Promise<void>> {
  const other = await context.newPage();
  await other.goto("/assets/none");
  const tokens = await other.evaluate(() => {
    const kept = Object.entries(localStorage).filter(([key]) => key.startsWith("__convexAuth"));
    for (const [key] of kept) {
      localStorage.removeItem(key);
    }
    return kept;
  });
  return async () => {
    await other.evaluate((kept) => {
      for (const [key, value] of kept) {
        localStorage.setItem(key, value);
      }
    }, tokens);
    await other.close();
  };
}

test("로그인이 풀린 채 쓴 글은 「다시 로그인」으로 페이지를 떠나도 이 기기에 남는다", async ({
  page,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  await page.goto(opened.address);
  await expect(manuscript(page)).toBeVisible();
  const signIn = await endSession(context);
  await page.bringToFront();
  await expect(page.getByRole("alert")).toContainText("쓰던 글은 이 기기에 남아 있습니다.");
  await titleOf(page).fill("풀린 채 고친 제목");
  await write(page, "풀린 채 쓴 글. ");
  // 다 남기기를 기다리지 않고 곧바로 누른다.
  await press(page, "다시 로그인");
  await expect(page).toHaveURL(/\/login/u);
  // Google 의 화면으로 떠나는 자리다.
  await page.goto("/assets/none");
  expect((await localDrafts(page)).join("")).toContain("풀린 채 쓴 글.");

  await signIn();
  await page.goto(opened.address);
  await expect(banner(page, LEFT)).toBeVisible();
  await press(page, "되살리기");
  await expect(manuscript(page)).toHaveText("풀린 채 쓴 글. 처음 글");
  await expect(titleOf(page)).toHaveValue("풀린 채 고친 제목");
  expect(await bodyOf(author, opened.chapterId)).toContain("풀린 채 쓴 글. 처음 글");
});

test("30일이 지난 기록은 지우고 묻지 않는다", async ({ page, context, author }) => {
  const opened = await seedChapter(author);
  await dieWriting(context, opened, { text: "오래된 글. " });
  await page.clock.setFixedTime(Date.now() + 31 * DAY);
  await page.goto(opened.address);
  await expect(manuscript(page)).toHaveText("처음 글");
  await expect.poll(async () => await localDrafts(page)).toEqual([]);
  await expect(banner(page, LEFT)).toBeHidden();
});

test("IndexedDB 를 막으면 상태 줄에 알리고 쓰기와 저장은 된다", async ({
  page,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  await page.addInitScript(() => {
    IDBFactory.prototype.open = () => {
      throw new DOMException("막힘", "SecurityError");
    };
  });
  await page.goto(opened.address);
  await expect(page.getByText(NO_BACKUP)).toBeVisible();
  await write(page, "그래도 쓴 글. ");
  await expect.poll(async () => await bodyOf(author, opened.chapterId)).toContain("그래도 쓴 글.");
  await expect(page.getByText(NO_BACKUP)).toBeVisible();

  // 저장하지 못한 글이 있으면 닫기 전에 묻는다.
  await context.setOffline(true);
  await write(page, "못 간 글. ");
  const asked = page.waitForEvent("dialog");
  await page.close({ runBeforeUnload: true });
  const question = await asked;
  expect(question.type()).toBe("beforeunload");
  await question.accept();
});

test("30초 넘게 밀린 저장을 원고 없이 한 번 센다", async ({ page, context, author }) => {
  const opened = await seedChapter(author);
  const counted = await tapSocket(page);
  await page.clock.install();
  await page.goto(opened.address);
  await expect(manuscript(page)).toHaveText("처음 글");
  await context.setOffline(true);
  await write(page, "끊긴 채 쓴 글. ");
  await expect(page.getByText("오프라인 · 이 기기에 보관 중").first()).toBeVisible();
  await page.clock.fastForward(31_000);
  await context.setOffline(false);
  await expect.poll(() => counted).toHaveLength(1);
  expect(counted).toEqual([
    { event: "editor.saves_delayed", chapters: 1, oldestMs: expect.any(Number) },
  ]);
  await expect.poll(async () => await bodyOf(author, opened.chapterId)).toContain("끊긴 채 쓴 글.");
});

test("남은 글이 많아도 창 안에서 모두 본다", async ({ page, context, author }) => {
  const opened = await seedChapter(author);
  const tab = await writeUnsaved(context, opened, { text: "남은 글. " });
  const [draft] = await readDrafts(tab);
  await readDrafts(
    tab,
    Array.from({ length: 40 }, (_, index) => ({ ...draft!, tabId: `dead-${index}` })),
  );
  await tab.close();
  await page.goto("/");
  await expect(banner(page, "저장하지 못한 글이 41개 있습니다")).toBeVisible();
  await press(page, "보기");
  const rows = page.getByRole("dialog").getByRole("listitem");
  await expect(rows).toHaveCount(41);
  await expect(rows.last()).not.toBeInViewport();
  await rows.last().getByRole("link", { name: "열기" }).focus();
  await expect(rows.last()).toBeInViewport();
});

test("지워진 챕터의 글을 서재에서 새 챕터로 되살리고, 사라진 이미지는 빼고 알린다", async ({
  page,
  context,
  author,
}) => {
  const opened = await seedChapter(author);
  const other = await seedChapter(author);
  // 다른 책의 이미지는 이 책에 없는 이미지다.
  const foreign = await seedImage(author, other.projectId);
  const tab = await writeUnsaved(context, opened, { text: "살릴 글. " });
  await leaveImage(tab, foreign);
  await tab.close();
  await author.convex.mutation(api.chapters.remove, { chapterId: opened.chapterId });

  await page.goto("/");
  await expect(banner(page, "저장하지 못한 글이 1개 있습니다")).toBeVisible();
  await expectFits(page);
  await tabTo(page, page.getByRole("button", { name: "보기", exact: true }));
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "저장하지 못한 글" });
  await expect(dialog.getByRole("listitem")).toContainText("에 쓰던 챕터가 지워졌습니다.");
  await expect(dialog.getByRole("listitem")).toContainText("봄밤");
  await expectFits(page);
  await tabTo(page, dialog.getByRole("button", { name: "새 챕터로 되살리기" }));
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(new RegExp(`/books/${opened.projectId}/chapters/`, "u"));
  await expect(manuscript(page)).toContainText("살릴 글. 처음 글");
  await expect(manuscript(page)).toContainText("그림 설명");
  await expect(page.getByText("이미지 1장은 되살리지 못했습니다.")).toBeVisible();
  const [made] = await chaptersOf(author, opened.projectId);
  expect(made).toMatchObject({ title: "1화", isDraft: false });
  await expect.poll(async () => await localDrafts(page)).toEqual([]);
});

test("휴지통에 있는 책의 글을 서재에서 새 책으로 되살린다", async ({ page, context, author }) => {
  const opened = await seedChapter(author);
  const image = await seedImage(author, opened.projectId);
  const tab = await writeUnsaved(context, opened, { text: "살릴 글. ", title: "고친 제목" });
  await leaveImage(tab, image);
  await tab.close();
  await author.convex.mutation(api.trash.move, { projectId: opened.projectId });

  await page.goto("/");
  await press(page, "보기");
  const dialog = page.getByRole("dialog", { name: "저장하지 못한 글" });
  await expect(dialog).toContainText("쓰던 책이 휴지통에 있거나 지워졌습니다.");
  await expect(dialog.getByRole("link", { name: "휴지통 보기" })).toBeVisible();
  await press(dialog, "새 책으로 되살리기");

  await expect(titleOf(page)).toHaveValue("고친 제목");
  await expect(manuscript(page)).toContainText("살릴 글. 처음 글");
  await expect(manuscript(page)).toContainText("그림 설명");
  await expect(page.getByText("이미지 1장은 되살리지 못했습니다.")).toBeVisible();
  const books = await author.convex.query(api.projects.list, {});
  expect(books).toMatchObject([{ title: "봄밤", language: "ko" }]);
  expect(books[0]?._id).not.toBe(opened.projectId);
});

test("「찾을 수 없습니다」 화면에도 그 챕터의 글이 있다", async ({ page, context, author }) => {
  const opened = await seedChapter(author);
  await dieWriting(context, opened, { text: "살릴 글. " });
  await author.convex.mutation(api.chapters.remove, { chapterId: opened.chapterId });
  await page.goto(opened.address);
  await expect(page.getByText("찾을 수 없습니다.")).toBeVisible();
  await expect(banner(page, "에 쓰던 챕터가 지워졌습니다.")).toBeVisible();

  await author.convex.mutation(api.trash.move, { projectId: opened.projectId });
  const again = await context.newPage();
  await again.goto(opened.address);
  await expect(again.getByRole("heading", { name: "찾을 수 없습니다." })).toBeVisible();
  await expect(banner(again, "쓰던 책이 휴지통에 있거나 지워졌습니다.")).toBeVisible();
  await expectFits(again);
  await press(again, "버리기");
  await expect(again.getByText("쓰던 글을 버렸습니다.")).toBeVisible();
  await expectFocusKept(again);
});

test("다른 작가에게는 보이지 않는다", async ({ context, author, stranger, openAs }) => {
  const opened = await seedChapter(author);
  const tab = await writeUnsaved(context, opened, { text: "남이 볼 수 없는 글. " });
  const drafts = await readDrafts(tab);
  await tab.close();
  const page = await openAs(stranger);
  await page.goto("/");
  await expect(page.getByText("아직 책이 없습니다.")).toBeVisible();
  await expect.poll(async () => await readDrafts(page, drafts)).toHaveLength(1);
  await page.reload();
  await expect(page.getByText("아직 책이 없습니다.")).toBeVisible();
  await expect(banner(page, "저장하지 못한 글이")).toBeHidden();
  await page.goto(opened.address);
  await expect(page.getByRole("heading", { name: "찾을 수 없습니다." })).toBeVisible();
  await expect(page.getByText("쓰던 책이")).toBeHidden();
  expect(await localDrafts(page)).toHaveLength(1);
});
