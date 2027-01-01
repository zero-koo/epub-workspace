// @vitest-environment jsdom
import { expect, it } from "vitest";
import { writeBody } from "./body.js";
import { dropImages } from "./dropImages.js";
import { createImageUrls } from "./imageUrls.js";
import { createManuscriptEditor } from "./manuscriptEditor.js";

const LONG_SOURCE = "a".repeat(100);
const FIRST = { type: "paragraph", content: [{ type: "text", text: "첫 문단" }] } as const;
const KEPT = { type: "image", attrs: { src: "a2", alt: "" } } as const;

it("거절된 이미지만 빼고 캡션을 문단으로 남긴다. 긴 이름은 서버가 준 앞부분으로 찾는다", () => {
  const editor = createManuscriptEditor(
    {
      type: "doc",
      content: [
        FIRST,
        {
          type: "image",
          attrs: { src: "a1", alt: "" },
          content: [{ type: "text", text: "캡션" }],
        },
        KEPT,
        { type: "image", attrs: { src: LONG_SOURCE, alt: "" } },
      ],
    },
    createImageUrls(() => Promise.resolve([])),
  );
  dropImages(editor, ["a1", LONG_SOURCE.slice(0, 64)]);
  expect(JSON.parse(writeBody(editor)).content).toEqual([
    FIRST,
    { type: "paragraph", content: [{ type: "text", text: "캡션" }] },
    KEPT,
    { type: "paragraph" },
  ]);
  editor.destroy();
});
