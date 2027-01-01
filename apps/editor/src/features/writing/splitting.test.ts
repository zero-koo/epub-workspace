import { parseChapter } from "@epub/chapter";
import { expect, it } from "vitest";
import { tailTitle } from "./splitting.js";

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
