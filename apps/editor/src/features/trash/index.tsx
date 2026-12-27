import { api } from "@epub/backend/convex/_generated/api.js";
import type { TrashedProject } from "@epub/backend/convex/trash.js";
import { useMutation, useQuery_experimental as useQueryResult } from "convex/react";
import { useState } from "react";
import { formatDay } from "../../lib/format.js";
import { Banner } from "../../ui/banner.js";
import { Button, ButtonLink } from "../../ui/button.js";
import { ConfirmDialog } from "../../ui/dialog.js";
import { notify } from "../../ui/notices.js";
import { SkipLinks } from "../../ui/skipLinks.js";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states.js";
import { useFocusAfterRemoval } from "./focus.js";
import { restoreFailure } from "./restore.js";
import { titleAsObject } from "./title.js";

const MAIN = "trash";
const DAY = 24 * 60 * 60 * 1000;
/** 서버가 휴지통의 책을 지우기까지의 날(docs/adr/0023). */
const KEPT_DAYS = 30;

/** 휴지통(docs/SCREENS.md §6). */
export function Trash() {
  const [attempt, setAttempt] = useState(0);
  return <TrashScreen key={attempt} onRetry={() => setAttempt(attempt + 1)} />;
}

/** 실패한 구독은 다시 붙어야 새로 받으므로, 다시 시도하면 화면을 새로 만든다. */
function TrashScreen({ onRetry }: { onRetry: () => void }) {
  const result = useQueryResult({ query: api.trash.list, args: {} });
  const title = useFocusAfterRemoval(result.status === "success" ? result.data.length : undefined);
  return (
    <>
      <SkipLinks links={[{ id: MAIN, label: "본문으로 건너뛰기" }]} />
      <main
        className="mx-auto flex max-w-180 flex-col gap-6 p-4 outline-none md:p-6"
        id={MAIN}
        tabIndex={-1}
      >
        <header className="flex flex-col items-start gap-2">
          <div className="-ml-3">
            <ButtonLink to="/" variant="quiet">
              ← 서재
            </ButtonLink>
          </div>
          <h1 className="font-semibold text-title outline-none" ref={title} tabIndex={-1}>
            휴지통
          </h1>
          <p className="text-muted">휴지통의 책은 {KEPT_DAYS}일 뒤 영구히 지워집니다.</p>
        </header>
        {result.status === "pending" && (
          <Loading label="휴지통을 불러오는 중">
            <div className="flex flex-col gap-4">
              <Skeleton className="h-12" />
              <Skeleton className="h-12" />
              <Skeleton className="h-12" />
            </div>
          </Loading>
        )}
        {result.status === "error" && (
          <Failure message="휴지통을 불러오지 못했습니다." onRetry={onRetry} />
        )}
        {result.status === "success" && <TrashedBooks books={result.data} />}
      </main>
    </>
  );
}

function TrashedBooks({ books }: { books: TrashedProject[] }) {
  const restore = useMutation(api.trash.restore);
  const purge = useMutation(api.trash.purgeNow);
  const [restoring, setRestoring] = useState<TrashedProject["_id"] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [asked, setAsked] = useState<TrashedProject | null>(null);
  const [isAsking, setIsAsking] = useState(false);

  const bringBack = async ({ _id: projectId, title }: TrashedProject) => {
    setRestoring(projectId);
    setFailure(null);
    try {
      await restore({ projectId });
      notify(`${titleAsObject(title)} 되살렸습니다.`);
    } catch (error) {
      setFailure(restoreFailure(error));
    }
    setRestoring(null);
  };

  return (
    <>
      {failure !== null && <Banner title={failure} tone="danger" />}
      {books.length === 0 ? (
        <Empty title="휴지통이 비어 있습니다." />
      ) : (
        <ul className="flex flex-col">
          {books.map((book) => (
            <TrashedBook
              book={book}
              isRestoring={restoring === book._id}
              key={book._id}
              onPurge={() => {
                setAsked(book);
                setIsAsking(true);
              }}
              onRestore={() => void bringBack(book)}
            />
          ))}
        </ul>
      )}
      <ConfirmDialog
        confirmLabel="영구 삭제"
        description="챕터, 버전 기록, 이미지가 모두 지워지고 되살릴 수 없습니다."
        onClose={() => setIsAsking(false)}
        onConfirm={async () => {
          if (asked !== null) {
            await purge({ projectId: asked._id });
            notify(`${titleAsObject(asked.title)} 영구히 지웠습니다.`);
          }
        }}
        open={isAsking}
        title={`${titleAsObject(asked?.title ?? "")} 영구히 지울까요?`}
      />
    </>
  );
}

interface TrashedBookProps {
  book: TrashedProject;
  isRestoring: boolean;
  onRestore: () => void;
  onPurge: () => void;
}

function TrashedBook({ book, isRestoring, onRestore, onPurge }: TrashedBookProps) {
  const titleId = `trashed-${book._id}`;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-line border-b py-3">
      <div className="min-w-40 flex-1">
        <p className="wrap-anywhere font-medium" id={titleId}>
          {book.title}
        </p>
        <p className="text-muted text-status">{timeLeft(book.deletedAt, Date.now())}</p>
      </div>
      <div className="flex gap-2">
        <Button aria-describedby={titleId} isPending={isRestoring} onClick={onRestore}>
          되살리기
        </Button>
        <Button aria-describedby={titleId} onClick={onPurge} variant="danger">
          영구 삭제
        </Button>
      </div>
    </li>
  );
}

/** `12월 25일에 옮김 · 28일 남음`. 정리 작업은 하루에 몇 번만 돌아 기한이 지난 책도 잠깐 보인다. */
export function timeLeft(deletedAt: number, now: number): string {
  const days = Math.ceil((deletedAt + KEPT_DAYS * DAY - now) / DAY);
  return `${formatDay(deletedAt, now)}에 옮김 · ${days > 0 ? `${days}일 남음` : "곧 지워짐"}`;
}
