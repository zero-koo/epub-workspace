import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import type { OptimisticLocalStore } from "convex/browser";
import { useConvex, useMutation } from "convex/react";
import { useRef, useState } from "react";
import type { BookSession } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { errorMessage } from "../../lib/messages.js";
import { notify } from "../../ui/notices.js";
import { forgetChapterDraft } from "../recovery/device.js";
import { type Chapter, titleOf } from "./chapter.js";
import { mergeIntoPrevious } from "./merging.js";
import { placeAfter, previousAt } from "./order.js";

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
  /** 바로 앞 챕터에 합친다. 지금 챕터면 앞 챕터를 열고 이어진 자리로 간다. 합치지 못하면 `false` 다. */
  merge: (chapter: Chapter) => Promise<boolean>;
  /** 지금 챕터면 다음, 없으면 앞 챕터를 연다. 지우지 못하면 던진다. */
  remove: (chapter: Chapter) => Promise<void>;
}

/**
 * 챕터 목록에서 하는 일. 만들기와 지우기 말고는 답을 기다리지 않고 바로 보이고, 서버가 거절하면 Convex 가 되돌린다.
 */
export function useChapterActions(
  book: BookSession,
  chapters: readonly Chapter[],
  currentId: Id<"chapters"> | null,
): ChapterActions {
  const { projectId, current } = book;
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
  const convex = useConvex();
  const isMerging = useRef(false);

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
    merge: async (chapter) => {
      const previous = chapters[chapters.indexOf(chapter) - 1];
      if (previous === undefined || isMerging.current) {
        return false;
      }
      isMerging.current = true;
      setOutcome(null);
      const result = await mergeIntoPrevious(convex, book, chapter, previous);
      isMerging.current = false;
      if (result.kind === "failed") {
        setOutcome({ kind: "failed", text: result.message });
        return false;
      }
      if (chapter._id === currentId) {
        await navigate({
          to: "/books/$projectId/chapters/$chapterId",
          params: { projectId, chapterId: previous._id },
          search: { at: String(result.at) },
          replace: true,
        });
      }
      const becameDraft = chapter.isDraft && !previous.isDraft;
      notify(
        `앞 챕터에 합쳤습니다. 합치기 전의 글은 『${titleOf(previous)}』의 버전 기록에 있습니다.${becameDraft ? " 초안이 섞여 합친 챕터도 초안입니다." : ""}`,
      );
      return true;
    },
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
      forgetChapterDraft(_id);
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
