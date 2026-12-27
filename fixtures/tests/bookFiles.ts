// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import type { Buffer } from "node:buffer";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { type Book, bookIdentifier, buildEpub } from "@epub/epub";
import { sanitizeSvg } from "@epub/svg-sanitize";
import { epubsIn } from "../src/licenses.js";
import { FIXTURES, toEpub } from "../src/synthetic.js";

const REAL = join(import.meta.dirname, "../real");

/** `parseEpub` 이 거절해야 하는 픽스처. 무엇으로 거절하는지는 `security.test.ts` 가 본다. */
export const REFUSED = {
  "vertical-writing.epub": "EpubError vertical-writing",
  "edge/xxe-opf.epub": "XmlError doctype",
  "edge/billion-laughs.epub": "XmlError doctype",
  "edge/drm.epub": "EpubError drm-protected",
  "edge/oversize-compressed.epub": "EpubError file-too-large",
};

export function syntheticBook(name: string): Promise<Buffer> {
  const fixture = FIXTURES.find((candidate) => candidate.name === name);
  if (!fixture) {
    throw new Error(`${name}: 그런 합성 픽스처가 없다`);
  }
  return toEpub(fixture);
}

/** 읽을 수 있는 픽스처 전부. 새 픽스처는 저절로 들어온다. */
export const READABLE: readonly (readonly [name: string, read: () => Promise<Buffer>])[] = [
  ...FIXTURES.filter(({ name }) => !Object.hasOwn(REFUSED, name)).map(
    (fixture) => [fixture.name, () => toEpub(fixture)] as const,
  ),
  ...(await epubsIn(REAL)).map(
    (name) => [`real/${name}`, () => readFile(join(REAL, name))] as const,
  ),
];

export const build = (book: Book): Promise<Buffer> =>
  buffer(buildEpub(book, { identifier: bookIdentifier("project"), modifiedAt: 0 }));

/** 저장하기 전에 가져오기가 하듯 SVG 를 정화한 책. */
export const sanitized = (book: Book): Book => ({
  ...book,
  assets: book.assets.map(({ isUnsanitizedSvg, ...asset }) =>
    isUnsanitizedSvg ? { ...asset, data: sanitizeSvg(asset.data as Uint8Array) } : asset,
  ),
});
