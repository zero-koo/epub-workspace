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
  const { assets } = await sanitized(book);
  for (const { id, data } of assets) {
    const text = new TextDecoder().decode(data as Uint8Array);
    expect(text, id).toContain('<rect width="9" height="9" fill="green"/>');
    expect(text, id).not.toMatch(
      /script|alert|\bon\w+=|foreign|animate|<set|evil|other\.svg|@import/u,
    );
  }
});

it("css-tree 는 읽지만 epubcheck 는 오류로 보는 SVG 도 정화하면 오류가 없다", async () => {
  const styles = [
    "a{*zoom:1;_zoom:1;fill:red}",
    "[x=y i]{fill:red}",
    "a{fill:red;&:hover{fill:blue}}",
    "a:nth-child(2n+1 of .b){fill:red}",
    "a:not(){fill:red}a:is(){fill:red}a:is(b,c),a:not(.b){fill:red}",
    "a{$x:1}a{#x:1}a{+x:1}",
    "a /deep/ b{fill:red}",
    "a||b{fill:red}",
    ">a{fill:red}a>{fill:red}a>~b{fill:red}",
    "50%a{fill:red}@keyframes x{50%{fill:red}}",
    "@media,{a{fill:red}}@media{a{fill:red}}",
    "@media screen{@keyframes a[url(rel.svg)];}",
    "@keyframes x url(https://evil.example/a.svg){from{fill:red}}",
    "@supports f(url(https://evil.example/a)){a{fill:red}}",
    "@media screen and (min-width:1px){a{fill:red}}@supports (fill:red) and (not (a:b)){a{fill:red}}",
    "a{fill:red!ie;color:red\\9;filter:alpha(opacity=50);width:calc(1px + 2%)!important}",
    "a{--x:{a:b};--y:;--z:1}a::before{content:'\\201C'}a:hover>b~c+d{fill:red}",
  ].map((css) => `<style><![CDATA[${css}]]></style>`);
  const bodies = [
    ...styles,
    "<title><tspan>가</tspan></title><desc><a/></desc>",
    '<linearGradient id="a"/><g fill="url(#a) rgb(1,2,3)"/>',
  ];
  const { book } = await parseEpub(await syntheticBook("minimal-3.epub"));
  const assets = bodies.map((body, at) => ({
    id: `${at}`,
    mediaType: "image/svg+xml",
    data: new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`),
    isUnsanitizedSvg: true as const,
  }));
  expect(await checkFixture("css.epub", await build(await sanitized({ ...book, assets })))).toEqual(
    [],
  );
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
