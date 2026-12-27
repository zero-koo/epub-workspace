import "./manuscript.css";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { EditorContent } from "@tiptap/react";
import { useEffect } from "react";
import { MANUSCRIPT_FONT, useSetting } from "../../lib/settings.js";
import { Button, ButtonLink } from "../../ui/button.js";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states.js";
import { Formatting } from "../formatting/index.js";
import type { ChapterView } from "./book.js";
import { ChapterTitle } from "./chapterTitle.js";
import { refresh } from "./newerEditor.js";
import type { OpenChapter } from "./openChapter.js";
import { placeCursor } from "./place.js";
import { RejectedBanner } from "./rejectedBanner.js";

export interface ManuscriptProps {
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
            <Text at={at} chapter={chapter} onOpenImages={onOpenImages} />
          )}
        </div>
      );
    }
  }
}

interface TextProps extends Pick<ManuscriptProps, "at" | "onOpenImages"> {
  chapter: OpenChapter;
}

function Text({ chapter, at, onOpenImages }: TextProps) {
  const { editor } = chapter.session();
  const rejection = chapter.bodyRejection();
  useEffect(() => {
    if (at !== undefined) {
      placeCursor(editor, at);
    }
  }, [editor, at]);
  return (
    <>
      {rejection !== null && <RejectedBanner editor={editor} rejection={rejection} />}
      <Formatting editor={editor} onOpenImages={onOpenImages} />
      <EditorContent editor={editor} />
    </>
  );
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
