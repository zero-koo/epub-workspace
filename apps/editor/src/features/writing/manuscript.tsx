import "./manuscript.css";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import { EditorContent } from "@tiptap/react";
import { useConvex } from "convex/react";
import { useEffect, useState } from "react";
import { MANUSCRIPT_FONT, useSetting } from "../../lib/settings.js";
import { Button, ButtonLink } from "../../ui/button.js";
import { notify } from "../../ui/notices.js";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states.js";
import { Formatting } from "../formatting/index.js";
import type { ChapterView } from "./book.js";
import { ChapterTitle } from "./chapterTitle.js";
import { refresh } from "./newerEditor.js";
import type { OpenChapter } from "./openChapter.js";
import { placeCursor } from "./place.js";
import { RejectedBanner } from "./rejectedBanner.js";
import { SplitFailure } from "./splitFailure.js";
import { splitAtCursor } from "./splitting.js";

export interface ManuscriptProps {
  projectId: Id<"projects">;
  chapterId: Id<"chapters">;
  view: ChapterView;
  /** 서버의 챕터 제목. 아직 받지 못했으면 `null` 이다. */
  title: string | null;
  /** 책의 언어. */
  language: string | undefined;
  at?: string | undefined;
  onRetry: () => void;
  onOpenImages?: (() => void) | undefined;
}

/** 원고(docs/SCREENS.md §9.2, §9.7). */
export function Manuscript({
  projectId,
  chapterId,
  view,
  title,
  language,
  at,
  onRetry,
  onOpenImages,
}: ManuscriptProps) {
  const [font] = useSetting(MANUSCRIPT_FONT);
  switch (view.kind) {
    case "failed":
      return (
        <Failure
          message="챕터를 불러오지 못했습니다. 글은 서버에 그대로 있습니다."
          onRetry={onRetry}
        />
      );
    case "newer":
      return (
        <Empty title="새 버전의 편집기에서 쓴 글입니다. 새로고침해 주세요.">
          <Button onClick={refresh}>새로고침</Button>
        </Empty>
      );
    case "missing":
      return (
        <Empty hint="지웠거나 볼 수 없는 책입니다." title="찾을 수 없습니다.">
          <ButtonLink to="/">서재로</ButtonLink>
        </Empty>
      );
    case "loading":
    case "open": {
      const chapter = view.kind === "open" ? view.chapter : null;
      return (
        <div
          className={`mx-auto flex max-w-140 flex-col gap-6 px-6 py-8 ${font === "serif" ? "font-serif" : ""}`}
          lang={language}
        >
          {title !== null && <ChapterTitle chapter={chapter} chapterId={chapterId} title={title} />}
          {chapter === null ? (
            <LoadingText />
          ) : (
            <Text
              at={at}
              chapter={chapter}
              onOpenImages={onOpenImages}
              projectId={projectId}
              title={title ?? ""}
            />
          )}
        </div>
      );
    }
  }
}

interface TextProps extends Pick<ManuscriptProps, "at" | "onOpenImages" | "projectId"> {
  chapter: OpenChapter;
  title: string;
}

function Text({ projectId, chapter, title, at, onOpenImages }: TextProps) {
  const { editor } = chapter.session();
  const rejection = chapter.bodyRejection();
  const splitting = useSplitting(projectId, chapter, title);
  useEffect(() => {
    if (at !== undefined) {
      placeCursor(editor, at);
    }
  }, [editor, at]);
  return (
    <>
      {rejection !== null && <RejectedBanner editor={editor} rejection={rejection} />}
      {splitting.failure !== null && (
        <SplitFailure message={splitting.failure} onClose={splitting.dismiss} />
      )}
      <Formatting editor={editor} onOpenImages={onOpenImages} onSplit={splitting.split} />
      <EditorContent editor={editor} />
    </>
  );
}

/** 나누면 새 챕터로 간다. 나누지 못하면 까닭을 남기고 커서는 그 자리에 있다. */
function useSplitting(projectId: Id<"projects">, chapter: OpenChapter, title: string) {
  const convex = useConvex();
  const navigate = useNavigate();
  const [failure, setFailure] = useState<string | null>(null);
  const { editor } = chapter.session();

  const split = async () => {
    // 복구 제안이 멈춰 둔 원고이거나 이미 나누는 중이다.
    if (!editor.isEditable) {
      return;
    }
    setFailure(null);
    const outcome = await splitAtCursor(convex, chapter, title);
    if (outcome.kind === "failed") {
      setFailure(outcome.message);
      editor.commands.focus();
      return;
    }
    await navigate({
      to: "/books/$projectId/chapters/$chapterId",
      params: { projectId, chapterId: outcome.chapterId },
      state: { focusTitle: true },
    });
    notify(
      outcome.hasHistory
        ? "챕터를 나눴습니다. 나누기 전의 글은 앞 챕터의 버전 기록에 있습니다."
        : "챕터를 나눴습니다.",
    );
  };
  const dismiss = () => {
    setFailure(null);
    editor.commands.focus();
  };
  return { failure, dismiss, split: () => void split() };
}

function LoadingText() {
  return (
    <Loading label="원고를 불러오는 중">
      <div className="flex flex-col gap-4">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-11/12" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    </Loading>
  );
}
