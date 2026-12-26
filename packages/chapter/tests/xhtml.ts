import { nodeXmlAdapter } from "@epub/xml/node";
import type { ChapterDoc } from "../src/index.js";
import { type ChapterPage, readChapter } from "../src/index.js";

export const PAGE: ChapterPage = {
  xml: nodeXmlAdapter,
  title: "1화",
  language: "ko",
  imageSrc: (assetId) => `../images/${assetId}.png`,
};

export const FILE = { xml: nodeXmlAdapter, fileName: "ch1.xhtml" };

export const page = (body: string, head = "<title>1화</title>") =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>${head}</head>
<body>${body}</body>
</html>`;

export const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

/** 본문 하나를 읽은 결과. */
export function read(body: string, head?: string) {
  const { doc, ...rest } = readChapter(page(body, head), FILE);
  return { content: plain(doc).content as ChapterDoc["content"], ...rest };
}

export const text = (value: string, ...marks: unknown[]) => ({
  type: "text",
  ...(marks.length > 0 ? { marks } : {}),
  text: value,
});

export const paragraph = (...content: unknown[]) => ({
  type: "paragraph",
  ...(content.length > 0 ? { content } : {}),
});

export const ruby = (reading: string) => ({ type: "ruby", attrs: { reading } });

export const BREAK = { type: "hard_break" };
