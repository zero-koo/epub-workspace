import {
  CHAPTER_SCHEMA_VERSION,
  type ChapterDoc,
  ChapterError,
  type ChapterNode,
  migrateChapter,
  parseChapter,
} from "@epub/chapter";
import { ConvexError } from "convex/values";
import type { Doc } from "../_generated/dataModel.js";

/** 새 챕터의 본문. */
export const EMPTY_BODY = '{"type":"doc","content":[{"type":"paragraph"}]}';

const WORD = /\S+/gu;

/** `doc` 은 받은 글자가 아니라 검사를 통과한 문서를 다시 적은 것이다. 이것만 저장한다. */
type CheckedBody = Pick<Doc<"chapterBodies">, "doc"> &
  Pick<Doc<"chapterVersions">, "docSchemaVersion" | "wordCount"> & {
    imageSources: ReadonlySet<string>;
  };

/** 챕터 문서가 아니면 `ChapterError` 의 코드와 자리를 담은 `ConvexError` 를 던진다. 이미지가 있는지는 `findImages` 가 본다. */
export function checkBody(json: string): CheckedBody {
  const chapter = readChapter(json);
  const { text, imageSources } = readNodes(chapter);
  return {
    doc: JSON.stringify(chapter),
    docSchemaVersion: CHAPTER_SCHEMA_VERSION,
    wordCount: text.match(WORD)?.length ?? 0,
    imageSources,
  };
}

export const readChapter = (json: string): ChapterDoc =>
  reportingChapterError(() => parseChapter(json));

/** 저장된 본문을 지금 버전의 챕터 문서로 옮긴다. 모양은 `checkBody` 가 본다. */
export function migrateBody({
  doc,
  docSchemaVersion,
}: Pick<CheckedBody, "doc" | "docSchemaVersion">): string {
  return docSchemaVersion === CHAPTER_SCHEMA_VERSION
    ? doc
    : reportingChapterError(() =>
        JSON.stringify(migrateChapter(JSON.parse(doc), docSchemaVersion)),
      );
}

/** `sources` 의 이미지를 빈 문단으로 바꾼다. 캡션은 그 문단의 글로 남는다. `doc` 은 검사를 통과한 문서다. */
export function dropImages(doc: string, sources: ReadonlySet<string>): string {
  return JSON.stringify(
    JSON.parse(doc, (_, node) =>
      node?.type === "image" && sources.has(node.attrs?.src)
        ? { type: "paragraph", ...(node.content && { content: node.content }) }
        : node,
    ),
  );
}

function reportingChapterError<Result>(read: () => Result): Result {
  try {
    return read();
  } catch (error) {
    if (error instanceof ChapterError) {
      // biome-ignore lint/style/useErrorCause: ConvexError 는 cause 를 받지 않는다
      throw new ConvexError({ code: error.code, path: [...error.path] });
    }
    throw error;
  }
}

/** 이미지의 `src` 와, 텍스트 노드가 아닌 노드마다 띄어 쓴 텍스트. 마크가 단어를 쪼개도 한 단어로 남는다. */
function readNodes(chapter: ChapterDoc): { text: string; imageSources: ReadonlySet<string> } {
  let text = "";
  const imageSources = new Set<string>();
  const visit = (node: ChapterNode) => {
    if (node.type === "text") {
      text += node.text;
      return;
    }
    text += " ";
    if (node.type === "image") {
      imageSources.add(node.attrs.src);
    }
    if ("content" in node) {
      node.content?.forEach(visit);
    }
  };
  visit(chapter);
  return { text, imageSources };
}
