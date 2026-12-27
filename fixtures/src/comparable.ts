// biome-ignore-all lint/correctness/noNodejsModules: 왕복 테스트에서만 쓴다
import { createHash } from "node:crypto";
import { buffer } from "node:stream/consumers";
import { type ChapterDoc, type ChapterNode, normalize } from "@epub/chapter";
import type { Book, BookAsset, BookTocEntry } from "@epub/epub";

/**
 * 뜻이 같은 두 책을 같은 값으로 만든다. 왕복한 책을 견주는 데 쓴다(docs/ARCHITECTURE.md §12.1).
 *
 * 다음은 일부러 견주지 않는다.
 *
 * - **에셋의 `id`.** 읽은 책에서는 아카이브 안 경로인데 내보낼 때 파일 이름을 새로 짓는다. 대신 `id` 를 에셋의 순서로 바꿔, 본문과
 *   표지가 같은 에셋을 가리키는지를 본다.
 * - **목차가 없는 것과 챕터 제목을 차례로 적은 목차의 차이.** EPUB 에는 목차가 꼭 있어야 해서 내보낼 때 만든다.
 *
 * `dc:identifier` 와 `dcterms:modified` 는 `Book` 에 없다. 내보낼 때마다 부르는 쪽이 새로 준다.
 */
export async function comparable({ assets, chapters, coverId, toc, ...rest }: Book) {
  const orderOf = (id: string) => assets.findIndex((asset) => asset.id === id);
  return {
    ...rest,
    chapters: chapters.map(({ title, doc }) => ({
      title,
      doc: withImageOrder(normalize(doc), orderOf),
    })),
    toc: toc ?? titlesInOrder(chapters),
    cover: coverId === undefined ? "없음" : orderOf(coverId),
    assets: await Promise.all(assets.map(contentsOf)),
  };
}

const titlesInOrder = (chapters: Book["chapters"]): BookTocEntry[] =>
  chapters.map(({ title }, chapter) => ({ title, chapter, children: [] }));

async function contentsOf({ id: _, data, ...asset }: BookAsset) {
  const bytes = typeof data === "function" ? await buffer(data()) : data;
  return {
    ...asset,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

function withImageOrder(doc: ChapterDoc, orderOf: (id: string) => number): unknown {
  const visit = (node: ChapterNode): unknown => ({
    ...node,
    ...(node.type === "image" && { attrs: { ...node.attrs, src: orderOf(node.attrs.src) } }),
    ...("content" in node && node.content && { content: node.content.map(visit) }),
  });
  return visit(doc);
}

/** 내보내기는 본문에 보이는 순서로 에셋을 담고, 어디에도 보이지 않는 이미지는 담지 않는다. */
export function inExportOrder(book: Book): Book {
  const shown: string[] = [];
  const visit = (node: ChapterNode) => {
    if (node.type === "image") {
      shown.push(node.attrs.src);
    }
    if ("content" in node) {
      node.content?.forEach(visit);
    }
  };
  for (const { doc } of book.chapters) {
    visit(doc);
  }
  const order = new Set([
    ...(book.coverId === undefined ? [] : [book.coverId]),
    ...shown,
    ...book.assets.filter(({ mediaType }) => mediaType.startsWith("font/")).map(({ id }) => id),
  ]);
  return {
    ...book,
    assets: [...order].flatMap((id) => book.assets.filter((asset) => asset.id === id)),
  };
}
