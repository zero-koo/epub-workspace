import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import {
  type Anchor,
  arrange,
  chaptersIn,
  isPart,
  type Outline,
  orderOf,
  type Part,
  type Place,
  partOf,
  placeChapter,
  placePart,
} from "@epub/backend/convex/lib/outline.js";
import { useNavigate } from "@tanstack/react-router";
import type { OptimisticLocalStore } from "convex/browser";
import { useConvex, useMutation } from "convex/react";
import { useRef, useState } from "react";
import type { BookSession } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { errorMessage } from "../../lib/messages.js";
import { titleAsObject } from "../../lib/particle.js";
import { notify } from "../../ui/notices.js";
import { forgetChapterDraft } from "../recovery/device.js";
import { type Chapter, titleOf } from "./chapter.js";
import { mergeIntoPrevious } from "./merging.js";

/** 마지막으로 한 일의 결과. `done` 은 읽어 주기만 하고 `failed` 는 목록 위에 남는다. */
export interface Outcome {
  kind: "done" | "failed";
  text: string;
}

export interface ChapterActions {
  outcome: Outcome | null;
  isCreating: boolean;
  /** 챕터를 만들어 연다. 부가 있는 책이면 `partId` 의 끝에, `null` 이면 책의 맨 끝, 부 밖에 둔다. */
  create: (partId: string | null) => Promise<void>;
  move: (chapterId: Id<"chapters">, place: Place) => void;
  rename: (chapter: Chapter, title: string) => void;
  setDraft: (chapter: Chapter, isDraft: boolean) => void;
  /** 바로 앞 챕터에 합친다. 지금 챕터면 앞 챕터를 열고 이어진 자리로 간다. 합치지 못하면 `false` 다. */
  merge: (chapter: Chapter) => Promise<boolean>;
  /** 지금 챕터면 다음, 없으면 앞 챕터를 연다. 지우지 못하면 던진다. */
  remove: (chapter: Chapter) => Promise<void>;
  /** 부를 만들고 준다. `from` 부터 그 부의 끝이나 다음 부 앞까지를 담고, 없으면 책의 맨 끝에 빈 부를 둔다. 못 만들면 `null`. */
  createPart: (from?: Chapter) => Promise<Pick<Part, "partId" | "title"> | null>;
  renamePart: (partId: string, title: string) => void;
  /** 부를 챕터째 `after` 뒤로 옮긴다. */
  movePart: (partId: string, after: Anchor | null) => void;
  /** 부만 없앤다. 챕터는 남는다. */
  removePart: (part: Part) => void;
}

const ORDER_FAILED = "순서를 바꾸지 못했습니다.";

/**
 * 챕터 목록에서 하는 일. 만들기와 챕터 지우기 말고는 답을 기다리지 않고 바로 보이고, 서버가 거절하면 Convex 가 되돌린다.
 */
export function useChapterActions(
  book: BookSession,
  { chapters, outline }: { chapters: readonly Chapter[]; outline: Outline },
  currentId: Id<"chapters"> | null,
): ChapterActions {
  const { projectId, current } = book;
  const navigate = useNavigate();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const patchList = (
    store: OptimisticLocalStore,
    id: Id<"chapters">,
    patch: Partial<Pick<Chapter, "isDraft" | "title">>,
  ) => {
    const list = store.getQuery(api.chapters.list, { projectId });
    if (list !== undefined) {
      store.setQuery(
        api.chapters.list,
        { projectId },
        list.map((chapter) => (chapter._id === id ? { ...chapter, ...patch } : chapter)),
      );
    }
  };
  /** 서버와 같은 셈으로 짜임을 바꾼다. 그사이 없어진 것이 끼면 그대로 둔다. */
  const updateOutline = (
    store: OptimisticLocalStore,
    change: (outline: Outline) => Outline | null,
  ) => {
    const list = store.getQuery(api.chapters.list, { projectId });
    const parts = store.getQuery(api.parts.list, { projectId });
    const ids = list?.map(({ _id }) => _id);
    const next = ids && parts && change(arrange(ids, parts));
    if (!(list && next)) {
      return;
    }
    const byId = new Map(list.map((chapter) => [chapter._id, chapter]));
    store.setQuery(
      api.chapters.list,
      { projectId },
      orderOf(next).flatMap((id) => byId.get(id) ?? []),
    );
    store.setQuery(api.parts.list, { projectId }, next.some(isPart) ? next : []);
  };

  const sendCreate = useMutation(api.chapters.create);
  const sendMove = useMutation(api.parts.moveChapter).withOptimisticUpdate(
    (store, { chapterId, ...place }) =>
      updateOutline(store, (shown) => placeChapter(shown, chapterId, place)),
  );
  const sendRename = useMutation(api.chapters.rename).withOptimisticUpdate(
    (store, { chapterId, title }) => patchList(store, chapterId, { title }),
  );
  const sendDraft = useMutation(api.chapters.setDraft).withOptimisticUpdate(
    (store, { chapterId, isDraft }) => patchList(store, chapterId, { isDraft }),
  );
  const sendCreatePart = useMutation(api.parts.create);
  const sendRenamePart = useMutation(api.parts.rename).withOptimisticUpdate(
    (store, { partId, title }) =>
      updateOutline(store, (shown) =>
        shown.map((item) => (isPart(item) && item.partId === partId ? { ...item, title } : item)),
      ),
  );
  const sendMovePart = useMutation(api.parts.move).withOptimisticUpdate(
    (store, { partId, after }) => updateOutline(store, (shown) => placePart(shown, partId, after)),
  );
  // 가져온 책에서는 부를 없애면 그 아래에 있던 묶음이 부로 나온다. 그것은 서버의 답에서 보인다.
  const sendRemovePart = useMutation(api.parts.remove).withOptimisticUpdate((store, { partId }) =>
    updateOutline(store, (shown) =>
      shown.flatMap((item) =>
        isPart(item) && item.partId === partId
          ? item.chapterIds.map((chapterId) => ({ chapterId }))
          : item,
      ),
    ),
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

  /** 바꾼 뒤의 짜임에서 챕터나 부가 있는 자리. */
  const placeText = (next: Outline, name: string, isIt: (item: Outline[number]) => boolean) => {
    const position = formatCount(next.findIndex(isIt) + 1);
    const count = formatCount(next.length);
    return next.some(isPart)
      ? `${name}, 부 밖 ${count}줄 가운데 ${position}번째로 옮겼습니다`
      : `${name}, ${count}개 가운데 ${position}번째로 옮겼습니다`;
  };

  return {
    outcome,
    isCreating,
    create: async (partId) => {
      setIsCreating(true);
      setOutcome(null);
      try {
        const chapterId = await sendCreate({
          ...{ projectId, title: `${chapters.length + 1}화` },
          ...(outline.some(isPart) && { partId }),
        });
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
    move: (chapterId, place) => {
      const chapter = chapters.find(({ _id }) => _id === chapterId);
      const next = placeChapter(outline, chapterId, place);
      if (chapter === undefined || next === null) {
        return;
      }
      const name = titleOf(chapter);
      const part = partOf(next, chapterId);
      const text = part
        ? `${name}, 『${titleOf(part)}』 ${formatCount(part.chapterIds.length)}개 가운데 ${formatCount(part.chapterIds.indexOf(chapterId) + 1)}번째로 옮겼습니다`
        : placeText(next, name, (item) => !isPart(item) && item.chapterId === chapterId);
      void attempt(sendMove({ chapterId, ...place }), ORDER_FAILED, { kind: "done", text });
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
    createPart: async (from) => {
      setIsCreating(true);
      setOutcome(null);
      try {
        const title = `${outline.filter(isPart).length + 1}부`;
        const partId = await sendCreatePart({
          ...{ projectId, title },
          ...(from !== undefined && { from: from._id }),
        });
        return { partId, title };
      } catch (error) {
        setOutcome({ kind: "failed", text: errorMessage(error) });
        return null;
      } finally {
        setIsCreating(false);
      }
    },
    renamePart: (partId, title) =>
      void attempt(sendRenamePart({ projectId, partId, title }), "이름을 바꾸지 못했습니다."),
    movePart: (partId, after) => {
      const next = placePart(outline, partId, after);
      const part = next?.find((item) => isPart(item) && item.partId === partId);
      if (next && part && isPart(part)) {
        const text = placeText(next, titleOf(part), (item) => item === part);
        void attempt(sendMovePart({ projectId, partId, after }), ORDER_FAILED, {
          ...{ kind: "done", text },
        });
      }
    },
    removePart: (part) => {
      const kept = chaptersIn(part).length > 0 ? " 챕터는 그대로 있습니다" : "";
      void attempt(sendRemovePart({ projectId, partId: part.partId }), "부를 없애지 못했습니다.", {
        ...{ kind: "done", text: `${titleAsObject(titleOf(part))} 없앴습니다.${kept}` },
      });
    },
  };
}
