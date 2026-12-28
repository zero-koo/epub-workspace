import { api } from "@epub/backend/convex/_generated/api.js";
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import type { OptimisticLocalStore } from "convex/browser";
import { useMutation } from "convex/react";
import { useState } from "react";
import type { BookSession } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { errorMessage } from "../../lib/messages.js";
import { placeAfter, previousAt } from "./order.js";

export type Chapter = Doc<"chapters">;

export const titleOf = ({ title }: Pick<Chapter, "title">): string => title || "제목 없음";

/** 받침이 있는 한글, 또는 「영, 일, 삼, 육, 칠, 팔」로 끝난다. */
const ENDS_WITH_CONSONANT = /[\u11a8-\u11c2013678]$/u;
const NOT_READ = /[^\p{L}\p{N}]+$/u;

/** 「『12화』를」, 「『봄밤』을」. */
export function titleAsObject(chapter: Pick<Chapter, "title">): string {
  const title = titleOf(chapter);
  const read = title.normalize("NFD").replace(NOT_READ, "");
  return `『${title}』${ENDS_WITH_CONSONANT.test(read) ? "을" : "를"}`;
}

/** 마지막으로 한 일의 결과. `moved` 는 읽어 주기만 하고 `failed` 는 목록 위에 남는다. */
export interface Outcome {
  kind: "moved" | "failed";
  text: string;
}

export interface ChapterActions {
  outcome: Outcome | null;
  isCreating: boolean;
  create: () => Promise<void>;
  /** `to` 번째로 옮긴다. */
  move: (from: number, to: number) => void;
  rename: (chapter: Chapter, title: string) => void;
  setDraft: (chapter: Chapter, isDraft: boolean) => void;
  /** 지금 챕터면 다음, 없으면 앞 챕터를 연다. 지우지 못하면 던진다. */
  remove: (chapter: Chapter) => Promise<void>;
}

/**
 * 챕터 목록에서 하는 일. 만들기와 지우기 말고는 답을 기다리지 않고 바로 보이고, 서버가 거절하면 Convex 가 되돌린다.
 */
export function useChapterActions(
  { projectId, current }: BookSession,
  chapters: readonly Chapter[],
  currentId: Id<"chapters"> | null,
): ChapterActions {
  const navigate = useNavigate();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const updateList = (store: OptimisticLocalStore, change: (list: Chapter[]) => Chapter[]) => {
    const list = store.getQuery(api.chapters.list, { projectId });
    if (list !== undefined) {
      store.setQuery(api.chapters.list, { projectId }, change(list));
    }
  };
  const patchList = (
    store: OptimisticLocalStore,
    id: Id<"chapters">,
    patch: Partial<Pick<Chapter, "isDraft" | "title">>,
  ) =>
    updateList(store, (list) =>
      list.map((chapter) => (chapter._id === id ? { ...chapter, ...patch } : chapter)),
    );

  const sendCreate = useMutation(api.chapters.create);
  const sendMove = useMutation(api.chapterOps.move).withOptimisticUpdate(
    (store, { chapterId, after }) =>
      updateList(store, (list) => placeAfter(list, chapterId, after)),
  );
  const sendRename = useMutation(api.chapters.rename).withOptimisticUpdate(
    (store, { chapterId, title }) => patchList(store, chapterId, { title }),
  );
  const sendDraft = useMutation(api.chapters.setDraft).withOptimisticUpdate(
    (store, { chapterId, isDraft }) => patchList(store, chapterId, { isDraft }),
  );
  const sendRemove = useMutation(api.chapters.remove);

  const attempt = async (sent: Promise<unknown>, failure: string, done: Outcome | null = null) => {
    setOutcome(done);
    try {
      await sent;
    } catch {
      setOutcome({ kind: "failed", text: failure });
    }
  };

  return {
    outcome,
    isCreating,
    create: async () => {
      setIsCreating(true);
      setOutcome(null);
      try {
        const chapterId = await sendCreate({ projectId, title: `${chapters.length + 1}화` });
        await navigate({
          to: "/books/$projectId/chapters/$chapterId",
          params: { projectId, chapterId },
          state: { focusTitle: true },
        });
      } catch (error) {
        setOutcome({ kind: "failed", text: errorMessage(error) });
      } finally {
        setIsCreating(false);
      }
    },
    move: (from, to) => {
      const chapter = chapters[from];
      if (chapter === undefined || from === to) {
        return;
      }
      const place = `${formatCount(chapters.length)}개 가운데 ${formatCount(to + 1)}번째`;
      void attempt(
        sendMove({ chapterId: chapter._id, after: previousAt(chapters, from, to) }),
        "순서를 바꾸지 못했습니다.",
        { kind: "moved", text: `${titleOf(chapter)}, ${place}로 옮겼습니다` },
      );
    },
    rename: ({ _id }, title) =>
      void attempt(sendRename({ chapterId: _id, title }), "이름을 바꾸지 못했습니다."),
    setDraft: ({ _id }, isDraft) =>
      void attempt(sendDraft({ chapterId: _id, isDraft }), "초안 표시를 바꾸지 못했습니다."),
    remove: async ({ _id }) => {
      const isCurrent = _id === currentId;
      const index = chapters.findIndex((chapter) => chapter._id === _id);
      const next = chapters[index + 1] ?? chapters[index - 1];
      const session = current?.chapterId === _id ? current : null;
      // 지운 챕터에 뒤늦게 저장하지 않게 한다.
      await session?.flush();
      session?.pause();
      try {
        await sendRemove({ chapterId: _id });
      } catch (error) {
        session?.resume();
        throw error;
      }
      if (!isCurrent) {
        return;
      }
      await (next === undefined
        ? navigate({ to: "/books/$projectId", params: { projectId }, replace: true })
        : navigate({
            to: "/books/$projectId/chapters/$chapterId",
            params: { projectId, chapterId: next._id },
            replace: true,
          }));
    },
  };
}
