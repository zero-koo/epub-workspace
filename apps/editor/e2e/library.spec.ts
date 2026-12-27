import { Buffer } from "node:buffer";
import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { expect, type Locator, type Page } from "@playwright/test";
import { expectAccessible } from "./support/accessibility.js";
import type { Author } from "./support/authors.js";
import { seedBook } from "./support/books.js";
import { seedImage } from "./support/images.js";
import { test } from "./support/test.js";
import { atEachWidth } from "./support/widths.js";

const FULL = "책은 20권까지 둘 수 있습니다. 쓰지 않는 책을 휴지통으로 옮겨 주세요.";
const CHAPTER_ADDRESS = /\/books\/[^/]+\/chapters\/(?<chapterId>[^/?]+)$/u;
const MAX_TABS = 60;
/** 표지의 서명 주소가 죽는 시간(15분)보다 길다. */
const PAST_EXPIRY = "16:00";

const tile = (page: Page, title: string) =>
  page.getByRole("main").getByRole("listitem").filter({ hasText: title });

const choose = async (page: Page, title: string, item: string) => {
  await tile(page, title).getByRole("button", { name: "더 보기" }).press("Enter");
  await page.getByRole("menuitem", { name: item }).press("Enter");
};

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

const seedCover = async (author: Author, title: string): Promise<Id<"projects">> => {
  const { projectId } = await seedBook(author, { title });
  const coverAssetId = await seedImage(author, projectId, { kind: "cover" });
  await author.convex.mutation(api.projects.save, { projectId, coverAssetId });
  return projectId;
};

const isDrawn = async (image: Locator) =>
  await image.evaluate((element) => (element as HTMLImageElement).naturalWidth > 0);

test("빈 서재에서 키보드만으로 새 책을 만들면 「1화」의 주소로 간다", async ({ page, author }) => {
  await page.goto("/");
  await expect(page.getByText("아직 책이 없습니다.")).toBeVisible();
  await tabTo(page, page.getByRole("banner").getByRole("button", { name: "새 책" }));
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "새 책" });
  await expect(dialog.getByLabel("제목")).toBeFocused();
  await expect(dialog.getByRole("combobox", { name: "언어" })).toContainText("한국어");

  // 제목은 비울 수 없다.
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("제목을 적어 주세요.")).toBeVisible();
  await page.keyboard.type("봄밤");
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(CHAPTER_ADDRESS);
  const [book] = await author.convex.query(api.projects.list, {});
  expect(book).toMatchObject({ title: "봄밤", language: "ko" });
  const chapters = await author.convex.query(api.chapters.list, { projectId: book!._id });
  expect(chapters).toMatchObject([{ title: "1화" }]);
  expect(CHAPTER_ADDRESS.exec(page.url())?.groups?.chapterId).toBe(chapters[0]?._id);
});

test("챕터를 만들다 실패하면 챕터가 없는 책이 열리고 다시 만들 수 있다", async ({ page }) => {
  let isFailing = true;
  await page.routeWebSocket(/\/sync$/u, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const sent = JSON.parse(String(message)) as {
        type: string;
        udfPath?: string;
        requestId?: number;
      };
      if (isFailing && sent.type === "Mutation" && sent.udfPath === "chapters:create") {
        const { requestId } = sent;
        const answer = { type: "MutationResponse", requestId, success: false, logLines: [] };
        socket.send(JSON.stringify({ ...answer, result: "Server Error" }));
      } else {
        server.send(message);
      }
    });
  });
  await page.goto("/");
  await page.getByRole("banner").getByRole("button", { name: "새 책" }).press("Enter");
  await page.getByLabel("제목").fill("봄밤");
  await page.getByRole("button", { name: "만들기" }).press("Enter");
  await expect(page.getByText("챕터가 없습니다.")).toBeVisible();
  await expect(page).toHaveURL(/\/books\/[^/]+$/u);

  isFailing = false;
  await page.getByRole("button", { name: "새 챕터" }).press("Enter");
  await expect(page).toHaveURL(CHAPTER_ADDRESS);
});

test("키보드만으로 책을 휴지통으로 옮기고 되돌린다", async ({ page, author }) => {
  await seedBook(author, { title: "봄밤" });
  await seedBook(author, { title: "나무" });
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("link")).toHaveText(["나무", "봄밤"]);
  await tabTo(page, tile(page, "봄밤").getByRole("button", { name: "더 보기" }));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "열기" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(page.getByRole("menuitem", { name: "휴지통으로 옮기기" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(page.getByText("『봄밤』을 휴지통으로 옮겼습니다.")).toBeVisible();
  await expect(tile(page, "봄밤")).toBeHidden();
  // 초점이 있던 칸이 없어졌으므로 화면의 제목에서 이어진다.
  await expect(page.getByRole("heading", { name: "서재" })).toBeFocused();
  expect(await author.convex.query(api.trash.list, {})).toHaveLength(1);

  await tabTo(page, page.getByRole("button", { name: "되돌리기" }));
  await page.keyboard.press("Enter");
  await expect(tile(page, "봄밤")).toBeVisible();
  expect(await author.convex.query(api.trash.list, {})).toEqual([]);
});

test("책을 누르면 열린다", async ({ page, author }) => {
  const { projectId, chapterIds } = await seedBook(author, {
    title: "봄밤",
    chapters: [{ title: "1화" }],
  });
  await page.goto("/");
  // 표지 자리를 눌러도 링크다.
  const link = tile(page, "봄밤").getByRole("link");
  const box = (await tile(page, "봄밤").boundingBox())!;
  const isLink = await link.evaluate(
    (element, [x, y]) => document.elementFromPoint(x, y) === element,
    [box.x + 40, box.y + 60] as const,
  );
  expect(isLink).toBe(true);
  await link.press("Enter");
  await expect(page).toHaveURL(`/books/${projectId}/chapters/${chapterIds[0]}`);
});

test("책이 20권이면 새 책이 막히고, 그 사이 찬 자리도 서버의 답으로 알린다", async ({
  page,
  author,
}) => {
  await Promise.all(Array.from({ length: 19 }, async () => await seedBook(author)));
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(19);
  await page.getByRole("button", { name: "새 책" }).press("Enter");
  await page.getByLabel("제목").fill("스물한 번째");
  // 다른 탭에서 스무 번째 책을 만들었다.
  await seedBook(author);
  await page.getByRole("button", { name: "만들기" }).press("Enter");
  await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(FULL);
  await page.getByRole("button", { name: "그만두기" }).press("Enter");
  await page.getByRole("button", { name: "버리기" }).press("Enter");
  await expect(page.getByRole("dialog")).toBeHidden();

  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(20);
  await page.getByRole("button", { name: "새 책" }).press("Enter");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(FULL);
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(await author.convex.query(api.projects.list, {})).toHaveLength(20);
});

test("표지 주소가 죽으면 창에 돌아올 때 새로 받아 다시 보인다", async ({ page, author }) => {
  await seedCover(author, "봄밤");
  await page.clock.install();
  await page.goto("/");
  const cover = tile(page, "봄밤").getByRole("presentation");
  await expect.poll(async () => await isDrawn(cover)).toBe(true);
  const before = await cover.getAttribute("src");

  // 10분이 지나지 않았으면 그대로 쓴다.
  await page.clock.fastForward("05:00");
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await expect(cover).toHaveAttribute("src", before!);

  await page.clock.fastForward(PAST_EXPIRY);
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await expect(cover).not.toHaveAttribute("src", before!);
  await expect.poll(async () => await isDrawn(cover)).toBe(true);
});

test("그림이 열리지 않으면 주소를 한 번 새로 받는다", async ({ page, author }) => {
  await seedCover(author, "봄밤");
  const refused: string[] = [];
  // 처음 받은 주소만 죽었다.
  await page.route(/signature=/u, async (route) => {
    const url = route.request().url();
    if (refused.length === 0 || refused.includes(url)) {
      refused.push(url);
      await route.fulfill({ status: 403 });
    } else {
      await route.continue();
    }
  });
  await page.goto("/");
  const cover = tile(page, "봄밤").getByRole("presentation");
  await expect.poll(async () => await isDrawn(cover)).toBe(true);
  expect(refused).toHaveLength(1);
});

test("표지 하나를 끝내 못 받아도 제목으로 대신하고 나머지 책이 보인다", async ({
  page,
  author,
}) => {
  await seedBook(author, { title: "표지 없음" });
  await seedCover(author, "좋은 표지");
  const badId = await seedCover(author, "나쁜 표지");
  const bad = (await author.convex.query(api.projects.get, { projectId: badId })).coverAssetId!;
  const [badUrl = ""] = await author.convex.action(api.assets.getUrls, { assetIds: [bad] });
  const badPath = new URL(badUrl).pathname;
  let asked = 0;
  await page.route(
    ({ pathname }) => pathname === badPath,
    async (route) => {
      asked += 1;
      await route.fulfill({ status: 403 });
    },
  );
  await page.goto("/");
  await expect
    .poll(async () => await isDrawn(tile(page, "좋은 표지").getByRole("presentation")))
    .toBe(true);
  await expect.poll(() => asked).toBe(2);
  await expect(tile(page, "나쁜 표지").getByRole("presentation")).toHaveCount(0);
  await expect(tile(page, "나쁜 표지").getByText("나쁜 표지")).toHaveCount(2);
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(3);
  // 계속 죽어 있어도 되풀이해 묻지 않는다.
  await page.evaluate(() => globalThis.dispatchEvent(new Event("focus")));
  await expect(tile(page, "나쁜 표지").getByRole("presentation")).toHaveCount(0);
  expect(asked).toBe(2);
});

test("EPUB 이 아닌 파일을 고르면 까닭을 알린다", async ({ page }) => {
  await page.goto("/");
  const choosing = page.waitForEvent("filechooser");
  await page.getByRole("banner").getByRole("button", { name: "가져오기" }).press("Enter");
  await (await choosing).setFiles({
    name: "표지.png",
    mimeType: "image/png",
    buffer: Buffer.from("x"),
  });
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "EPUB 파일이 아니거나 파일이 깨졌습니다.",
  );
});

test("계정 메뉴에서 화면색을 바꾸고 단축키 표를 열고 로그아웃한다", async ({ page }) => {
  await page.goto("/");
  const account = page.getByRole("button", { name: "계정" });
  await tabTo(page, account);
  await page.keyboard.press("Enter");
  await page.getByRole("menuitemradio", { name: "어둡게" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");

  await account.press("Enter");
  await expect(page.getByRole("menuitemradio", { name: "어둡게" })).toBeChecked();
  await page.getByRole("menuitem", { name: "단축키" }).press("Enter");
  await expect(page.getByRole("dialog", { name: "단축키" })).toContainText("바로 저장");
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();

  await account.press("Enter");
  await page.getByRole("menuitem", { name: "로그아웃" }).press("Enter");
  await expect(page).toHaveURL("/login");
  await page.goto("/");
  await expect(page).toHaveURL("/login");
});

test("빈 서재, 책이 있는 서재, 메뉴와 새 책 창에 접근성 위반이 없고 가로로 밀리지 않는다", async ({
  page,
  author,
}) => {
  // 나타나는 도중의 흐린 글은 대비를 잴 수 없다.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const look = async () =>
    await atEachWidth(page, async () => {
      await expectAccessible(page);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - globalThis.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  await page.goto("/");
  await expect(page.getByText("아직 책이 없습니다.")).toBeVisible();
  await look();

  await seedCover(author, "봄밤");
  await seedBook(author, { title: "띄어쓰지않은아주긴제목".repeat(20) });
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(2);
  await look();

  await choose(page, "봄밤", "휴지통으로 옮기기");
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeVisible();
  await page.getByRole("button", { name: "계정" }).press("Enter");
  await expectAccessible(page);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "새 책" }).press("Enter");
  await look();
});
