// @vitest-environment jsdom
import type { ChapterDoc } from "@epub/chapter";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChapterSession, FlushResult } from "../../contracts.js";
import { createImageUrls } from "../writing/imageUrls.js";
import { createManuscriptEditor, replaceDoc } from "../writing/manuscriptEditor.js";
import {
  answerFailure,
  keepMine,
  moveMine,
  restoreAsBook,
  restoreAsChapter,
  restoreHere,
} from "./answers.js";
import { otherTitle } from "./draft.js";
import { BOOK, CHAPTER, draftOf, FakeServer, fakeTabs, notFound, paragraph } from "./fakes.js";
import { MemoryStore } from "./memoryStore.js";
import { findOffers } from "./offers.js";
import { excerptOf } from "./offerText.js";

let store: MemoryStore;
let server: FakeServer;
let session: ChapterSession;
let flushed: FlushResult;
const did: string[] = [];

beforeEach(() => {
  store = new MemoryStore();
  server = new FakeServer();
  flushed = "saved";
  did.length = 0;
  const editor = createManuscriptEditor(
    paragraph("화면의 글"),
    createImageUrls(async () => await Promise.resolve([])),
  );
  session = {
    ...{ chapterId: CHAPTER, editor, baseVersion: 1, titleDraft: null },
    status: { kind: "stale" },
    isUnsaved: () => true,
    flush: async () => await Promise.resolve(flushed),
    replaceBody: (doc, version) => {
      did.push(`replace ${version}`);
      replaceDoc(editor, doc);
    },
    pause: () => did.push("pause"),
    resume: () => did.push("resume"),
  };
});
afterEach(() => session.editor.destroy());

const shown = () => session.editor.state.doc.textContent;
const stored = () => server.chapters.get(CHAPTER)!;
const withImages = (...sources: string[]): string => {
  const doc: ChapterDoc = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "글" }] },
      ...sources.map((src) => ({
        type: "image" as const,
        attrs: { src, alt: "" },
        content: [{ type: "text" as const, text: `${src} 설명` }],
      })),
    ],
  };
  return JSON.stringify(doc);
};
const failureOf = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    return answerFailure(error);
  }
  throw new Error("실패하지 않았다");
};

it("내 글로 저장하면 서버의 최신 버전 위에 저장하고 밀려난 글을 남긴다", async () => {
  stored().version = 9;
  await keepMine(server, session);
  expect(did).toEqual(["pause", "replace 10", "resume"]);
  expect(stored().doc).toContain("화면의 글");
  expect(server.kept.join("")).toContain("서버의 글");
  expect(server.memos).toEqual(["다른 곳의 글 대신 저장"]);
});

it("내 글로 저장하는 사이 또 바뀌었으면 아무것도 바꾸지 않는다", async () => {
  server.beforeSave = () => {
    stored().version += 1;
  };
  await failureOf(keepMine(server, session));
  expect(did).toEqual(["pause", "resume"]);
  expect(shown()).toBe("화면의 글");
  expect(stored().doc).toContain("서버의 글");
});

it("끊겨 있으면 시작하지 않는다", async () => {
  server.online = false;
  expect(await failureOf(keepMine(server, session))).toContain("서버와 끊겨 있습니다");
  expect(did).toEqual([]);
});

const move = async () => await moveMine(server, session, { projectId: BOOK, title: "1화" });

it("새 챕터를 만들다 실패하면 원래 글이 그대로 있다", async () => {
  server.createFailure = new Error("끊김");
  await failureOf(move());
  expect(shown()).toBe("화면의 글");
  expect(did).toEqual(["pause", "resume"]);
  expect(server.chapters.size).toBe(1);
});

it("새 챕터를 만든 뒤 서버의 글을 못 받으면, 다시 눌러도 또 만들지 않는다", async () => {
  const getBody = vi.spyOn(server, "getBody").mockRejectedValueOnce(new Error("끊김"));
  await failureOf(move());
  expect(shown()).toBe("화면의 글");
  const { chapterId, isOriginalGone } = await move();
  expect(isOriginalGone).toBe(false);
  expect(server.chapters.size).toBe(2);
  expect(server.chapters.get(chapterId)).toMatchObject({
    ...{ title: "1화 (다른 글)", isDraft: true },
    doc: expect.stringContaining("화면의 글"),
  });
  expect(shown()).toBe("서버의 글");
  getBody.mockRestore();
});

it("원래 챕터가 지워졌으면 글을 새 챕터에 두고 저장할 것으로 남기지 않는다", async () => {
  server.chapters.delete(CHAPTER);
  const { chapterId, isOriginalGone } = await move();
  expect(isOriginalGone).toBe(true);
  expect(server.chapters.get(chapterId)?.doc).toContain("화면의 글");
  expect(did).toEqual(["pause", "replace 1", "resume"]);
});

it("옮길 기록을 남기지 못하면 죽은 탭의 기록을 지우지 않는다", async () => {
  server.rejects = (doc) => (doc.includes("너무 긴 글") ? "text-too-long" : null);
  const draft = draftOf("너무 긴 글");
  await store.put(draft);
  vi.spyOn(store, "put").mockRejectedValue(new DOMException("가득 참", "QuotaExceededError"));
  await failureOf(restoreHere({ store, server, tabs: fakeTabs() }, session, draft));
  expect([...store.drafts.values()]).toEqual([draft]);
});

it("찾은 뒤에 더 쓴 글을 되살린다", async () => {
  const draft = draftOf("먼저");
  await store.put(draftOf("먼저 쓰고 더 쓴 글"));
  const { chapterId } = await restoreAsChapter(
    { store, server },
    { draft, situation: "no-chapter" },
  );
  expect(server.chapters.get(chapterId)?.doc).toContain("더 쓴 글");
});

it("새 챕터를 만든 뒤 기록을 지우지 못해도 되살린 것이다", async () => {
  vi.spyOn(store, "remove").mockRejectedValue(new Error("막힘"));
  await restoreAsChapter({ store, server }, { draft: draftOf("글"), situation: "no-chapter" });
  expect(server.chapters.size).toBe(2);
});

it("너무 긴 글은 까닭을 말하고 두 글을 그대로 둔다", async () => {
  replaceDoc(session.editor, paragraph("가".repeat(250_001)));
  expect(await failureOf(keepMine(server, session))).toContain("챕터가 너무 깁니다");
  expect(await failureOf(move())).toContain("챕터가 너무 깁니다");
  expect(stored().doc).toContain("서버의 글");
  expect(server.chapters.size).toBe(1);
});

it("붙인 말까지 300자를 넘으면 원래 제목의 뒤를 줄인다", () => {
  const title = otherTitle("🌸".repeat(300));
  expect(Array.from(title)).toHaveLength(300);
  expect(title.endsWith("🌸 (다른 글)")).toBe(true);
  expect(otherTitle(" ")).toBe("제목 없음 (다른 글)");
});

const restore = async (draft = draftOf("되살릴 글")) => {
  await store.put(draft);
  return await restoreHere({ store, server, tabs: fakeTabs() }, session, draft);
};

it("되살리면 글과 제목이 서버에 가고 기록이 지워진다", async () => {
  await restore(draftOf("되살릴 글", { title: "고친 제목", isTitleUnsaved: true }));
  expect(stored()).toMatchObject({ title: "고친 제목", version: 2 });
  expect(shown()).toBe("되살릴 글");
  expect(server.kept.join("")).toContain("서버의 글");
  expect(store.drafts.size).toBe(0);
});

it("제목만 되살릴 때는 새 버전을 만들지 않는다", async () => {
  await restore(draftOf("서버의 글", { title: "고친 제목", isTitleUnsaved: true }));
  expect(stored()).toMatchObject({ title: "고친 제목", version: 1 });
});

it("이 탭의 글을 저장하지 못했으면 되살리지 않는다", async () => {
  flushed = "offline";
  await failureOf(restore());
  // 풀어 주어야 고칠 수 있다.
  expect(did).toEqual(["pause", "resume"]);
  expect(stored().version).toBe(1);
  expect(store.drafts.size).toBe(1);
});

it("되살리는 사이 다른 곳이 저장해도 그 글까지 남기고 되살린다", async () => {
  server.beforeSave = () => {
    server.beforeSave = null;
    stored().version += 1;
    stored().doc = JSON.stringify(paragraph("끼어든 글"));
  };
  await restore();
  expect(shown()).toBe("되살릴 글");
  expect(server.kept.join("")).toContain("끼어든 글");
});

it("없는 이미지만 빼고 캡션을 남기고 뺀 수를 준다", async () => {
  server.images.add("있음");
  const doc = withImages("있음", "없음1", "없음2");
  expect(await restore(draftOf("", { doc }))).toEqual({ omittedImages: 2 });
  expect(shown()).toBe("글있음 설명없음1 설명없음2 설명");
  expect(stored().doc.match(/"image"/gu)).toHaveLength(1);
});

it("서버가 받지 않는 글은 서버의 글을 남긴 뒤 원고에 돌려놓는다", async () => {
  server.rejects = (doc) => (doc.includes("너무 긴 글") ? "text-too-long" : null);
  await restore(draftOf("너무 긴 글"));
  expect(did).toEqual(["pause", "replace 2"]);
  // 죽은 탭의 기록을 지우기 전에 이 탭의 기록으로 옮긴다.
  expect([...store.drafts.values()]).toMatchObject([
    { tabId: "mine", baseVersion: 2, doc: expect.stringContaining("너무 긴 글") },
  ]);
  expect(shown()).toBe("너무 긴 글");
  expect(stored().doc).toContain("서버의 글");
  expect(server.kept.join("")).toContain("서버의 글");
});

it("챕터가 없으면 같은 제목의 새 챕터로, 서버가 앞섰으면 초안으로 되살린다", async () => {
  const draft = draftOf("되살릴 글");
  const gone = await restoreAsChapter({ store, server }, { draft, situation: "no-chapter" });
  expect(server.chapters.get(gone.chapterId)).toMatchObject({ title: "1화", isDraft: false });
  const beside = await restoreAsChapter({ store, server }, { draft, situation: "ahead" });
  expect(server.chapters.get(beside.chapterId)).toMatchObject({
    ...{ title: "1화 (다른 글)", isDraft: true },
  });
});

it("새 책으로 되살리면 옛 책의 이미지를 모두 뺀다", async () => {
  const draft = draftOf("", { doc: withImages("a", "b", "a") });
  const { projectId, chapterId, omittedImages } = await restoreAsBook(
    { store, server },
    { draft, situation: "no-book" },
  );
  expect(omittedImages).toBe(2);
  expect(server.books.get(projectId)).toEqual({ title: "봄밤", language: "ko" });
  expect(server.chapters.get(chapterId)?.doc).toContain("a 설명");
  expect(server.chapters.get(chapterId)?.doc).not.toContain('"image"');
});

it("새 책에 들어갈 수 없는 글이면 빈 책을 만들지 않는다", async () => {
  const draft = draftOf("가".repeat(250_001));
  await store.put(draft);
  expect(
    await failureOf(restoreAsBook({ store, server }, { draft, situation: "no-book" })),
  ).toContain("챕터가 너무 깁니다");
  expect(server.books.size).toBe(1);
  expect(store.drafts.size).toBe(1);
});

it("새 책을 만든 뒤 챕터를 만들다 실패하면, 다음에는 그 책에 되살린다", async () => {
  const draft = draftOf("되살릴 글");
  await store.put(draft);
  server.books.delete(BOOK);
  server.createFailure = notFound();
  // 화면이 다시 찾아 새 책의 제안으로 바꾼다.
  const heard = vi.fn();
  store.listen(heard);
  await failureOf(restoreAsBook({ store, server }, { draft, situation: "no-book" }));
  expect(heard).toHaveBeenCalledWith({ kind: "answered" });

  server.createFailure = null;
  const sources = { store, server, tabs: fakeTabs() };
  const { offers } = await findOffers(sources, draft.userId, () => true);
  expect(offers.map(({ situation }) => situation)).toEqual(["no-chapter"]);
  const { projectId } = await restoreAsChapter(sources, offers[0]!);
  expect([...server.books.keys()]).toEqual([projectId]);
  expect(store.drafts.size).toBe(0);
});

it("오류의 코드 대신 문구를 보인다", () => {
  expect(answerFailure(new ConvexError({ code: "project-limit-reached" }))).toContain("20권");
  expect(answerFailure(new Error("비밀"))).not.toContain("비밀");
});

it("글의 앞부분은 문단 사이만 띄운다", () => {
  const text = (value: string) => ({ type: "text" as const, text: value });
  const bold = { ...text("봄"), marks: [{ type: "bold" as const }] };
  const doc: ChapterDoc = {
    type: "doc",
    content: [
      { type: "paragraph", content: [bold, text("밤에")] },
      { type: "paragraph", content: [text("비")] },
    ],
  };
  expect(excerptOf(draftOf("", { doc: JSON.stringify(doc) }))).toBe("봄밤에 비");
  expect(excerptOf(draftOf("가".repeat(100)))).toBe(`${"가".repeat(80)}…`);
});
