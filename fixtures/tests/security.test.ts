import { type Book, parseEpub } from "@epub/epub";
import { checkFixture } from "@epub/epub-validate/testing";
import { expect, it } from "vitest";
import { build, REFUSED, sanitized, syntheticBook } from "./bookFiles.js";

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

it.each([
  ["edge/svg-with-script.epub", 1],
  ["edge/malicious-svg.epub", 8],
])("%s 의 SVG 를 정화하면 그림만 남는다", async (name, count) => {
  const { book } = await parseEpub(await syntheticBook(name));
  expect(book.assets.map(({ isUnsanitizedSvg }) => isUnsanitizedSvg)).toEqual(
    new Array(count).fill(true),
  );
  for (const { id, data } of sanitized(book).assets) {
    const text = new TextDecoder().decode(data as Uint8Array);
    expect(text, id).toContain('<rect width="9" height="9" fill="green"/>');
    expect(text, id).not.toMatch(
      /script|alert|\bon\w+=|foreign|animate|<set|evil|other\.svg|@import/u,
    );
  }
});

it("SVG 를 정화하지 않고 내보내면 epubcheck 오류가 난다", async () => {
  const { book } = await parseEpub(await syntheticBook("edge/malicious-svg.epub"));
  const unsanitized: Book = {
    ...book,
    chapters: [{ title: "1화", doc: { type: "doc", content: [{ type: "paragraph" }] } }],
    // `css.svg` 는 epubcheck 를 끝까지 돌지 못하게 해서 무엇이 틀렸는지 알 수 없다.
    assets: book.assets.filter(({ id }) => id !== "EPUB/css.svg"),
  };
  await expect(checkFixture("unsanitized.epub", await build(unsanitized))).rejects.toThrow(
    /RSC-005[\s\S]*RSC-007/u,
  );
});
