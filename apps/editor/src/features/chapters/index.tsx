import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { arrange, type Outline, partOf } from "@epub/backend/convex/lib/outline.js";
import { Plus } from "lucide-react";
import { type ReactNode, type Ref, useMemo, useRef, useState } from "react";
import type { BookSession } from "../../contracts.js";
import { type Live, useLiveQuery } from "../../lib/liveQuery.js";
import { IconButton } from "../../ui/button.js";
import { Menu, MenuItem } from "../../ui/menu.js";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states.js";
import { type ChapterActions, useChapterActions } from "./actions.js";
import type { Chapter } from "./chapter.js";
import { type Asking, type Question, Questions } from "./questions.js";
import { Rows } from "./rows.js";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** 방금 만든 챕터다. 원고가 제목 칸에 초점을 둔다. */
    focusTitle?: boolean;
  }
}

const NO_CHAPTERS: Chapter[] = [];
const NO_PARTS: Outline = [];
const SKELETONS = ["a", "b", "c", "d", "e", "f", "g", "h"];

export interface ChapterListProps {
  book: BookSession;
  /** 챕터가 하나도 없는 책이면 `null` 이다. */
  chapterId: Id<"chapters"> | null;
  listing: Live<Chapter[]>;
}

/** 챕터 목록(docs/SCREENS.md §10). */
export function ChapterList({ book, chapterId, listing }: ChapterListProps) {
  const parting = useLiveQuery(api.parts.list, { projectId: book.projectId });
  const error = listing.error ?? parting.error;
  const isReady = error === null && listing.value !== undefined && parting.value !== undefined;
  const chapters = isReady ? (listing.value ?? NO_CHAPTERS) : NO_CHAPTERS;
  const listed = isReady ? (parting.value ?? NO_PARTS) : NO_PARTS;
  const outline = useMemo(
    () =>
      arrange(
        chapters.map(({ _id }) => _id),
        listed,
      ),
    [chapters, listed],
  );
  const actions = useChapterActions(book, { chapters, outline }, chapterId);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [madePartId, setMadePartId] = useState<string | null>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);

  const ask = (question: Question) => setAsking({ ...question, isOpen: true });
  /** 만든 부의 이름을 바로 묻는다. */
  const makePart = async (from?: Chapter) => {
    const part = await actions.createPart(from);
    if (part !== null) {
      setMadePartId(part.partId);
      ask({ kind: "renamePart", part });
    }
  };

  return (
    <div className="flex-1 pb-2" ref={areaRef}>
      <Header
        actions={actions}
        isReady={isReady}
        onCreate={() => {
          const part = chapterId === null ? undefined : partOf(outline, chapterId);
          return void actions.create(part?.partId ?? null);
        }}
        onCreatePart={() => void makePart()}
        ref={headerRef}
      />
      {error === null ? (
        !isReady && <LoadingRows />
      ) : (
        <Failure
          message="챕터 목록을 불러오지 못했습니다."
          onRetry={() => {
            for (const live of [listing, parting]) {
              if (live.error !== null) {
                live.retry();
              }
            }
          }}
        />
      )}
      {isReady && outline.length === 0 && <Empty title="챕터가 없습니다." />}
      {outline.length > 0 && (
        <Rows
          actions={actions}
          areaRef={areaRef}
          book={book}
          chapters={chapters}
          currentId={chapterId}
          headerRef={headerRef}
          madePartId={madePartId}
          onAsk={ask}
          onStartPart={(from) => void makePart(from)}
          outline={outline}
        />
      )}
      {asking !== null && (
        <Questions
          actions={actions}
          asking={asking}
          onClose={() => setAsking((last) => last && { ...last, isOpen: false })}
        />
      )}
    </div>
  );
}

interface HeaderProps {
  actions: ChapterActions;
  isReady: boolean;
  onCreate: () => void;
  onCreatePart: () => void;
  ref: Ref<HTMLElement>;
}

function Header({
  actions: { isCreating, outcome },
  isReady,
  onCreate,
  onCreatePart,
  ref,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-10 bg-panel px-2 py-2" ref={ref}>
      <div className="flex items-center justify-between pl-2">
        <h2 className="font-semibold">챕터</h2>
        <Menu
          trigger={
            <IconButton
              disabled={!isReady}
              icon={Plus}
              isPending={isCreating}
              label="새로 만들기"
            />
          }
        >
          <MenuItem onSelect={onCreate}>새 챕터</MenuItem>
          <MenuItem onSelect={onCreatePart}>새 부</MenuItem>
        </Menu>
      </div>
      {outcome?.kind === "failed" && (
        <p className="px-2 pt-1 text-danger text-status" role="alert">
          {outcome.text}
        </p>
      )}
      <p className="sr-only" role="status">
        {outcome?.kind === "done" && outcome.text}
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
