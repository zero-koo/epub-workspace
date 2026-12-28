import { api } from "@epub/backend/convex/_generated/api.js";
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery_experimental as useQueryResult } from "convex/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { codeMessage, errorMessage } from "../../lib/messages.js";
import { Banner } from "../../ui/banner.js";
import { Button } from "../../ui/button.js";
import { notify } from "../../ui/notices.js";
import { SkipLinks } from "../../ui/skipLinks.js";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states.js";
import { AccountMenu } from "../account/index.js";
import { BookInfo } from "../bookInfo/index.js";
import { useStartImport } from "../imports/index.js";
import { UnsavedNotice } from "../recovery/index.js";
import { useTitleFocus } from "../trash/focus.js";
import { restoreFailure } from "../trash/restore.js";
import { titleAsObject } from "../trash/title.js";
import { saveBook } from "../writing/session.js";
import { BookTile } from "./bookTile.js";
import { useCoverUrls } from "./coverUrls.js";
import { DropZone } from "./dropZone.js";
import { chooseFiles } from "./files.js";
import { NewBook } from "./newBook.js";

type Project = Doc<"projects">;

const MAIN = "library";
/** 작가 한 명의 활성 프로젝트 한도(docs/REQUIREMENTS.md §7.1). */
const PROJECT_LIMIT = 20;
const SKELETONS = ["a", "b", "c", "d", "e", "f"];
const GRID = "grid grid-cols-[repeat(auto-fill,minmax(9.25rem,1fr))] gap-x-4 gap-y-6";

/** 하려던 일이 안 된 까닭. 격자 위에 남는다. 가져오지 않은 파일이면 까닭마다 이름이 있다. */
type Problems = ReadonlyMap<string, string[]>;
const NO_PROBLEMS: Problems = new Map();
const problem = (message: string): Problems => new Map([[message, []]]);

/** 서재(docs/SCREENS.md §5). */
export function Library() {
  const [attempt, setAttempt] = useState(0);
  return (
    <LibraryScreen isRetry={attempt > 0} key={attempt} onRetry={() => setAttempt(attempt + 1)} />
  );
}

/** 실패한 구독은 다시 붙어야 새로 받으므로, 다시 시도하면 화면을 새로 만든다. */
function LibraryScreen({ isRetry, onRetry }: { isRetry: boolean; onRetry: () => void }) {
  const result = useQueryResult({ query: api.projects.list, args: {} });
  const books = result.status === "success" ? result.data : undefined;
  const title = useTitleFocus(books?.length, isRetry);
  const startImport = useStartImport();
  const fileInput = useRef<HTMLInputElement>(null);
  const [isMaking, setIsMaking] = useState(false);
  const [problems, setProblems] = useState(NO_PROBLEMS);

  /** 이미 가득 찼으면 창을 열기 전에 알린다. 진행 중인 가져오기는 서버만 세므로 덜 찼어도 서버가 거절할 수 있다. */
  const hasRoom = (): boolean => {
    const isFull = (books?.length ?? 0) >= PROJECT_LIMIT;
    setProblems(isFull ? problem(codeMessage("project-limit-reached")) : NO_PROBLEMS);
    return !isFull;
  };
  const takeFiles = (files: File[]) => {
    if (!hasRoom()) {
      return;
    }
    const { accepted, refused } = chooseFiles(files);
    setProblems(refused);
    if (accepted.length > 0) {
      startImport(accepted);
    }
  };

  const importButton = (
    <Button onClick={() => hasRoom() && fileInput.current?.click()}>가져오기</Button>
  );
  const newBookButton = (
    <Button onClick={() => hasRoom() && setIsMaking(true)} variant="primary">
      새 책
    </Button>
  );
  return (
    <>
      <SkipLinks links={[{ id: MAIN, label: "본문으로 건너뛰기" }]} />
      <header className="sticky top-0 z-10 flex h-13 items-center gap-2 border-line border-b bg-panel px-4">
        <h1
          className="mr-auto min-w-0 truncate font-semibold text-title outline-none"
          ref={title}
          tabIndex={-1}
        >
          서재
        </h1>
        {importButton}
        {newBookButton}
        <AccountMenu />
      </header>
      {/* 초점이나 알림을 화면에 들일 때 붙박이 막대에 가리지 않게 한다. */}
      <main
        className="flex flex-col gap-4 p-4 outline-none **:scroll-mt-16 md:p-6"
        id={MAIN}
        tabIndex={-1}
      >
        <ProblemList problems={problems} />
        <UnsavedNotice />
        {result.status === "pending" && (
          <Loading label="서재를 불러오는 중">
            <div className={GRID}>
              {SKELETONS.map((key) => (
                <Skeleton className="aspect-2/3" key={key} />
              ))}
            </div>
          </Loading>
        )}
        {result.status === "error" && (
          <Failure message="서재를 불러오지 못했습니다." onRetry={onRetry} />
        )}
        {books !== undefined && (
          <Shelf
            books={books}
            emptyActions={
              <>
                {newBookButton}
                {importButton}
              </>
            }
            onProblems={setProblems}
          />
        )}
      </main>
      <input
        accept=".epub,application/epub+zip"
        aria-label="가져올 EPUB"
        hidden={true}
        multiple={true}
        onChange={({ currentTarget }) => {
          takeFiles([...(currentTarget.files ?? [])]);
          // 같은 파일을 다시 골라도 바뀐 것으로 본다.
          currentTarget.value = "";
        }}
        ref={fileInput}
        type="file"
      />
      <DropZone onFiles={takeFiles} />
      <NewBook onClose={() => setIsMaking(false)} open={isMaking} />
    </>
  );
}

/** 격자를 아래로 내린 채 누르거나 놓아도 까닭이 보이게 한다. */
function ProblemList({ problems }: { problems: Problems }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problems.size > 0) {
      list.current?.scrollIntoView({ block: "nearest" });
    }
  }, [problems]);
  return problems.size === 0 ? null : (
    <div className="flex flex-col gap-2" ref={list}>
      {[...problems].map(([message, fileNames]) =>
        fileNames.length === 0 ? (
          <Banner key={message} title={message} tone="danger" />
        ) : (
          <Banner key={message} title={message} tone="danger">
            <p className="wrap-anywhere">{fileNames.join(", ")}</p>
          </Banner>
        ),
      )}
    </div>
  );
}

interface ShelfProps {
  books: Project[];
  emptyActions: ReactNode;
  onProblems: (problems: Problems) => void;
}

function Shelf({ books, emptyActions, onProblems }: ShelfProps) {
  const move = useMutation(api.trash.move);
  const restore = useMutation(api.trash.restore);
  const covers = useCoverUrls(books.flatMap(({ coverAssetId }) => coverAssetId ?? []));
  const navigate = useNavigate();
  /** 닫은 뒤에도 사라지는 동안 내용이 남도록 책을 함께 둔다. */
  const [info, setInfo] = useState<{ projectId: Id<"projects">; isOpen: boolean } | null>(null);
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);

  const bringBack = async (projectId: Id<"projects">) => {
    try {
      await restore({ projectId });
    } catch (error) {
      const message = restoreFailure(error);
      if (isShown.current) {
        onProblems(problem(message));
      } else {
        // 「되돌리기」는 다른 화면에서도 눌린다. 거기에는 까닭을 남길 자리가 없다.
        notify(message, { label: "휴지통 보기", run: () => void navigate({ to: "/trash" }) });
      }
    }
  };
  const moveToTrash = async ({ _id: projectId, title }: Project) => {
    onProblems(NO_PROBLEMS);
    try {
      await saveBook(projectId);
      await move({ projectId });
      notify(`${titleAsObject(title)} 휴지통으로 옮겼습니다.`, {
        label: "되돌리기",
        run: () => void bringBack(projectId),
      });
    } catch (error) {
      onProblems(problem(errorMessage(error)));
    }
  };

  return (
    <>
      {books.length === 0 ? (
        <Empty hint="새로 쓰거나 가지고 있는 EPUB 을 가져오세요." title="아직 책이 없습니다.">
          {emptyActions}
        </Empty>
      ) : (
        <ul className={GRID}>
          {books.map((book) => {
            const { coverAssetId } = book;
            return (
              <BookTile
                book={book}
                coverUrl={coverAssetId && covers.urls.get(coverAssetId)}
                key={book._id}
                onCoverBroken={() => coverAssetId && covers.onBroken(coverAssetId)}
                onInfo={() => setInfo({ projectId: book._id, isOpen: true })}
                onTrash={() => void moveToTrash(book)}
              />
            );
          })}
        </ul>
      )}
      {info !== null && (
        <BookInfo
          onClose={() => setInfo({ ...info, isOpen: false })}
          open={info.isOpen}
          projectId={info.projectId}
        />
      )}
    </>
  );
}
