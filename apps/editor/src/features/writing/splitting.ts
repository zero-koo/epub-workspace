/** 커서 자리에서 챕터를 나눈다(docs/SCREENS.md §9.2). */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import {
  type ChapterDoc,
  ChapterError,
  headingsOf,
  normalize,
  splitChapter,
  validateShape,
} from "@epub/chapter";
import type { ResolvedPos } from "@tiptap/pm/model";
import type { ConvexReactClient } from "convex/react";
import { isOnline } from "../../lib/connection.js";
import { codeMessage, type ErrorCode, errorCode, errorMessage } from "../../lib/messages.js";
import { fitTitle } from "../recovery/draft.js";
import type { OpenChapter } from "./openChapter.js";

const OFFLINE =
  "서버와 이어지지 않아 나누지 않았습니다. 글은 그대로 있습니다. 이어진 뒤에 다시 시도해 주세요.";
const STALE =
  "다른 곳에서 먼저 저장한 글이 있어 나누지 않았습니다. 글은 그대로 있습니다. 어느 글을 둘지 먼저 골라 주세요.";
const NOTHING_BESIDE =
  "커서 앞이나 뒤에 글이 없습니다. 나눌 자리에 커서를 두고 다시 시도해 주세요.";
const IN_FOOTNOTE = "각주 안에서는 나눌 수 없습니다. 본문에 커서를 두고 다시 시도해 주세요.";
const HALF_TOO_LONG =
  "나눈 한쪽이 아직 너무 깁니다. 두 쪽이 모두 25만 자 안에 드는 자리에서 나눠 주세요.";

export type SplitOutcome =
  /** `hasHistory` 면 나누기 전의 글이 원래 챕터의 버전 기록에 있다. 저장할 수 없던 글은 없다. */
  | { kind: "split"; chapterId: Id<"chapters">; hasHistory: boolean }
  /** 아무것도 바뀌지 않았다. */
  | { kind: "failed"; message: string };

const failed = (message: string): SplitOutcome => ({ kind: "failed", message });

/** 뒤쪽 글로 새 챕터를 만들고 원고에는 앞쪽 글만 남긴다. `title` 은 서버의 챕터 제목이다. */
export async function splitAtCursor(
  convex: ConvexReactClient,
  chapter: OpenChapter,
  title: string,
): Promise<SplitOutcome> {
  const { chapterId, editor, flush, replaceBody, pause, resume } = chapter.session();
  const shownTitle = chapter.session().titleDraft ?? title;
  pause();
  try {
    const flushed = await flush();
    if (flushed === "stale") {
      return failed(STALE);
    }
    if (flushed === "offline" || !isOnline(convex)) {
      return failed(OFFLINE);
    }
    const { doc, selection } = editor.state;
    const at = pathOf(selection.$from);
    if (doc.maybeChild(at[0] ?? 0)?.type.name === "footnote_block") {
      return failed(IN_FOOTNOTE);
    }
    // 너무 길어 저장할 수 없는 챕터도 나누면 저장할 수 있다. 그래서 나눈 뒤에 확인한다.
    const halves = splitChapter(doc.toJSON(), at);
    if (halves === null) {
      return failed(NOTHING_BESIDE);
    }
    const [head, tail] = [sendable(halves[0]), sendable(halves[1])];
    const result = await convex.mutation(api.chapterOps.split, {
      ...{ chapterId, baseVersion: chapter.session().baseVersion },
      ...{ head: JSON.stringify(head), tail: JSON.stringify(tail) },
      title: tailTitle(tail, shownTitle),
    });
    if (result.stale) {
      return failed(STALE);
    }
    replaceBody(head, result.version);
    return { kind: "split", chapterId: result.chapterId, hasHistory: flushed === "saved" };
  } catch (error) {
    return failed(messageOf(error));
  } finally {
    resume();
  }
}

/** `splitChapter` 가 받는 자리. */
const pathOf = ($position: ResolvedPos): number[] => [
  ...Array.from({ length: $position.depth }, (_, depth) => $position.index(depth)),
  $position.parent.isTextblock ? $position.parentOffset : $position.index(),
];

const sendable = (doc: ChapterDoc): ChapterDoc => normalize(validateShape(doc));

const NUMBERED = /^(?<name>.*) \((?<number>\d+)\)$/su;

/** 뒤쪽 글이 제목으로 시작하면 그 글이고, 아니면 원래 제목에 번호를 붙인다. `1화` 다음은 `1화 (2)`, `1화 (3)` 이다. */
export function tailTitle(tail: ChapterDoc, title: string): string {
  const [heading = ""] = tail.content[0].type === "heading" ? headingsOf(tail) : [];
  if (heading.trim() !== "") {
    return fitTitle(heading.trim());
  }
  if (title.trim() === "") {
    return "";
  }
  const { name = title, number = "1" } = NUMBERED.exec(title)?.groups ?? {};
  const suffix = ` (${Number(number) + 1})`;
  return fitTitle(name, suffix);
}

const TOO_LONG: readonly (ErrorCode | null)[] = ["text-too-long", "body-too-large"];

function messageOf(error: unknown): string {
  const code = error instanceof ChapterError ? error.code : errorCode(error);
  if (TOO_LONG.includes(code)) {
    return HALF_TOO_LONG;
  }
  return error instanceof ChapterError ? codeMessage(error.code) : errorMessage(error);
}
