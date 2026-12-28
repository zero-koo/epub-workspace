import { api } from "@epub/backend/convex/_generated/api.js";
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ImportSummary, ImportView } from "@epub/backend/convex/imports.js";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { formatCount } from "../../lib/format.js";
import { type Live, useLiveQueries, useLiveQuery } from "../../lib/liveQuery.js";
import { errorCode } from "../../lib/messages.js";
import { Button, ButtonLink } from "../../ui/button.js";
import { ProgressBar } from "../../ui/progressBar.js";
import { Failure, Loading, NotFound, Skeleton } from "../../ui/states.js";
import { BookInfo } from "../bookInfo/index.js";
import { useTitleFocus } from "../trash/focus.js";
import { type LineState, stageOf, stateOf } from "./lines.js";
import { useUploads } from "./server.js";
import type { UploadsState } from "./uploads.js";
import { groupWarnings, isInBookInfo, type Warning, type WarningGroup } from "./warnings.js";

/** 묶음을 펼치면 한 번에 보이는 줄. */
const PAGE = 50;

interface Book {
  projectId: Id<"projects">;
  title: string;
  chapters: readonly Doc<"chapters">[];
}

type Report =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "broken" }
  | { kind: "trashed" }
  | { kind: "repeated"; importId: Id<"imports"> }
  | { kind: "running"; state: Extract<LineState, { kind: "sending" | "cut" | "working" }> }
  | { kind: "failed"; message: string }
  | { kind: "done"; book: Book; view: ImportView };

const LOADING = { kind: "loading" } as const;

function useReport(importId: Id<"imports">): Report {
  const state = useUploads();
  const { value: view, error } = useLiveQuery(api.imports.get, { importId });
  const progress = view?.progress;
  const target = progress?.status === "done" ? [{ projectId: progress.projectId }] : [];
  const [project] = useLiveQueries(api.projects.get, target);
  const [chapters] = useLiveQueries(api.chapters.list, target);

  if (error !== null) {
    // 주소를 잘못 적으면 id 의 모양이 틀린다.
    const code = errorCode(error);
    const isMissing = code === "not-found" || code === "invalid-arguments";
    return { kind: isMissing ? "missing" : "broken" };
  }
  if (view === undefined || progress === undefined) {
    return LOADING;
  }
  if (progress.status === "duplicate") {
    return { kind: "repeated", importId: progress.duplicateOf };
  }
  return progress.status === "done"
    ? doneReport(progress.projectId, view, project, chapters)
    : unfinishedReport({ importId, ...progress }, state);
}

/** 진행 창의 줄과 같은 단계를 보인다. */
function unfinishedReport(summary: ImportSummary, state: UploadsState): Report {
  const line = stateOf(summary, { ...state, repeats: new Map() });
  if (line === null || line.kind === "done") {
    return LOADING;
  }
  return line.kind === "failed" ? line : { kind: "running", state: line };
}

function doneReport(
  projectId: Id<"projects">,
  view: ImportView,
  project: Live<Doc<"projects">> | undefined,
  chapters: Live<Doc<"chapters">[]> | undefined,
): Report {
  const errors = [project, chapters].flatMap((live) => live?.error ?? []);
  if (errors.length > 0) {
    // 끝난 가져오기의 책을 열 수 없으면 휴지통에 있다.
    const isTrashed = errors.some((error) => errorCode(error) === "not-found");
    return { kind: isTrashed ? "trashed" : "broken" };
  }
  if (project?.value === undefined || chapters?.value === undefined) {
    return LOADING;
  }
  const title = project.value.title || "제목 없음";
  return { kind: "done", book: { projectId, title, chapters: chapters.value }, view };
}

interface ReportProps {
  importId: Id<"imports">;
  isRetry: boolean;
  onRetry: () => void;
}

export function ReportScreen({ importId, isRetry, onRetry }: ReportProps) {
  const report = useReport(importId);
  const title = useTitleFocus(undefined, isRetry);
  if (report.kind === "repeated") {
    return <ReportScreen importId={report.importId} isRetry={isRetry} onRetry={onRetry} />;
  }
  if (report.kind === "missing") {
    return <NotFound />;
  }
  const isRunning = report.kind === "running";
  const ratio = isRunning && report.state.kind === "sending" ? report.state.ratio : null;
  return (
    <main className="mx-auto flex max-w-180 flex-col items-start gap-4 p-4 pb-12 *:max-w-full md:p-6 md:pb-12">
      <div className="-ml-3">
        <ButtonLink to="/" variant="quiet">
          ← 서재
        </ButtonLink>
      </div>
      <h1 className="wrap-anywhere font-semibold text-title outline-none" ref={title} tabIndex={-1}>
        {report.kind === "done" ? report.book.title : "가져오기 보고서"}
      </h1>
      {/* 늘 있어야 글이 바뀔 때 읽어 준다. */}
      <div className={isRunning ? "text-title" : "text-muted"}>
        <p className="inline" role="status">
          {statusOf(report)}
        </p>
        {ratio !== null && <span aria-hidden={true}> {Math.floor(ratio * 100)}%</span>}
      </div>
      <Body onRetry={onRetry} ratio={ratio} report={report} />
    </main>
  );
}

function statusOf(report: Report): string {
  switch (report.kind) {
    case "running":
      return stageOf(report.state);
    case "failed":
      return report.message;
    case "trashed":
      return "휴지통에 있는 책입니다.";
    case "done": {
      const total = totalOf(report.view);
      const toCheck = total === 0 ? "" : ` · 확인할 것 ${formatCount(total)}건`;
      return `챕터 ${formatCount(report.book.chapters.length)}개${toCheck}`;
    }
    default:
      return "";
  }
}

const totalOf = ({ warnings, omittedWarnings }: ImportView): number =>
  warnings.length + omittedWarnings;

interface BodyProps extends Pick<ReportProps, "onRetry"> {
  report: Report;
  ratio: number | null;
}

function Body({ report, ratio, onRetry }: BodyProps) {
  switch (report.kind) {
    case "running":
      return (
        <div className="w-full">
          <ProgressBar label="가져오기" ratio={ratio} />
        </div>
      );
    case "failed":
      return <ButtonLink to="/">서재로</ButtonLink>;
    case "trashed":
      return <ButtonLink to="/trash">휴지통 보기</ButtonLink>;
    case "broken":
      return (
        <Failure message="보고서를 불러오지 못했습니다. 책은 그대로 있습니다." onRetry={onRetry} />
      );
    case "done":
      return <Done book={report.book} view={report.view} />;
    default:
      return (
        <Loading label="보고서를 불러오는 중">
          <div className="flex flex-col gap-4">
            <Skeleton className="h-5 w-60" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        </Loading>
      );
  }
}

function Done({ book, view }: { book: Book; view: ImportView }) {
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const { projectId, chapters } = book;
  const { warnings, omittedWarnings } = view;
  return (
    <>
      <ButtonLink params={{ projectId }} to="/books/$projectId" variant="primary">
        편집기에서 열기
      </ButtonLink>
      {totalOf(view) === 0 ? (
        <p>빠지거나 바뀐 내용이 없습니다.</p>
      ) : (
        <div className="w-full border-line border-t">
          {groupWarnings(warnings).map((group) => (
            <Group
              chapters={chapters}
              group={group}
              key={group.title}
              onBookInfo={() => setIsInfoOpen(true)}
              projectId={projectId}
            />
          ))}
        </div>
      )}
      {omittedWarnings > 0 && (
        <p className="text-muted">이 밖에 {formatCount(omittedWarnings)}건이 더 있습니다.</p>
      )}
      <BookInfo onClose={() => setIsInfoOpen(false)} open={isInfoOpen} projectId={projectId} />
    </>
  );
}

interface BookProps extends Pick<Book, "projectId" | "chapters"> {
  onBookInfo: () => void;
}

function Group({ group: { title, warnings }, ...book }: BookProps & { group: WarningGroup }) {
  const [isOpen, setIsOpen] = useState(false);
  const [count, setCount] = useState(PAGE);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();
  const left = warnings.length - count;
  const Chevron = isOpen ? ChevronDown : ChevronRight;

  // 「더 보기」가 사라질 수 있으므로 새로 나온 첫 줄에서 이어진다.
  useEffect(() => {
    if (count > PAGE) {
      listRef.current?.querySelectorAll("li")[count - PAGE]?.focus();
    }
  }, [count]);

  return (
    <section className="border-line border-b">
      <h2>
        <button
          aria-controls={isOpen ? listId : undefined}
          aria-expanded={isOpen}
          className="flex w-full items-center gap-2 rounded-row py-3 text-left font-semibold hover:bg-selected"
          onClick={() => setIsOpen(!isOpen)}
          type="button"
        >
          <Chevron aria-hidden={true} className="shrink-0" size={18} />
          <span className="min-w-0 flex-1">{title}</span>
          <span className="shrink-0 pr-2 text-muted">{formatCount(warnings.length)}건</span>
        </button>
      </h2>
      {isOpen ? (
        <div className="flex flex-col items-start gap-3 pt-1 pb-4 pl-6">
          <ul className="flex w-full flex-col gap-3" id={listId} ref={listRef}>
            {warnings.slice(0, count).map((warning, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 끝난 가져오기의 경고는 바뀌지 않는다
              <li className="flex flex-col items-start gap-1" key={index} tabIndex={-1}>
                <Place warning={warning} {...book} />
                <p className="text-muted">{warning.message}</p>
              </li>
            ))}
          </ul>
          {left > 0 && (
            <Button onClick={() => setCount(count + PAGE)}>
              {formatCount(Math.min(left, PAGE))}건 더 보기
            </Button>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** 고치러 갈 곳. 갈 곳이 없으면 아무것도 두지 않는다. */
function Place({ warning, projectId, chapters, onBookInfo }: BookProps & { warning: Warning }) {
  const { chapterId, location } = warning;
  if (chapterId === undefined) {
    return isInBookInfo(warning) ? <Button onClick={onBookInfo}>책 정보 열기</Button> : null;
  }
  const chapter = chapters.find(({ _id }) => _id === chapterId);
  if (chapter === undefined) {
    return <p>지운 챕터</p>;
  }
  return (
    <Link
      className="wrap-anywhere rounded-row underline underline-offset-4"
      params={{ projectId, chapterId }}
      search={location === undefined ? {} : { at: location }}
      to="/books/$projectId/chapters/$chapterId"
    >
      {chapter.title || "제목 없음"}
    </Link>
  );
}
