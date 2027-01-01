// @vitest-environment jsdom
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type ChapterDoc, parseChapter } from "@epub/chapter";
import type { ConvexReactClient } from "convex/react";
import { expect, it, vi } from "vitest";
import type { ChapterSession, FlushResult } from "../../contracts.js";
import { createImageUrls } from "./imageUrls.js";
import { createManuscriptEditor } from "./manuscriptEditor.js";
import type { OpenChapter } from "./openChapter.js";
import { splitAtCursor, tailTitle } from "./splitting.js";

const text = (value: string) => ({ content: [{ type: "text", text: value }] });
const docOf = (...content: object[]) => parseChapter(JSON.stringify({ type: "doc", content }));
const paragraph = docOf({ type: "paragraph", ...text("글") });
const headed = (value: string) =>
  docOf({ type: "heading", attrs: { level: 2 }, ...text(value) }, { type: "paragraph" });

it("뒤쪽 글이 제목으로 시작하면 그 글이 새 챕터의 제목이다", () => {
  expect(tailTitle(headed("둘째 이야기"), "1화")).toBe("둘째 이야기");
  expect(tailTitle(headed(" "), "1화")).toBe("1화 (2)");
  expect(tailTitle(docOf(...paragraph.content, ...headed("둘째 이야기").content), "1화")).toBe(
    "1화 (2)",
  );
});

it("제목에 달린 각주 표시는 챕터 제목에 들지 않는다", () => {
  const noted = docOf(
    {
      ...{ type: "heading", attrs: { level: 1 } },
      content: [
        { type: "text", text: "제1장" },
        { type: "text", text: "1", marks: [{ type: "footnote", attrs: { id: "a" } }] },
      ],
    },
    { type: "footnote_block", attrs: { id: "a" }, content: [{ type: "paragraph" }] },
  );
  expect(tailTitle(noted, "1화")).toBe("제1장");
});

it("아니면 원래 제목에 번호를 붙이고, 이미 번호가 있으면 올린다", () => {
  const titles = ["1화", "1화 (2)", "봄 (상)", "", "(2)"];
  expect(titles.map((title) => tailTitle(paragraph, title))).toEqual([
    ...["1화 (2)", "1화 (3)", "봄 (상) (2)", "", "(2) (2)"],
  ]);
});

it("서버가 받는 300자를 넘지 않고 번호는 잘리지 않는다", () => {
  expect(tailTitle(paragraph, "𠮷".repeat(300))).toBe(`${"𠮷".repeat(296)} (2)`);
  expect(Array.from(tailTitle(headed("가".repeat(400)), "1화"))).toHaveLength(300);
});

/** `at` 에 커서를 두고 나눈다. */
async function splitOpen(
  doc: ChapterDoc,
  at: number,
  { flushed = "saved", answer }: { flushed?: FlushResult; answer?: object } = {},
) {
  const editor = createManuscriptEditor(
    doc,
    createImageUrls(async () => await Promise.resolve([])),
  );
  editor.commands.setTextSelection(at);
  const replaceBody = vi.fn();
  const resume = vi.fn();
  const session = {
    ...{ chapterId: "c" as Id<"chapters">, editor, baseVersion: 3, titleDraft: null },
    ...{ flush: async () => await Promise.resolve(flushed), replaceBody, pause: vi.fn(), resume },
  } as unknown as ChapterSession;
  const mutation = vi.fn().mockResolvedValue(answer);
  const convex = { mutation, connectionState: () => ({ isWebSocketConnected: true }) };
  const outcome = await splitAtCursor(
    convex as unknown as ConvexReactClient,
    { session: () => session } as OpenChapter,
    "1화",
  );
  editor.destroy();
  return { outcome, mutation, replaceBody, resume };
}

const two = docOf({ type: "paragraph", ...text("하나") }, { type: "paragraph", ...text("둘") });

it("나누면 원고에 앞쪽 글만 남기고 새 챕터를 알린다", async () => {
  const { outcome, mutation, replaceBody } = await splitOpen(two, 5, {
    answer: { stale: false, version: 4, chapterId: "새것" },
  });
  expect(outcome).toEqual({ kind: "split", chapterId: "새것", hasHistory: true });
  expect(mutation.mock.calls[0]?.[1]).toMatchObject({
    ...{ chapterId: "c", baseVersion: 3, title: "1화 (2)" },
    tail: JSON.stringify(docOf({ type: "paragraph", ...text("둘") })),
  });
  expect(replaceBody).toHaveBeenCalledExactlyOnceWith(
    docOf({ type: "paragraph", ...text("하나") }),
    4,
  );
});

it("문단의 가운데에서 나눠도 정렬과 첨자가 양쪽에 남는다", async () => {
  const styled = (...content: object[]) =>
    docOf({ type: "paragraph", attrs: { align: "center" }, content });
  const sup = { type: "text", text: "2", marks: [{ type: "superscript" }] };
  const sub = { type: "text", text: "3", marks: [{ type: "subscript" }] };
  const [before, after] = [
    { type: "text", text: "x" },
    { type: "text", text: "y" },
  ];
  const { mutation, replaceBody } = await splitOpen(styled(before, sup, after, sub), 3, {
    answer: { stale: false, version: 4, chapterId: "새것" },
  });
  expect(mutation.mock.calls[0]?.[1]).toMatchObject({ tail: JSON.stringify(styled(after, sub)) });
  expect(replaceBody).toHaveBeenCalledExactlyOnceWith(styled(before, sup), 4);
});

it("보내기 전이나 보낸 뒤에 다른 곳의 글이 앞선 것을 알면 원고를 그대로 둔다", async () => {
  const before = await splitOpen(two, 5, { flushed: "stale" });
  expect(before.mutation).not.toHaveBeenCalled();
  const after = await splitOpen(two, 5, { answer: { stale: true, version: 9 } });
  for (const { outcome, replaceBody, resume } of [before, after]) {
    expect(resume).toHaveBeenCalledOnce();
    expect(outcome).toMatchObject({
      kind: "failed",
      message: expect.stringContaining("다른 곳에서 먼저 저장한 글이 있어"),
    });
    expect(replaceBody).not.toHaveBeenCalled();
  }
});

const noted = docOf(
  { type: "paragraph", ...text("글") },
  {
    ...{ type: "footnote_block", attrs: { id: "a" } },
    content: [{ type: "paragraph", ...text("각주") }],
  },
);
/** 저장할 수 없는 글이라 `parseChapter` 를 지나지 못한다. */
const tooLong = {
  type: "doc",
  content: [...two.content, { type: "paragraph", ...text("가".repeat(250_001)) }],
} as unknown as ChapterDoc;

it.each<[string, ChapterDoc, number, string]>([
  ["각주 안", noted, 6, "각주 안에서는 나눌 수 없습니다."],
  ["한쪽이 상한을 넘는 자리", tooLong, 5, "나눈 한쪽이 아직 너무 깁니다."],
])("%s에서는 보내지 않고 까닭을 알린다", async (_, doc, at, message) => {
  const { outcome, mutation, replaceBody } = await splitOpen(doc, at);
  expect(outcome).toMatchObject({ kind: "failed", message: expect.stringContaining(message) });
  expect(mutation).not.toHaveBeenCalled();
  expect(replaceBody).not.toHaveBeenCalled();
});
