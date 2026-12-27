import { api } from "@epub/backend/convex/_generated/api.js";
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ImportView } from "@epub/backend/convex/imports.js";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { formatCount } from "../../lib/format.js";
import { importFailureMessage } from "../../lib/messages.js";
import { Button, ButtonLink } from "../../ui/button.js";
import { ProgressBar } from "../../ui/progressBar.js";
import { SkipLinks } from "../../ui/skipLinks.js";
import { Failure, Loading, NotFound, Skeleton } from "../../ui/states.js";
import { BookInfo } from "../bookInfo/index.js";
import { useAnswers } from "./answers.js";
import { CUT, WORKING } from "./lines.js";
import { useUploads } from "./server.js";
import { groupWarnings, isInBookInfo, type Warning, type WarningGroup } from "./warnings.js";

const MAIN = "import-report";
/** 묶음을 펼치면 한 번에 보이는 줄. */
const PAGE = 50;

interface Retryable {
  onRetry: () => void;
}

interface ReportProps extends Retryable {
  importId: Id<"imports">;
}

export function ReportScreen({ importId, onRetry }: ReportProps) {
  const [answer] = useAnswers(api.imports.get, [{ importId }]);
  if (answer === undefined || answer.kind === "loading") {
    return <Waiting />;
  }
  if (answer.kind === "error") {
    return answer.code === "not-found" ? <NotFound /> : <Broken onRetry={onRetry} />;
  }
  const { progress } = answer.value;
  switch (progress.status) {
    case "duplicate":
      return <ReportScreen importId={progress.duplicateOf} onRetry={onRetry} />;
    case "failed":
      return (
        <Page>
          <p role="alert">{importFailureMessage(progress.error)}</p>
          <ButtonLink to="/">서재로</ButtonLink>
        </Page>
      );
    case "done":
      return <Done onRetry={onRetry} projectId={progress.projectId} view={answer.value} />;
    case "awaiting-upload":
      return <Sending importId={importId} />;
    default:
      return <Stage text={WORKING[progress.status]} />;
  }
}

function Sending({ importId }: Pick<ReportProps, "importId">) {
  const isOurs = useUploads().uploads.some((upload) => upload.importId === importId);
  return <Stage text={isOurs ? "올리는 중" : CUT} />;
}

function Stage({ text }: { text: string }) {
  return (
    <Page>
      <p className="text-title" role="status">
        {text}
      </p>
      <div className="w-full">
        <ProgressBar label="가져오기" ratio={null} />
      </div>
    </Page>
  );
}

const Waiting = () => (
  <Page>
    <Loading label="보고서를 불러오는 중">
      <div className="flex flex-col gap-4">
        <Skeleton className="h-5 w-60" />
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
      </div>
    </Loading>
  </Page>
);

const Broken = ({ onRetry }: Retryable) => (
  <Page>
    <Failure message="보고서를 불러오지 못했습니다. 책은 그대로 있습니다." onRetry={onRetry} />
  </Page>
);

function Page({ title = "가져오기 보고서", children }: { title?: string; children: ReactNode }) {
  return (
    <>
      <SkipLinks links={[{ id: MAIN, label: "본문으로 건너뛰기" }]} />
      <main
        className="mx-auto flex max-w-180 flex-col items-start gap-4 p-4 pb-24 outline-none *:max-w-full md:p-6 md:pb-24"
        id={MAIN}
        tabIndex={-1}
      >
        <div className="-ml-3">
          <ButtonLink to="/" variant="quiet">
            ← 서재
          </ButtonLink>
        </div>
        <h1 className="wrap-anywhere font-semibold text-title outline-none" tabIndex={-1}>
          {title}
        </h1>
        {children}
      </main>
    </>
  );
}

interface DoneProps extends Retryable {
  projectId: Id<"projects">;
  view: ImportView;
}

function Done({ projectId, view: { warnings, omittedWarnings }, onRetry }: DoneProps) {
  const [project] = useAnswers(api.projects.get, [{ projectId }]);
  const [chapters] = useAnswers(api.chapters.list, [{ projectId }]);
  const [isInfoOpen, setIsInfoOpen] = useState(false);

  if (project?.kind === "error" || chapters?.kind === "error") {
    const codes = [project, chapters].map((answer) => answer?.kind === "error" && answer.code);
    // 끝난 가져오기의 책을 열 수 없으면 휴지통에 있다.
    return codes.includes("not-found") ? (
      <Page>
        <p>휴지통에 있는 책입니다.</p>
        <ButtonLink to="/trash">휴지통 보기</ButtonLink>
      </Page>
    ) : (
      <Broken onRetry={onRetry} />
    );
  }
  if (project?.kind !== "ready" || chapters?.kind !== "ready") {
    return <Waiting />;
  }
  const total = warnings.length + omittedWarnings;
  const toCheck = total === 0 ? "" : ` · 확인할 것 ${formatCount(total)}건`;
  return (
    <Page title={project.value.title}>
      <p className="text-muted" role="status">
        챕터 {formatCount(chapters.value.length)}개{toCheck}
      </p>
      <ButtonLink params={{ projectId }} to="/books/$projectId" variant="primary">
        편집기에서 열기
      </ButtonLink>
      {total === 0 ? (
        <p>빠지거나 바뀐 내용이 없습니다.</p>
      ) : (
        <div className="w-full border-line border-t">
          {groupWarnings(warnings).map((group) => (
            <Group
              chapters={chapters.value}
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
    </Page>
  );
}

interface BookProps {
  projectId: Id<"projects">;
  chapters: readonly Doc<"chapters">[];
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
        <div className="flex flex-col items-start gap-3 pb-4 pl-6.5">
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
