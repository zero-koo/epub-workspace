/** 서버에 있는 상용구를 읽는 일(docs/SCREENS.md §9.10). */

import type { Doc } from "@epub/backend/convex/_generated/dataModel.js";
import {
  type ChapterDoc,
  ChapterError,
  type ChapterNode,
  migrateChapter,
  validateShape,
} from "@epub/chapter";
import { foldText } from "../find/foldedText.js";

export type StoredClip = Doc<"clips">;

/** 상용구의 글. `newer` 는 이 화면보다 새 버전의 편집기에서 저장한 것이다(ADR-0015). */
export type ClipBody =
  { kind: "ready"; doc: ChapterDoc; text: string } | { kind: "newer" } | { kind: "broken" };

export interface Clip {
  stored: StoredClip;
  body: ClipBody;
}

/** 하나를 읽지 못해도 나머지는 쓸 수 있어야 해서 던지지 않는다. */
export const readClip = (stored: StoredClip): Clip => ({ stored, body: readBody(stored) });

function readBody({ doc, docSchemaVersion }: StoredClip): ClipBody {
  try {
    const chapter = validateShape(migrateChapter(JSON.parse(doc), docSchemaVersion));
    return { kind: "ready", doc: chapter, text: textOf(chapter).trim() };
  } catch (error) {
    const isNewer = error instanceof ChapterError && error.code === "newer-schema-version";
    return { kind: isNewer ? "newer" : "broken" };
  }
}

/** 한 줄로 이은 글. 각주의 번호와 글은 뺀다. 장면 전환은 넣기 메뉴에 적힌 표시로 적는다. */
function textOf(node: ChapterNode): string {
  switch (node.type) {
    case "text":
      return node.marks?.some(({ type }) => type === "footnote") ? "" : node.text;
    case "footnote_block":
      return "";
    case "horizontal_rule":
      return "*** ";
    case "hard_break":
      return " ";
    default: {
      const children: readonly ChapterNode[] = node.content ?? [];
      const text = children.map(textOf).join("");
      return node.type === "paragraph" || node.type === "heading" ? `${text} ` : text;
    }
  }
}

/** 이름이나 글에 `query` 가 든 것. 찾는 말이 없으면 모두다. */
export function matching(clips: readonly Clip[], query: string): readonly Clip[] {
  const wanted = foldText(query.trim()).text;
  const has = (text: string) => foldText(text).text.includes(wanted);
  return clips.filter(
    ({ stored, body }) => has(stored.name) || (body.kind === "ready" && has(body.text)),
  );
}
