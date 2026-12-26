import { expect, it } from "vitest";
import { type Block, type ChapterDoc, type Inline, writeChapter } from "../src/index.js";
import { PAGE } from "./xhtml.js";

const WORDS = 10_000;
const WORDS_PER_PARAGRAPH = 20;
const BUDGET_MS = 200;
const RUNS = 50;

/** 문단마다 굵게, 루비, 링크가 하나씩 든 챕터. */
function longChapter(): ChapterDoc {
  const paragraphs = Array.from({ length: WORDS / WORDS_PER_PARAGRAPH }, (_, index): Block => {
    const words = Array.from({ length: WORDS_PER_PARAGRAPH }, (__, at) => `낱말${index}_${at}`);
    const content: Inline[] = [
      { type: "text", text: `${words.slice(0, 15).join(" ")} ` },
      { type: "text", marks: [{ type: "bold" }], text: `${words.slice(15, 17).join(" ")} ` },
      { type: "text", marks: [{ type: "ruby", attrs: { reading: "한자" } }], text: `漢${index}` },
      {
        type: "text",
        marks: [{ type: "link", attrs: { href: "https://example.com/a" } }],
        text: ` ${words.slice(17).join(" ")}`,
      },
    ];
    return { type: "paragraph", content };
  });
  const [first = { type: "paragraph" }, ...rest] = paragraphs;
  return { type: "doc", content: [first, ...rest] };
}

it("1만 단어 챕터를 미리보기 예산 안에 쓴다", () => {
  const doc = longChapter();
  const times = Array.from({ length: RUNS }, () => {
    const start = performance.now();
    const xhtml = writeChapter(doc, PAGE);
    const elapsed = performance.now() - start;
    expect(xhtml.match(/낱말/gu)).toHaveLength(WORDS);
    return elapsed;
  }).toSorted((a, b) => a - b);
  expect(times[Math.ceil(RUNS * 0.95) - 1]).toBeLessThan(BUDGET_MS);
});
