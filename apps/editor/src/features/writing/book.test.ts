// @vitest-environment jsdom
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type ChapterDoc, validateShape } from "@epub/chapter";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SaveRejected } from "./autosaver.js";
import { type Book, createBook } from "./book.js";
import type { OpenChapter } from "./openChapter.js";
import type { WritingServer } from "./server.js";

const id = (value: string) => value as Id<"chapters">;
const [A, B, C] = [id("a"), id("b"), id("c")];

const paragraph = (text: string): ChapterDoc => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const textOf = (doc: string) =>
  validateShape(JSON.parse(doc))
    .content.map((node) => JSON.stringify(node))
    .join("")
    .match(/"text":"(?<text>[^"]*)"/u)?.groups?.text ?? "";

interface Stored {
  doc: string;
  version: number;
  title: string;
}

/** 버전을 지키는 가짜 서버. 진짜처럼 구독이 저장의 답보다 먼저 온다. */
function fakeServer() {
  const chapters = new Map<string, Stored>(
    [A, B, C].map((key) => [
      key,
      { doc: JSON.stringify(paragraph(`${key} 처음`)), version: 1, title: key },
    ]),
  );
  const versionListeners = new Map<string, Set<(version: number) => void>>();
  const connectionListeners = new Set<() => void>();
  const state = {
    isOnline: true,
    delay: 0,
    /** 다음 저장이 던질 것. 챕터마다 있다. */
    failures: new Map<string, () => Error>(),
    bodySchemaVersion: 1,
    openFailure: null as Error | null,
    openDelays: new Map<string, number>(),
  };
  const saves: { chapterId: string; text: string; baseVersion: number }[] = [];
  const wait = (ms: number) =>
    ms === 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
  const at = (chapterId: string) => chapters.get(chapterId)!;
  const announce = () => {
    for (const listener of connectionListeners) {
      listener();
    }
  };

  const store = (chapterId: string, doc: string) => {
    const chapter = at(chapterId);
    chapter.doc = doc;
    chapter.version += 1;
    for (const listener of versionListeners.get(chapterId) ?? []) {
      listener(chapter.version);
    }
  };

  const server: WritingServer = {
    getBody: async (chapterId) => {
      await wait(state.openDelays.get(chapterId) ?? 0);
      if (state.openFailure !== null) {
        throw state.openFailure;
      }
      const { doc, version } = at(chapterId);
      return { doc, docSchemaVersion: state.bodySchemaVersion, version };
    },
    save: async ({ chapterId, doc, baseVersion }) => {
      saves.push({ chapterId, text: textOf(doc), baseVersion });
      announce();
      await wait(state.delay);
      // Convex 는 답이 와도 연결이 바뀐 것처럼 알린다.
      queueMicrotask(announce);
      const failure = state.failures.get(chapterId);
      if (failure !== undefined) {
        throw failure();
      }
      if (at(chapterId).version !== baseVersion) {
        return { stale: true, version: at(chapterId).version };
      }
      store(chapterId, doc);
      return { stale: false, version: baseVersion + 1 };
    },
    rename: async (chapterId, title) => {
      await wait(state.delay);
      at(chapterId).title = title;
    },
    watchVersion: (chapterId, listener) => {
      const listeners = versionListeners.get(chapterId) ?? new Set();
      versionListeners.set(chapterId, listeners.add(listener));
      return () => listeners.delete(listener);
    },
    getImageUrls: (assetIds) => Promise.resolve(assetIds.map((asset) => `https://blob/${asset}`)),
    isOnline: () => state.isOnline,
    watchConnection: (listener) => {
      connectionListeners.add(listener);
      return () => connectionListeners.delete(listener);
    },
  };
  return {
    server,
    state,
    saves,
    at,
    /** 다른 탭이 저장한다. */
    saveElsewhere: (chapterId: string, text: string) =>
      store(chapterId, JSON.stringify(paragraph(text))),
    connect: (isOnline: boolean) => {
      state.isOnline = isOnline;
      announce();
    },
    watchers: () => connectionListeners.size,
  };
}

let fake: ReturnType<typeof fakeServer>;
let book: Book;
const onReloaded = vi.fn();

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const current = (): OpenChapter => {
  const { view } = book.current();
  if (view.kind !== "open") {
    throw new Error(`열리지 않았다: ${view.kind}`);
  }
  return view.chapter;
};
const show = async (chapterId: Id<"chapters"> | null) => {
  book.show(chapterId);
  await pass(0);
};
const type = (text: string) => current().session().editor.commands.insertContentAt(1, text);
const shownText = () => current().session().editor.state.doc.textContent;
const status = () => current().session().status;

beforeEach(() => {
  vi.useFakeTimers();
  onReloaded.mockClear();
  fake = fakeServer();
  book = createBook({ server: fake.server, onReloaded });
});
afterEach(async () => {
  await show(null);
  vi.useRealTimers();
});

describe("챕터를 연다", () => {
  it("본문을 받을 때까지 불러오는 중이고, 받으면 편집기가 있다", async () => {
    book.show(A);
    expect(book.current().view).toEqual({ kind: "loading" });
    await pass(0);
    expect(shownText()).toBe("a 처음");
    expect(status()).toEqual({ kind: "saved", savedAt: null });
  });

  it("못 받으면 실패이고, 다시 하면 열린다", async () => {
    fake.state.openFailure = new Error("끊김");
    await show(A);
    expect(book.current().view).toEqual({ kind: "failed" });
    fake.state.openFailure = null;
    book.retry();
    await pass(0);
    expect(shownText()).toBe("a 처음");
  });

  it("더 새 버전에서 쓴 글과 없는 챕터를 구별한다", async () => {
    fake.state.bodySchemaVersion = 99;
    await show(A);
    expect(book.current().view).toEqual({ kind: "newer" });
    fake.state.openFailure = new ConvexError({ code: "not-found" });
    await show(B);
    expect(book.current().view).toEqual({ kind: "missing" });
  });

  it("늦게 온 앞 챕터의 본문을 새 챕터에 보이지 않는다", async () => {
    fake.state.openDelays.set(A, 500);
    book.show(A);
    await show(B);
    await pass(1000);
    expect(shownText()).toBe("b 처음");
  });
});

describe("저장", () => {
  it("멈추면 저장하고, 내 저장이 올린 번호를 다른 곳의 저장으로 여기지 않는다", async () => {
    await show(A);
    type("하나 ");
    await pass(800);
    expect(textOf(fake.at(A).doc)).toBe("하나 a 처음");
    expect(current().session().baseVersion).toBe(2);
    type("둘 ");
    await pass(800);
    expect(fake.saves.map(({ baseVersion }) => baseVersion)).toEqual([1, 2]);
    expect(status()).toMatchObject({ kind: "saved" });
    expect(onReloaded).not.toHaveBeenCalled();
  });

  it("고친 것이 없을 때 다른 탭이 저장하면 새 본문이 보이고, 그 위에 이어서 저장한다", async () => {
    await show(A);
    fake.saveElsewhere(A, "다른 탭의 글");
    await pass(0);
    expect(shownText()).toBe("다른 탭의 글");
    expect(onReloaded).toHaveBeenCalledOnce();
    expect(fake.saves).toHaveLength(0);
    type("이어 ");
    await pass(800);
    expect(textOf(fake.at(A).doc)).toBe("이어 다른 탭의 글");
  });

  it("고친 것이 있을 때 다른 탭이 저장하면 덮지 않고 멈춘다", async () => {
    await show(A);
    type("내 글 ");
    fake.saveElsewhere(A, "다른 탭의 글");
    await pass(60_000);
    expect(status()).toEqual({ kind: "stale" });
    expect(shownText()).toBe("내 글 a 처음");
    expect(textOf(fake.at(A).doc)).toBe("다른 탭의 글");
    expect(await current().session().flush()).toBe("stale");
  });

  it.each([
    ["번호를 먼저 알아도", 0],
    ["보내는 동안 올라가도", 500],
  ])(
    "서버의 글이 내가 마지막으로 저장한 글 그대로면 번호만 오른 것이다. %s 이어서 저장한다",
    async (_, delay) => {
      await show(A);
      type("하나 ");
      await pass(800);
      type("둘 ");
      fake.state.delay = delay;
      await pass(delay === 0 ? 0 : 900);
      // 이 탭이 남긴 수동 저장은 글을 바꾸지 않고 번호만 올린다.
      fake.saveElsewhere(A, "하나 a 처음");
      await pass(5000);
      expect(status()).toMatchObject({ kind: "saved" });
      expect(textOf(fake.at(A).doc)).toBe("둘 하나 a 처음");
      expect(current().session().baseVersion).toBe(fake.at(A).version);
    },
  );

  it("번호가 오른 까닭을 묻다 끊기면 다음 저장 때 다시 묻는다", async () => {
    await show(A);
    type("내 글 ");
    fake.state.openFailure = new Error("끊김");
    fake.saveElsewhere(A, "a 처음");
    await pass(900);
    expect(status()).toMatchObject({ kind: "retrying" });
    fake.state.openFailure = null;
    await pass(5000);
    expect(textOf(fake.at(A).doc)).toBe("내 글 a 처음");
  });

  it("휴지통에 있던 책을 되살려 다시 열면, 저장할 곳이 없던 글을 저장한다", async () => {
    await show(A);
    type("늦은 글 ");
    fake.state.failures.set(A, () => new SaveRejected({ kind: "rejected", code: "not-found" }));
    await show(null);
    await pass(1000);
    expect(book.current().statuses.get(A)).toEqual({ kind: "rejected", code: "not-found" });
    fake.state.failures.clear();
    await show(A);
    book.wake();
    await pass(1000);
    expect(textOf(fake.at(A).doc)).toBe("늦은 글 a 처음");
    expect(status()).toMatchObject({ kind: "saved" });
  });

  it("멈춘 챕터는 서버의 글로 바꾸면 다시 저장한다", async () => {
    await show(A);
    type("내 글 ");
    fake.saveElsewhere(A, "다른 탭의 글");
    current().session().replaceBody(paragraph("다른 탭의 글"), 2);
    expect(status()).toEqual({ kind: "saved", savedAt: null });
    type("또 ");
    await pass(800);
    expect(textOf(fake.at(A).doc)).toBe("또 다른 탭의 글");
  });

  it("멈춰 둔 동안에는 고칠 수 없고 서버의 새 글을 따라가지 않는다", async () => {
    await show(A);
    const { pause, resume, editor } = current().session();
    pause();
    expect(editor.isEditable).toBe(false);
    expect(current().isPaused()).toBe(true);
    fake.saveElsewhere(A, "다른 탭의 글");
    await pass(1000);
    expect(shownText()).toBe("a 처음");
    resume();
    await pass(0);
    expect(editor.isEditable).toBe(true);
    expect(shownText()).toBe("다른 탭의 글");
  });

  it("끊기면 오프라인이고, 이어지면 저장한다", async () => {
    await show(A);
    fake.connect(false);
    expect(status()).toEqual({ kind: "offline" });
    type("끊긴 채 ");
    await pass(10_000);
    expect(fake.saves).toHaveLength(0);
    fake.connect(true);
    await pass(0);
    expect(textOf(fake.at(A).doc)).toBe("끊긴 채 a 처음");
  });

  it("25만 자를 넘기면 서버에 보내지 않고 거절하고, 줄이면 저장한다", async () => {
    await show(A);
    type("가".repeat(250_000));
    await pass(800);
    expect(status()).toEqual({ kind: "rejected", code: "text-too-long" });
    expect(current().bodyRejection()).toEqual({ kind: "rejected", code: "text-too-long" });
    expect(shownText()).toHaveLength(250_004);
    expect(fake.saves).toHaveLength(0);
    current().session().editor.commands.deleteRange({ from: 1, to: 200_001 });
    await pass(800);
    expect(status()).toMatchObject({ kind: "saved" });
    expect(textOf(fake.at(A).doc)).toHaveLength(50_004);
  });

  it("창이 가려지면 바로 보낸다", async () => {
    await show(A);
    type("급히 ");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await pass(0);
    expect(fake.saves).toHaveLength(1);
    vi.restoreAllMocks();
  });

  it("제목은 800ms 뒤나 바로 보내고, 상태에 함께 보인다", async () => {
    await show(A);
    current().title.change("새 제목");
    expect(current().session().titleDraft).toBe("새 제목");
    expect(status()).toEqual({ kind: "saving" });
    await pass(800);
    expect(fake.at(A).title).toBe("새 제목");
    expect(current().session().titleDraft).toBeNull();
    current().title.change("또 다른 제목");
    current().title.hurry();
    await pass(0);
    expect(fake.at(A).title).toBe("또 다른 제목");
  });
});

describe("챕터를 옮긴다", () => {
  it("빨리 옮겨 다녀도 글이 제 챕터에만 저장된다", async () => {
    fake.state.delay = 300;
    for (const chapterId of [A, B, C, A, B, C]) {
      // biome-ignore lint/performance/noAwaitInLoops: 차례로 옮긴다
      await show(chapterId);
      type(`${chapterId}!`);
    }
    await pass(10_000);
    for (const chapterId of [A, B, C]) {
      expect(textOf(fake.at(chapterId).doc)).toBe(`${chapterId}!${chapterId}!${chapterId} 처음`);
    }
    expect(fake.saves.every(({ chapterId, text }) => text.startsWith(chapterId))).toBe(true);
  });

  it("저장하지 못한 챕터는 옮긴 뒤에도 남아 다시 하고, 돌아오면 그 글이 있다", async () => {
    fake.state.failures.set(A, () => new Error("서버 오류"));
    await show(A);
    type("못 간 ");
    await show(B);
    await pass(5000);
    expect(book.current().statuses.get(A)).toEqual({ kind: "retrying" });
    await show(A);
    expect(shownText()).toBe("못 간 a 처음");
    await show(B);
    fake.state.failures.clear();
    await pass(30_000);
    expect(textOf(fake.at(A).doc)).toBe("못 간 a 처음");
    expect(book.current().statuses.get(A)).toMatchObject({ kind: "saved" });
  });

  it("둘이 함께 실패해도 서로를 깨우지 않고 1초부터 두 배씩 쉰다", async () => {
    fake.state.delay = 50;
    for (const chapterId of [A, B]) {
      fake.state.failures.set(chapterId, () => new Error("서버 오류"));
      // biome-ignore lint/performance/noAwaitInLoops: 차례로 옮긴다
      await show(chapterId);
      type("못 간 ");
    }
    await pass(60_000);
    // 0, 1, 3, 7, 15, 31초쯤에 한 번씩이다.
    for (const chapterId of [A, B]) {
      expect(fake.saves.filter((save) => save.chapterId === chapterId)).toHaveLength(6);
    }
  });

  it("고친 것 없이 끊긴 채 떠난 챕터는 오프라인으로 남지 않는다", async () => {
    await show(A);
    fake.connect(false);
    await show(B);
    expect(book.current().statuses.get(A)).toEqual({ kind: "saved", savedAt: null });
  });

  it("버리면 저장하지 못한 글도 남지 않고 더 보내지 않는다", async () => {
    fake.state.failures.set(A, () => new Error("서버 오류"));
    await show(A);
    type("못 간 ");
    await show(B);
    book.discard();
    const sent = fake.saves.length;
    await pass(60_000);
    expect(fake.saves).toHaveLength(sent);
    expect(fake.watchers()).toBe(0);
    await show(A);
    expect(shownText()).toBe("a 처음");
  });

  it("지운 챕터는 저장하지 못한 글이 있어도 버린다", async () => {
    fake.state.failures.set(
      A,
      () => new SaveRejected({ kind: "rejected", code: "too-many-images" }),
    );
    await show(A);
    type("못 간 ");
    await pass(800);
    await show(B);
    expect((await book.flushAll()).unsaved).toEqual([{ chapterId: A, reason: "rejected" }]);
    book.keepOnly([B, C]);
    expect((await book.flushAll()).unsaved).toEqual([]);
    expect(book.current().statuses.has(A)).toBe(false);
  });

  it("보고 있는 챕터를 다른 곳에서 지우면 옮길 때까지 글을 남긴다", async () => {
    fake.state.failures.set(A, () => new SaveRejected({ kind: "rejected", code: "not-found" }));
    await show(A);
    type("못 간 ");
    book.keepOnly([B, C]);
    await pass(800);
    expect(shownText()).toBe("못 간 a 처음");
    expect((await book.flushAll()).unsaved).toEqual([{ chapterId: A, reason: "rejected" }]);
    await show(B);
    expect((await book.flushAll()).unsaved).toEqual([]);
    expect(book.current().statuses.has(A)).toBe(false);
  });

  it("화면을 떠나도 저장이 끝날 때까지 이어지고, 끝나면 듣기를 멈춘다", async () => {
    fake.state.delay = 500;
    await show(A);
    type("떠나며 ");
    await show(null);
    expect(fake.watchers()).toBe(1);
    await pass(500);
    expect(textOf(fake.at(A).doc)).toBe("떠나며 a 처음");
    expect(fake.watchers()).toBe(0);
  });
});

describe("책을 모두 저장한다", () => {
  const editAll = async () => {
    fake.connect(false);
    for (const chapterId of [A, B, C]) {
      // biome-ignore lint/performance/noAwaitInLoops: 차례로 옮긴다
      await show(chapterId);
      type("고침 ");
    }
    fake.state.isOnline = true;
  };

  it("고친 챕터 셋이 모두 저장된다", async () => {
    await editAll();
    const result = book.flushAll();
    await pass(0);
    expect(await result).toEqual({ unsaved: [] });
    for (const chapterId of [A, B, C]) {
      expect(textOf(fake.at(chapterId).doc)).toBe(`고침 ${chapterId} 처음`);
    }
  });

  it("하나가 거절되면 그 챕터만 답에 있다", async () => {
    await editAll();
    fake.state.failures.set(
      B,
      () => new SaveRejected({ kind: "rejected", code: "too-many-images" }),
    );
    const result = book.flushAll();
    await pass(0);
    expect(await result).toEqual({ unsaved: [{ chapterId: B, reason: "rejected" }] });
    expect(fake.at(C).version).toBe(2);
  });
});

describe("한글을 조합하는 동안", () => {
  it("다른 탭의 글은 조합이 끝난 뒤에 불러온다", async () => {
    await show(A);
    const { editor } = current().session();
    const { dom } = editor.view;
    dom.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    expect(editor.view.composing).toBe(true);
    fake.saveElsewhere(A, "다른 탭의 글");
    await pass(10);
    expect(shownText()).toBe("a 처음");
    dom.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    await pass(100);
    expect(shownText()).toBe("다른 탭의 글");
  });
});
