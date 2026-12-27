// biome-ignore-all lint/correctness/noNodejsModules: 작업자는 Node 에서 돈다(ADR-0021).
/** 읽은 챕터를 백엔드가 받는 모양으로 바꾼다(docs/ARCHITECTURE.md §7.2). */

import { Buffer } from "node:buffer";
import {
  type Block,
  type ChapterDoc,
  ChapterError,
  type Image,
  validateShape,
} from "@epub/chapter";
import type { BookChapter, BookWarning, NonEmpty } from "@epub/epub";
import { imagesIn } from "./exportedBook.js";
import type { StoredAssets } from "./importedAssets.js";

/** 한 챕터가 보여 줄 수 있는 서로 다른 이미지의 수(docs/REQUIREMENTS.md §7.2). */
const MAX_IMAGES = 500;

/** `writeChapters` 한 번의 상한. 백엔드와 같다. */
const MAX_BATCH_CHAPTERS = 100;
const MAX_BATCH_BYTES = 2_000_000;
const MAX_BATCH_IMAGES = 500;

const EMPTY_BODY = Buffer.from('{"type":"doc","content":[{"type":"paragraph"}]}');

/**
 * 본문을 JSON 바이트로 들고 있는 챕터. 본문이 상한에 가까운 책은 문서의 객체가 1 GB 를 넘는다. 그대로 들고 SVG 를 정화하면
 * 작업자의 메모리 2 GB 를 넘는다.
 */
export interface PackedChapter {
  title: string;
  body: Buffer;
  /** 본문이 가리키는 이미지의 이름. */
  images: ReadonlySet<string>;
}

export const pack = ({ title, doc }: BookChapter): PackedChapter => ({
  title,
  body: Buffer.from(JSON.stringify(doc)),
  images: new Set(imagesIn(doc)),
});

export interface StorableChapter {
  /** 0부터 센 자리. */
  number: number;
  title: string;
  body: Buffer;
  /** 서로 다른 이미지의 수. */
  images: number;
  warnings: BookWarning[];
}

/** 이미지의 이름을 저장된 에셋의 id 로 바꾼다. 바꾼 뒤에 상한을 넘으면 빈 챕터를 둔다. */
export function toStorable(
  { title, body, images }: PackedChapter,
  number: number,
  stored: StoredAssets,
): StorableChapter {
  if (images.size === 0) {
    return { number, title, body, images: 0, warnings: [] };
  }
  try {
    const { doc, shown, removed } = withStoredImages(JSON.parse(body.toString()), stored);
    const [path] = removed;
    return {
      ...{ number, title, images: shown },
      body: Buffer.from(JSON.stringify(validateShape(doc))),
      warnings: path
        ? [{ code: "image-removed", chapter: number, path, count: removed.length }]
        : [],
    };
  } catch (error) {
    if (!(error instanceof ChapterError)) {
      throw error;
    }
    const warnings: BookWarning[] = [{ code: "chapter-too-large", chapter: number, count: 1 }];
    return { number, title, body: EMPTY_BODY, images: 0, warnings };
  }
}

/**
 * 저장되지 않은 이미지는 그 자리에 대체 텍스트와 캡션을 담은 문단을 둔다. 블록의 수가 그대로라 다른 경고의 `path` 가
 * 어긋나지 않는다.
 */
function withStoredImages(doc: ChapterDoc, stored: StoredAssets) {
  const shown = new Set<string>();
  const removed: (readonly number[])[] = [];

  const lookUp = (src: string) => {
    const id = stored.get(src);
    if (id === undefined || (shown.size === MAX_IMAGES && !shown.has(id))) {
      return;
    }
    shown.add(id);
    return id;
  };
  const visit = <Node extends { type: string }>(node: Node, path: readonly number[]): Node => {
    if (isImage(node)) {
      const src = lookUp(node.attrs.src);
      if (src === undefined) {
        removed.push(path);
        return textOf(node) as unknown as Node;
      }
      return { ...node, attrs: { ...node.attrs, src } };
    }
    return "content" in node && Array.isArray(node.content)
      ? { ...node, content: node.content.map((child, index) => visit(child, [...path, index])) }
      : node;
  };

  return { doc: visit(doc, []), shown: shown.size, removed };
}

const isImage = (node: { type: string }): node is Image => node.type === "image";

function textOf({ attrs: { alt }, content: caption = [] }: Image): Block {
  const text = alt.trim();
  const content = [
    ...(text === "" ? [] : [{ type: "text", text } as const]),
    ...(text !== "" && caption.length > 0 ? [{ type: "hard_break" } as const] : []),
    ...caption,
  ];
  return { type: "paragraph", ...(content.length > 0 && { content }) };
}

/** 한 번에 쓸 만큼씩 묶는다. 하나씩 만들어 책 전체의 글자를 한꺼번에 들고 있지 않는다. */
export function* batchesOf(
  chapters: Iterable<StorableChapter>,
): Generator<NonEmpty<StorableChapter>> {
  let batch: StorableChapter[] = [];
  let byteSize = 0;
  let images = 0;
  for (const chapter of chapters) {
    if (
      isNonEmpty(batch) &&
      (batch.length === MAX_BATCH_CHAPTERS ||
        byteSize + chapter.body.length > MAX_BATCH_BYTES ||
        images + chapter.images > MAX_BATCH_IMAGES)
    ) {
      yield batch;
      batch = [];
      byteSize = 0;
      images = 0;
    }
    batch.push(chapter);
    byteSize += chapter.body.length;
    images += chapter.images;
  }
  if (isNonEmpty(batch)) {
    yield batch;
  }
}

const isNonEmpty = <Item>(items: readonly Item[]): items is NonEmpty<Item> => items.length > 0;
