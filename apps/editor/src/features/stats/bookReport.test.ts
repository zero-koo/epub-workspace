// @vitest-environment jsdom
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ChapterDoc } from "@epub/chapter";
import { chapterDocs } from "@epub/chapter/testing";
import { array, assert, property } from "fast-check";
import { expect, it } from "vitest";
import { countCharacters } from "../../lib/format.js";
import { oncePerBody } from "../writing/bookScan.js";
import { bookReportOf, chapterReportOf } from "./bookReport.js";

const read = oncePerBody(chapterReportOf);

interface Written {
  title?: string;
  doc?: ChapterDoc;
}

/** 저장된 챕터를 읽어 센다. 챕터의 id 는 순서다. */
const reportOn = (chapters: Written[], parts: Record<number, string> = {}) =>
  bookReportOf(
    chapters.map(({ title = "", doc = textDoc("글") }, index) => {
      const body = { doc: JSON.stringify(doc), docSchemaVersion: 1, version: 1 };
      const chapter = { _id: `${index}` as Id<"chapters">, title, isDraft: false };
      return { chapter, body, result: read(body) };
    }),
    new Map(Object.entries(parts).map(([index, part]) => [index as Id<"chapters">, part])),
  );

const textDoc = (text: string): ChapterDoc => ({
  type: "doc",
  content: [{ type: "paragraph", ...(text !== "" && { content: [{ type: "text", text }] }) }],
});
const image = (alt: string) => ({ type: "image", attrs: { src: "asset", alt } }) as const;

/** 저장된 JSON 에서 바로 모은 것. */
function gather(node: object): { text: string; images: number } {
  const {
    type,
    text = "",
    content = [],
  } = node as {
    type: string;
    text?: string;
    content?: object[];
  };
  const inside = content.map(gather);
  return {
    text: text + inside.map((child) => child.text).join(""),
    images: (type === "image" ? 1 : 0) + inside.reduce((sum, { images }) => sum + images, 0),
  };
}

it("어떤 책이든 책 전체의 수가 저장된 챕터마다 센 값의 합과 같다", async () => {
  await assert(
    property(array(chapterDocs(), { maxLength: 5 }), (docs) => {
      const report = reportOn(docs.map((doc) => ({ doc })));
      const gathered = docs.map(gather);
      const sum = (counts: number[]) => counts.reduce((total, count) => total + count, 0);
      const lengths = gathered.map(({ text }) => countCharacters(text));
      expect(report.chapters.map(({ characters }) => characters)).toEqual(lengths);
      expect(report.characters).toBe(sum(lengths));
      expect(report.charactersWithoutSpaces).toBe(
        sum(gathered.map(({ text }) => countCharacters(text.replaceAll(/\s/gu, "")))),
      );
      expect(report.images).toBe(sum(gathered.map(({ images }) => images)));
      expect(report.longest).toBe(Math.max(0, ...lengths));
    }),
  );
});

it("빈칸, 빈 문단, 장면 전환뿐인 챕터는 비었고, 이미지가 있으면 비지 않았다", () => {
  const { empty } = reportOn([
    { doc: textDoc("") },
    { doc: textDoc(" \u3000") },
    { doc: { type: "doc", content: [{ type: "horizontal_rule" }, { type: "paragraph" }] } },
    { doc: { type: "doc", content: [image("")] } },
    { doc: textDoc("글") },
  ]);
  expect(empty.map(({ nth }) => nth)).toEqual([1, 2, 3]);
});

it("설명이 비었거나 빈칸뿐인 이미지를 챕터의 몇 번째인지와 함께 찾는다", () => {
  const { undescribed } = reportOn([
    { title: "1화", doc: { type: "doc", content: [image("그림"), image(""), image(" ")] } },
    {
      title: "2화",
      doc: { type: "doc", content: [{ type: "blockquote", content: [image("")] }] },
    },
  ]);
  expect(undescribed.map(({ chapter, nth }) => [chapter.title, nth])).toEqual([
    ["1화", 2],
    ["1화", 3],
    ["2화", 1],
  ]);
});

it("목차에서 같아 보이는 제목을 모은다. 비운 제목끼리도 같다", () => {
  const titles = ["봄밤", "", "봄밤 ".normalize("NFD"), "봄 밤", " ", "봄  밤", "가을"];
  const { sameTitle } = reportOn(titles.map((title) => ({ title })));
  expect(sameTitle.map(({ nth }) => nth)).toEqual([1, 3, 2, 5, 4, 6]);
  expect(reportOn([{ title: "" }, { title: "가을" }]).sameTitle).toEqual([]);
});

it("다른 부에 있는 같은 제목은 겹친 것이 아니다", () => {
  const titles = ["1장", "2장", "1장", "1장", "1장"].map((title) => ({ title }));
  const { sameTitle } = reportOn(titles, { 0: "1부", 1: "1부", 2: "2부", 3: "2부" });
  expect(sameTitle.map(({ nth }) => nth)).toEqual([3, 4]);
});
