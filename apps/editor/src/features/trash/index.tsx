import { api } from "@epub/backend/convex/_generated/api.js";
import type { TrashedProject } from "@epub/backend/convex/trash.js";
import { useMutation, useQuery_experimental as useQueryResult } from "convex/react";
import { useState } from "react";
import { formatDay } from "../../lib/format.js";
import { titleAsObject } from "../../lib/particle.js";
import { Button, ButtonLink } from "../../ui/button.js";
import { ConfirmDialog } from "../../ui/dialog.js";
import { notify } from "../../ui/notices.js";
import { SkipLinks } from "../../ui/skipLinks.js";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states.js";
import { useTitleFocus } from "./focus.js";
import { restoreFailure } from "./restore.js";

const MAIN = "trash";
const DAY = 24 * 60 * 60 * 1000;
/** 서버가 휴지통의 책을 지우기까지의 날(docs/adr/0023). */
const KEPT_DAYS = 30;

/** 휴지통(docs/SCREENS.md §6). */
export function Trash() {
  const [attempt, setAttempt] = useState(0);
  return (
    <TrashScreen isRetry={attempt > 0} key={attempt} onRetry={() => setAttempt(attempt + 1)} />
  );
}

/** 실패한 구독은 다시 붙어야 새로 받으므로, 다시 시도하면 화면을 새로 만든다. */
function TrashScreen({ isRetry, onRetry }: { isRetry: boolean; onRetry: () => void }) {
  const result = useQueryResult({ query: api.trash.list, args: {} });
  const books = result.status === "success" ? result.data : undefined;
  const title = useTitleFocus(books?.length, isRetry);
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
        {books !== undefined && <TrashedBooks books={books} />}
      </main>
    </>
  );
}

function TrashedBooks({ books }: { books: TrashedProject[] }) {
  const purge = useMutation(api.trash.purgeNow);
  /** 닫은 뒤에도 사라지는 동안 제목이 남도록 책을 함께 둔다. */
  const [question, setQuestion] = useState<{ book: TrashedProject; isOpen: boolean } | null>(null);

  if (books.length === 0 && question?.isOpen !== true) {
    return <Empty title="휴지통이 비어 있습니다." />;
  }
  return (
    <>
      <ul className="flex flex-col">
        {books.map((book) => (
          <TrashedBook
            book={book}
            key={book._id}
            onPurge={() => setQuestion({ book, isOpen: true })}
          />
        ))}
      </ul>
      {question !== null && (
        <ConfirmDialog
          confirmLabel="영구 삭제"
          description="챕터, 버전 기록, 이미지가 모두 지워지고 되살릴 수 없습니다."
          onClose={() => setQuestion({ ...question, isOpen: false })}
          onConfirm={async () => {
            await purge({ projectId: question.book._id });
            notify(`${titleAsObject(question.book.title)} 영구히 지웠습니다.`);
          }}
          open={question.isOpen}
          title={`${titleAsObject(question.book.title)} 영구히 지울까요?`}
        />
      )}
    </>
  );
}

function TrashedBook({ book, onPurge }: { book: TrashedProject; onPurge: () => void }) {
  const restore = useMutation(api.trash.restore);
  const [step, setStep] = useState<"ready" | "restoring" | { failed: string }>("ready");
  const titleId = `trashed-${book._id}`;

  const bringBack = async () => {
    setStep("restoring");
    try {
      await restore({ projectId: book._id });
      notify(`${titleAsObject(book.title)} 되살렸습니다.`);
    } catch (error) {
      setStep({ failed: restoreFailure(error) });
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-line border-b py-3">
      <div className="min-w-40 flex-1">
        <p className="wrap-anywhere font-medium" id={titleId}>
          {book.title}
        </p>
        <p className="text-muted text-status">{timeLeft(book.deletedAt, Date.now())}</p>
      </div>
      <div className="flex gap-2">
        <Button
          aria-describedby={titleId}
          isPending={step === "restoring"}
          onClick={() => void bringBack()}
        >
          되살리기
        </Button>
        <Button aria-describedby={titleId} onClick={onPurge} variant="danger">
          영구 삭제
        </Button>
      </div>
      {typeof step === "object" && (
        <p className="w-full text-danger" role="alert">
          {step.failed}
        </p>
      )}
    </li>
  );
}

/** `12월 25일에 옮김 · 28일 남음`. 정리 작업은 하루에 몇 번만 돌아 기한이 지난 책도 잠깐 보인다. */
export function timeLeft(deletedAt: number, now: number): string {
  // 기기의 시계가 서버보다 늦을 수 있다.
  const days = Math.min(KEPT_DAYS, Math.ceil((deletedAt + KEPT_DAYS * DAY - now) / DAY));
  return `${formatDay(deletedAt, now)}에 옮김 · ${days > 0 ? `${days}일 남음` : "곧 지워짐"}`;
}
