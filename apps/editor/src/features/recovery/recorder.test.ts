// @vitest-environment jsdom
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChapterSession, SaveStatus } from "../../contracts.js";
import { createImageUrls } from "../writing/imageUrls.js";
import { createManuscriptEditor } from "../writing/manuscriptEditor.js";
import { BOOK, CHAPTER, fakeTabs, paragraph, USER } from "./fakes.js";
import { MemoryStore } from "./memoryStore.js";
import { createRecorder, type DraftContext, type Recorder } from "./recorder.js";

const CONTEXT: DraftContext = {
  ...{ userId: USER, projectId: BOOK },
  ...{ bookTitle: "봄밤", language: "ko", title: "1화" },
};
const SAVED: SaveStatus = { kind: "saved", savedAt: 1 };
const nothing = () => undefined;

let store: MemoryStore;
let recorder: Recorder;
const onDelayed = vi.fn();
const opened: ChapterSession[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  onDelayed.mockClear();
  store = new MemoryStore();
  recorder = createRecorder({ store, tabs: fakeTabs(), onDelayed });
});
afterEach(() => {
  recorder.stop();
  for (const { editor } of opened.splice(0)) {
    editor.destroy();
  }
  vi.useRealTimers();
});

const open = (given: Partial<ChapterSession> = {}): ChapterSession => {
  const session: ChapterSession = {
    chapterId: CHAPTER,
    editor: createManuscriptEditor(
      paragraph("처음"),
      createImageUrls(async () => await Promise.resolve([])),
    ),
    ...{ status: SAVED, baseVersion: 1, titleDraft: null },
    isUnsaved: () => false,
    flush: async () => await Promise.resolve("saved" as const),
    ...{ replaceBody: nothing, pause: nothing, resume: nothing },
    ...given,
  };
  opened.push(session);
  return session;
};
const type = ({ editor }: ChapterSession, text: string) => editor.commands.insertContentAt(1, text);
const written = async () => await vi.advanceTimersByTimeAsync(0);
const settle = async (status: SaveStatus, chapterId = CHAPTER) => {
  recorder.settle(new Map([[chapterId, status]]));
  await written();
};
const drafts = () => [...store.drafts.values()];
const leaves = () => {
  const event = new Event("beforeunload", { cancelable: true });
  globalThis.dispatchEvent(event);
  return !event.defaultPrevented;
};

it("고칠 때마다 비추고 저장되면 지운다", async () => {
  const session = open();
  recorder.follow(session, CONTEXT);
  await written();
  expect(drafts()).toEqual([]);

  type(session, "하나 ");
  type(session, "둘 ");
  await written();
  expect(drafts()).toMatchObject([
    { ...CONTEXT, chapterId: CHAPTER, tabId: "mine", baseVersion: 1, isTitleUnsaved: false },
  ]);
  expect(drafts()[0]?.doc).toContain("둘 하나 처음");
  expect(recorder.hasUnsaved()).toBe(true);

  await settle(SAVED);
  expect(drafts()).toEqual([]);
  expect(recorder.hasUnsaved()).toBe(false);
});

it("제목만 고쳐도 비추고, 바탕 버전이 오르면 고쳐 적는다", async () => {
  const session = open();
  recorder.follow(session, CONTEXT);
  recorder.follow({ ...session, titleDraft: "새 제목" }, CONTEXT);
  await written();
  expect(drafts()).toMatchObject([{ title: "새 제목", isTitleUnsaved: true, baseVersion: 1 }]);
  recorder.follow({ ...session, titleDraft: "새 제목", baseVersion: 2 }, CONTEXT);
  await written();
  expect(drafts()).toMatchObject([{ baseVersion: 2 }]);
  recorder.follow({ ...session, baseVersion: 2 }, CONTEXT);
  await written();
  expect(drafts()).toEqual([]);
});

it("숨은 챕터의 편집기가 닫히면 저장된 것이다", async () => {
  const session = open();
  recorder.follow(session, CONTEXT);
  type(session, "하나");
  await written();
  expect(drafts()).toHaveLength(1);
  session.editor.destroy();
  await written();
  expect(drafts()).toEqual([]);
  expect(recorder.hasUnsaved()).toBe(false);
});

const closeUnsaved = async () => {
  const session = open({ isUnsaved: () => true });
  recorder.follow(session, CONTEXT);
  type(session, "하나 ");
  await written();
  return async () => {
    session.editor.destroy();
    await written();
  };
};

it("저장할 챕터가 없어져 닫히면 답할 때까지 글을 남긴다", async () => {
  const close = await closeUnsaved();
  await close();
  await settle(SAVED, "other" as Id<"chapters">);
  expect(drafts()).toHaveLength(1);
  expect(drafts()[0]?.doc).toContain("하나 처음");
  expect(recorder.hasUnsaved()).toBe(true);
  recorder.release(CHAPTER);
  await written();
  expect(drafts()).toEqual([]);
  expect(recorder.hasUnsaved()).toBe(false);
});

it("답한 뒤나 로그아웃한 뒤에 닫히면 남은 글이 없다", async () => {
  const closeAnswered = await closeUnsaved();
  recorder.release(CHAPTER);
  await closeAnswered();
  expect(drafts()).toEqual([]);
  const closeLeft = await closeUnsaved();
  recorder.stop();
  await closeLeft();
  expect(recorder.hasUnsaved()).toBe(false);
});

it("남길 수 없으면 알리고, 저장하지 못한 글이 있을 때만 탭을 닫기 전에 묻는다", async () => {
  store.isBroken = true;
  const onBackup = vi.fn();
  recorder.subscribe(onBackup);
  const session = open();
  recorder.follow(session, CONTEXT);
  await written();
  expect(recorder.backup()).toBe("off");
  expect(onBackup).toHaveBeenCalledTimes(1);
  expect(leaves()).toBe(true);
  type(session, "하나");
  await written();
  expect(leaves()).toBe(false);

  // 공간이 다시 생기면 거둔다.
  store.isBroken = false;
  type(session, "둘");
  await written();
  expect(recorder.backup()).toBe("on");
  expect(leaves()).toBe(true);
});

it("로그아웃하면 남기지 않는다", async () => {
  const session = open();
  recorder.follow(session, CONTEXT);
  recorder.stop();
  type(session, "하나");
  await written();
  expect(drafts()).toEqual([]);
  expect(recorder.backup()).toBe("off");
});

it("로그인이 풀린 사이 다른 작가가 로그인해도 쓴 사람의 글로 남긴다", async () => {
  const session = open();
  recorder.follow(session, CONTEXT);
  recorder.follow(session, { ...CONTEXT, userId: "other" as Id<"users"> });
  type(session, "하나");
  await written();
  expect(drafts().map(({ userId }) => userId)).toEqual([USER]);
});

it("30초 넘게 밀렸다가 이어지면 한 번 세고, 5분 안에는 또 세지 않는다", async () => {
  const other = "other" as Id<"chapters">;
  const sessions = [open(), open({ chapterId: other })];
  const all = (status: SaveStatus) =>
    recorder.settle(new Map([CHAPTER, other].map((chapterId) => [chapterId, status])));
  const delay = async (ms: number) => {
    for (const session of sessions) {
      recorder.follow(session, CONTEXT);
      type(session, "글");
    }
    all({ kind: "offline" });
    await vi.advanceTimersByTimeAsync(ms);
    all({ kind: "retrying" });
    all({ kind: "saving" });
    all(SAVED);
    await written();
  };
  await delay(30_000);
  expect(onDelayed).not.toHaveBeenCalled();
  await delay(31_000);
  expect(onDelayed.mock.calls).toEqual([[{ chapters: 2, oldestMs: 31_000 }]]);
  await delay(60_000);
  expect(onDelayed).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  await delay(40_000);
  expect(onDelayed).toHaveBeenCalledTimes(2);
});

it("이미 끊긴 뒤에 쓰기 시작한 것도 센다", async () => {
  const session = open();
  recorder.follow(session, CONTEXT);
  await settle({ kind: "offline" });
  await vi.advanceTimersByTimeAsync(60_000);
  type(session, "하나");
  await vi.advanceTimersByTimeAsync(31_000);
  await settle(SAVED);
  expect(onDelayed.mock.calls).toEqual([[{ chapters: 1, oldestMs: 31_000 }]]);
});

it("고친 것이 없으면 끊겨도 밀린 것이 아니다", async () => {
  recorder.follow(open(), CONTEXT);
  await settle({ kind: "offline" });
  await vi.advanceTimersByTimeAsync(60_000);
  await settle(SAVED);
  expect(onDelayed).not.toHaveBeenCalled();
});

it("한 챕터를 남기지 못하면 다른 챕터를 남겨도 알림을 거두지 않는다", async () => {
  const other = "other" as Id<"chapters">;
  const first = open();
  const second = open({ chapterId: other });
  recorder.follow(first, CONTEXT);
  recorder.follow(second, CONTEXT);
  store.isBroken = true;
  type(first, "하나");
  await written();
  store.isBroken = false;
  type(second, "둘");
  await written();
  expect(recorder.backup()).toBe("off");
  expect(leaves()).toBe(false);
  type(first, "셋");
  await written();
  expect(recorder.backup()).toBe("on");
});

it("지워진 챕터의 글에 답하면 남은 글이 없다", async () => {
  const session = open({ titleDraft: "고친 제목" });
  recorder.follow(session, CONTEXT);
  type(session, "하나");
  await written();
  recorder.release(CHAPTER);
  await written();
  expect(recorder.hasUnsaved()).toBe(false);
  expect(drafts()).toEqual([]);
});
