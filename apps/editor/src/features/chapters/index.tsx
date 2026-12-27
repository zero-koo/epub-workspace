import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { CatchBoundary, type ErrorComponentProps } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { type ReactNode, type Ref, useRef } from "react";
import type { BookSession } from "../../contracts.js";
import { IconButton } from "../../ui/button.js";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states.js";
import { useKeptQuery } from "../writing/keptQuery.js";
import { type Chapter, type ChapterActions, useChapterActions } from "./actions.js";
import { Rows } from "./rows.js";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** 방금 만든 챕터다. 원고가 제목 칸에 초점을 둔다. */
    focusTitle?: boolean;
  }
}

const NONE: Chapter[] = [];
const SKELETONS = ["a", "b", "c", "d", "e", "f", "g", "h"];

export interface ChapterListProps {
  book: BookSession;
  /** 챕터가 하나도 없는 책이면 `null` 이다. */
  chapterId: Id<"chapters"> | null;
}

/** 챕터 목록(docs/SCREENS.md §10). 불러오지 못해도 집필 화면은 두고 목록만 실패로 보인다. */
export function ChapterList(props: ChapterListProps) {
  return (
    <CatchBoundary errorComponent={ListFailure} getResetKey={() => props.book.projectId}>
      <LoadedList {...props} />
    </CatchBoundary>
  );
}

function ListFailure({ reset }: ErrorComponentProps) {
  return (
    <>
      <h2 className="px-4 py-3 font-semibold">챕터</h2>
      <Failure message="챕터 목록을 불러오지 못했습니다." onRetry={reset} />
    </>
  );
}

function LoadedList({ book, chapterId }: ChapterListProps) {
  const { projectId } = book;
  const chapters = useKeptQuery(api.chapters.list, { projectId });
  const actions = useChapterActions(book, chapters ?? NONE, chapterId);
  const areaRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);

  return (
    <div className="flex-1 pb-2" ref={areaRef}>
      <Header actions={actions} isReady={chapters !== undefined} ref={headerRef} />
      {chapters === undefined && <LoadingRows />}
      {chapters?.length === 0 && <Empty title="챕터가 없습니다." />}
      {chapters !== undefined && chapters.length > 0 && (
        <Rows
          actions={actions}
          areaRef={areaRef}
          book={book}
          chapters={chapters}
          currentId={chapterId}
          headerRef={headerRef}
        />
      )}
    </div>
  );
}

interface HeaderProps {
  actions: ChapterActions;
  isReady: boolean;
  ref: Ref<HTMLElement>;
}

function Header({ actions: { create, isCreating, outcome }, isReady, ref }: HeaderProps) {
  return (
    <header className="sticky top-0 z-10 bg-panel px-2 py-2" ref={ref}>
      <div className="flex items-center justify-between pl-2">
        <h2 className="font-semibold">챕터</h2>
        <IconButton
          disabled={!isReady}
          icon={Plus}
          isPending={isCreating}
          label="새 챕터"
          onClick={() => void create()}
        />
      </div>
      {outcome?.kind === "failed" && (
        <p className="px-2 pt-1 text-danger text-status" role="alert">
          {outcome.text}
        </p>
      )}
      <p className="sr-only" role="status">
        {outcome?.kind === "moved" && outcome.text}
      </p>
    </header>
  );
}

function LoadingRows(): ReactNode {
  return (
    <Loading label="챕터 목록을 불러오는 중">
      <div className="flex flex-col gap-3 px-4 py-2">
        {SKELETONS.map((key) => (
          <Skeleton className="h-6" key={key} />
        ))}
      </div>
    </Loading>
  );
}
