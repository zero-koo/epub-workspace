// @vitest-environment jsdom
import { browserXmlAdapter } from "@epub/xml/browser";
import { nodeXmlAdapter } from "@epub/xml/node";
import { assert, property } from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type ChapterDoc,
  type ChapterNode,
  normalize,
  readChapter,
  writeChapter,
} from "../src/index.js";
import { chapterDocs } from "../src/testing.js";
import { FILE, PAGE, plain } from "./xhtml.js";

const ADAPTERS = [
  { platform: "node", xml: nodeXmlAdapter },
  { platform: "browser", xml: browserXmlAdapter },
] as const;

const RUNS = { numRuns: 1000 };

/** 이미지 주소만 내보낸 것으로 바꾼 문서. */
function withExportedImages<Node extends ChapterNode>(node: Node): Node {
  if (node.type === "image") {
    return { ...node, attrs: { ...node.attrs, src: PAGE.imageSrc(node.attrs.src) } };
  }
  return "content" in node && node.content !== undefined
    ? { ...node, content: node.content.map(withExportedImages) }
    : node;
}

const normalized = (doc: ChapterDoc) => plain(normalize(doc));

describe("아무 챕터나", () => {
  it.each(ADAPTERS)(
    "XHTML 로 썼다가 되읽으면 뜻이 같고 경고가 없다 ($platform)",
    async ({ xml }) => {
      await assert(
        property(chapterDocs(), (doc) => {
          const { warnings, ...read } = readChapter(writeChapter(doc, { ...PAGE, xml }), {
            ...FILE,
            xml,
          });
          expect(normalized(read.doc)).toStrictEqual(normalized(withExportedImages(doc)));
          expect(warnings).toStrictEqual([]);
        }),
        RUNS,
      );
    },
  );

  it("두 어댑터로 쓴 XHTML 의 정규형이 바이트까지 같다", async () => {
    await assert(
      property(chapterDocs(), (doc) => {
        const [server, browser] = ADAPTERS.map(({ xml }) =>
          xml.canonicalizeXHTML(writeChapter(doc, { ...PAGE, xml })),
        );
        expect(browser).toBe(server);
      }),
      RUNS,
    );
  });
});
