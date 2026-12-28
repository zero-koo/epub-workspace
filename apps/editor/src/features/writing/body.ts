/** 서버의 본문과 편집기의 글 사이(docs/ARCHITECTURE.md §5.4, §5.5). */

import {
  type ChapterDoc,
  ChapterError,
  migrateChapter,
  normalize,
  validateShape,
} from "@epub/chapter";
import type { Editor } from "@tiptap/core";
import { SaveRejected } from "./autosaver.js";

/** 서버가 준 본문. */
export interface StoredBody {
  doc: string;
  docSchemaVersion: number;
  version: number;
}

/** 저장된 본문을 읽는다. 이 화면보다 새 버전에서 쓴 글이면 `newer-schema-version` 을 던진다(ADR-0015). */
export const readBody = ({ doc, docSchemaVersion }: StoredBody): ChapterDoc =>
  validateShape(migrateChapter(JSON.parse(doc), docSchemaVersion));

/** 저장할 본문. 서버가 거절할 글이면 보내기 전에 같은 코드로 거절한다. */
export function writeBody(editor: Editor): string {
  try {
    return JSON.stringify(normalize(validateShape(editor.state.doc.toJSON())));
  } catch (error) {
    if (error instanceof ChapterError) {
      throw new SaveRejected({ kind: "rejected", code: error.code }, { cause: error });
    }
    throw error;
  }
}
