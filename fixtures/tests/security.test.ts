import { parseEpub } from "@epub/epub";
import { expect, it } from "vitest";
import { REFUSED, syntheticBook } from "./bookFiles.js";

it.each(Object.entries(REFUSED))("%s 를 %s 로 거절한다", async (name, expected) => {
  const epub = await syntheticBook(name);
  const error: unknown = await parseEpub(epub).then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(Error);
  const { name: type, code } = error as Error & { code: string };
  expect(`${type} ${code}`).toBe(expected);
});

it("HTML 이기도 한 PNG 는 이미지로만 읽는다", async () => {
  const { book } = await parseEpub(await syntheticBook("edge/polyglot-image.epub"));
  expect(book.assets.map(({ mediaType }) => mediaType)).toEqual(["image/png"]);
  expect(book.chapters.map(({ doc }) => doc.content)).toEqual([
    [{ type: "image", attrs: { src: "EPUB/a.png", alt: "그림" } }],
  ]);
});
