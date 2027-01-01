// @vitest-environment jsdom
/** 챕터마다 어디까지 바꿨는지. 서버와 이어진 것은 `e2e/replace.spec.ts` 가 본다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { CHAPTER_SCHEMA_VERSION, type ChapterDoc } from "@epub/chapter";
import type { Editor } from "@tiptap/core";
import type { ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, expect, it, vi } from "vitest";
import type { BookSession, FlushResult } from "../../contracts.js";
import type { StoredBody } from "../writing/body.js";
import { createBookBodies } from "../writing/bookBodies.js";
import { docOf } from "../writing/bookScan.js";
import { createImageUrls } from "../writing/imageUrls.js";
import { createManuscriptEditor } from "../writing/manuscriptEditor.js";
import { blocksIn, placesIn } from "./places.js";
import { type Replacement, type RewriteTarget, replaceInBook, undoInBook } from "./rewrite.js";

const id = (name: string) => name as Id<"chapters">;
const docWith = (text: string): ChapterDoc => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const bodyWith = (text: string, version = 1): StoredBody => ({
  ...{ doc: JSON.stringify(docWith(text)), docSchemaVersion: CHAPTER_SCHEMA_VERSION, version },
});

interface Edit {
  chapterId: Id<"chapters">;
  doc: string;
  baseVersion: number;
}

/** 챕터마다 글과 버전을 든 서버. */
function createServer(texts: Record<string, string>) {
  const saved = new Map(Object.entries(texts).map(([name, text]) => [name, bodyWith(text)]));
  const calls: { name: string; chapterId: string }[] = [];
  let isOnline = true;
  const answer = { beforeSave: async (_edit: Edit): Promise<void> => await Promise.resolve() };
  const convex = {
    connectionState: () => ({ isWebSocketConnected: isOnline }),
    mutation: async (ref: never, edit: Edit) => {
      calls.push({ name: getFunctionName(ref), chapterId: edit.chapterId });
      await answer.beforeSave(edit);
      const version = saved.get(edit.chapterId)?.version ?? 0;
      if (version !== edit.baseVersion) {
        return { stale: true, version };
      }
      saved.set(edit.chapterId, {
        ...{ doc: edit.doc, docSchemaVersion: CHAPTER_SCHEMA_VERSION, version: version + 1 },
      });
      return { stale: false, version: version + 1 };
    },
  } as unknown as ConvexReactClient;
  const textOf = (name: string): string => {
    const body = saved.get(name);
    return body === undefined ? "" : docOf(body).textContent;
  };
  return {
    ...{ convex, saved, calls, answer, textOf },
    disconnect: () => {
      isOnline = false;
    },
  };
}
type Server = ReturnType<typeof createServer>;

const closedBook = { current: null, statuses: new Map() } as unknown as BookSession;
const targetOf = ({ convex }: Server, book = closedBook): RewriteTarget => ({
  convex,
  latestBook: () => book,
  bodies: createBookBodies(
    async () => await Promise.resolve({ bodies: [], next: 0, isDone: true }),
  ),
});
const wanted = ({ saved }: Server, query: string): Replacement[] =>
  [...saved].map(([name, body]) => ({
    ...{ chapterId: id(name), body },
    places: placesIn(blocksIn(docOf(body)), query),
  }));
const run = { onProgress: vi.fn(), isStopped: () => false };

const editors: Editor[] = [];
/** `chapterId` 가 편집기에 열린 책. */
function openBook(server: Server, chapterId: string, flushed: FlushResult = "saved") {
  const body = server.saved.get(chapterId) ?? bodyWith("");
  const editor = createManuscriptEditor(
    JSON.parse(body.doc),
    createImageUrls(() => Promise.resolve([])),
  );
  editors.push(editor);
  const replaceBody = vi.fn();
  const current = {
    ...{ chapterId: id(chapterId), editor, baseVersion: body.version, replaceBody },
    flush: async () => await Promise.resolve(flushed),
    pause: () => editor.setEditable(false),
    resume: () => editor.setEditable(true),
  };
  const book = { current, statuses: new Map() } as unknown as BookSession;
  return { book, editor, replaceBody };
}

afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.destroy();
  }
  vi.clearAllMocks();
});

it("막힌 챕터를 건너뛰고 나머지를 바꾼 뒤, 챕터마다 까닭을 준다", async () => {
  const server = createServer({ a: "서윤", b: "서윤과 서윤", c: "서윤", d: "서윤" });
  const replacements = wanted(server, "서윤");
  server.saved.set("b", bodyWith("그 사이 고친 글", 2));
  server.answer.beforeSave = async ({ chapterId }) => {
    if (chapterId === "c") {
      throw new ConvexError({ code: "not-found" });
    }
    await Promise.resolve();
  };
  const { done, skipped } = await replaceInBook(targetOf(server), replacements, {
    ...{ ...run, replacement: "서연" },
  });
  expect(done.map(({ chapterId, count, version }) => [chapterId, count, version])).toEqual([
    ["a", 1, 2],
    ["d", 1, 2],
  ]);
  expect(skipped).toEqual([
    { chapterId: "b", count: 2, reason: "stale" },
    { chapterId: "c", count: 1, reason: "gone" },
  ]);
  expect(server.textOf("b")).toBe("그 사이 고친 글");
  expect(run.onProgress).toHaveBeenLastCalledWith(4);
});

it("바꾸면 상한을 넘는 챕터는 서버에 보내지 않는다", async () => {
  const server = createServer({ a: "가".repeat(1000) });
  const { done, skipped } = await replaceInBook(targetOf(server), wanted(server, "가"), {
    ...{ ...run, replacement: "긴".repeat(300) },
  });
  expect(done).toEqual([]);
  expect(skipped).toMatchObject([{ reason: "too-long" }]);
  expect(server.calls).toEqual([]);
});

it("도는 중에 끊기거나 멈추면 남은 챕터는 그대로 둔다", async () => {
  const names = Array.from({ length: 20 }, (_, index) => `${index}화`);
  const book = Object.fromEntries(names.map((name) => [name, "서윤"]));
  const cut = createServer(book);
  cut.answer.beforeSave = async () => await Promise.resolve(cut.disconnect());
  const offline = await replaceInBook(targetOf(cut), wanted(cut, "서윤"), {
    ...{ ...run, replacement: "서연" },
  });
  expect(offline.done.length).toBeLessThanOrEqual(4);
  expect(offline.done.length + offline.skipped.length).toBe(20);
  expect(new Set(offline.skipped.map(({ reason }) => reason))).toEqual(new Set(["offline"]));

  const server = createServer(book);
  const stopped = await replaceInBook(targetOf(server), wanted(server, "서윤"), {
    ...{ onProgress: vi.fn(), replacement: "서연" },
    isStopped: () => server.calls.length >= 6,
  });
  expect(stopped.done).toHaveLength(server.calls.length);
  expect(new Set(stopped.skipped.map(({ reason }) => reason))).toEqual(new Set(["stopped"]));
});

it("열린 챕터는 먼저 하고, 원고를 새 글로 바꾼 뒤 다시 쓸 수 있게 한다", async () => {
  const server = createServer({ a: "서윤", b: "서윤" });
  const { book, editor, replaceBody } = openBook(server, "b");
  const replacements = wanted(server, "서윤").map((one) =>
    one.chapterId === "b" ? { ...one, body: null } : one,
  );
  const target = targetOf(server, book);
  const { done } = await replaceInBook(target, replacements, {
    ...{ ...run, replacement: "서연" },
  });
  expect(server.calls.map(({ chapterId }) => chapterId)).toEqual(["b", "a"]);
  expect(replaceBody).toHaveBeenCalledWith(docWith("서연"), 2);
  expect(editor.isEditable).toBe(true);

  const undone = await undoInBook(targetOf(server), done, run);
  expect(undone.skipped).toEqual([]);
  expect([server.textOf("a"), server.textOf("b")]).toEqual(["서윤", "서윤"]);
});

it.each([
  ["stale", "conflict"],
  ["offline", "offline"],
  ["rejected", "rejected"],
] as const)("열린 챕터의 글을 저장하지 못했으면(%s) 바꾸지 않는다", async (flushed, reason) => {
  const server = createServer({ a: "서윤" });
  const { book, editor } = openBook(server, "a", flushed);
  const replacements = wanted(server, "서윤").map((one) => ({ ...one, body: null }));
  const { skipped } = await replaceInBook(targetOf(server, book), replacements, {
    ...{ ...run, replacement: "서연" },
  });
  expect(skipped).toMatchObject([{ reason }]);
  expect(server.calls).toEqual([]);
  expect(editor.isEditable).toBe(true);
});

it("찾은 뒤에 챕터를 열어도 글이 그대로면 바꾸고, 바뀌었으면 원고를 멈추지 않고 둔다", async () => {
  const server = createServer({ a: "서윤" });
  const replacements = wanted(server, "서윤");
  const same = openBook(server, "a");
  const { done } = await replaceInBook(targetOf(server, same.book), replacements, {
    ...{ ...run, replacement: "서연" },
  });
  expect(done).toHaveLength(1);
  expect(same.replaceBody).toHaveBeenCalledWith(docWith("서연"), 2);

  const changed = openBook(server, "a");
  const setEditable = vi.spyOn(changed.editor, "setEditable");
  const { skipped } = await replaceInBook(targetOf(server, changed.book), replacements, {
    ...{ ...run, replacement: "서연" },
  });
  expect(skipped).toMatchObject([{ reason: "stale" }]);
  expect(setEditable).not.toHaveBeenCalled();
});

it("복구를 묻느라 읽기만 하는 원고는 풀지도 바꾸지도 않는다", async () => {
  const server = createServer({ a: "서윤" });
  const { book, editor } = openBook(server, "a");
  editor.setEditable(false);
  const replacements = wanted(server, "서윤").map((one) => ({ ...one, body: null }));
  const { skipped } = await replaceInBook(targetOf(server, book), replacements, {
    ...{ ...run, replacement: "서연" },
  });
  expect(skipped).toMatchObject([{ reason: "locked" }]);
  expect(editor.isEditable).toBe(false);
});

it("쓰다가 옮겨 온 챕터에 저장하지 못한 글이 남았으면 바꾸지 않는다", async () => {
  const server = createServer({ a: "서윤" });
  const book = {
    current: null,
    statuses: new Map([["a", { kind: "offline" }]]),
    flushAll: async () =>
      await Promise.resolve({ unsaved: [{ chapterId: "a", reason: "offline" }] }),
  } as unknown as BookSession;
  const { skipped } = await replaceInBook(targetOf(server, book), wanted(server, "서윤"), {
    ...{ ...run, replacement: "서연" },
  });
  expect(skipped).toMatchObject([{ reason: "offline" }]);
  expect(server.calls).toEqual([]);
});
