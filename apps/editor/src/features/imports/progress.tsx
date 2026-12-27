import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ImportSummary, ImportView } from "@epub/backend/convex/imports.js";
import { useParams } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { formatCount } from "../../lib/format.js";
import { PREVIEW, useSetting } from "../../lib/settings.js";
import { Button, ButtonLink, IconButton } from "../../ui/button.js";
import { ProgressBar } from "../../ui/progressBar.js";
import { Failure } from "../../ui/states.js";
import { useAnswers } from "./answers.js";
import { closeImport, useNotes } from "./device.js";
import { CUT, isRunning, type Line, type LineState, linesOf, summaryOf, WORKING } from "./lines.js";
import { uploads, useImportServer, useUploads } from "./server.js";
import { titleAsObject } from "./title.js";

type ImportId = Id<"imports">;

const BODY = "import-progress";
const MINUTE = 60 * 1000;

/** 실패한 구독은 다시 붙어야 새로 받으므로, 다시 시도하면 창을 새로 만든다. */
export function ProgressWindow({ onRetry }: { onRetry: () => void }) {
  const { chapterId, importId: reported } = useParams({ strict: false });
  const { lines, hasFailed } = useLines();
  useResume();
  useLeaveWarning();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useOpenState(chapterId !== undefined);

  // 보고서가 같은 것을 크게 보인다. 올리는 줄에는 그만두기가 있어 남긴다.
  const shown = lines.filter(
    ({ importId, state }) =>
      importId === null ||
      importId !== reported ||
      state.kind === "sending" ||
      state.kind === "cut",
  );
  if (shown.length === 0 && !hasFailed) {
    return null;
  }
  return (
    <section
      aria-label="가져오기"
      className="fixed right-4 bottom-12 z-30 flex max-h-[calc(100dvh-8rem)] w-80 max-w-[calc(100vw-2rem)] flex-col rounded-panel border border-line bg-panel shadow-floating"
    >
      <header className="flex shrink-0 items-center gap-2 py-2 pr-2 pl-4">
        <p className="min-w-0 flex-1 font-semibold" role={isOpen ? undefined : "status"}>
          {shown.length === 0 ? "가져오기" : summaryOf(shown)}
        </p>
        <IconButton
          aria-controls={isOpen ? BODY : undefined}
          aria-expanded={isOpen}
          icon={isOpen ? ChevronDown : ChevronUp}
          label={isOpen ? "가져오기 접기" : "가져오기 펼치기"}
          onClick={() => setIsOpen(!isOpen)}
          ref={toggleRef}
        />
      </header>
      {isOpen ? (
        <div className="min-h-0 overflow-y-auto border-line border-t" id={BODY}>
          {hasFailed ? (
            <Failure message="가져오는 책의 상태를 불러오지 못했습니다." onRetry={onRetry} />
          ) : null}
          <Lines lines={shown} toggleRef={toggleRef} />
        </div>
      ) : null}
    </section>
  );
}

/** 집필 화면에서 미리보기를 켜면 휴대폰을 가리므로 접어 둔다. 거기서 펼친 것은 거기서만 남는다. */
function useOpenState(isWriting: boolean): [boolean, (isOpen: boolean) => void] {
  const [preview] = useSetting(PREVIEW);
  const place = isWriting && preview === "on" ? "besidePreview" : "elsewhere";
  const [open, setOpen] = useState({ besidePreview: false, elsewhere: true });

  // 새로 고른 파일은 접어 두었어도 보인다.
  const { length } = useUploads().uploads;
  const [known, setKnown] = useState(length);
  if (length !== known) {
    setKnown(length);
    if (length > known) {
      setOpen({ ...open, elsewhere: true });
    }
  }
  return [open[place], (isOpen) => setOpen({ ...open, [place]: isOpen })];
}

/** 서버의 목록에, 이 화면이 지켜보다 목록에서 빠진 것을 더해 줄로 만든다. */
function useLines(): { lines: Line[]; hasFailed: boolean } {
  const state = useUploads();
  const notes = useNotes();
  const now = useNow();
  const [list] = useAnswers(api.imports.list, [{}]);
  const listed = list?.kind === "ready" ? list.value : [];
  const listedIds = new Set(listed.map(({ importId }) => importId));

  // 목록은 올리기를 요청한 때로 최근 다섯만 준다. 오래 걸린 것은 끝나는 순간 빠질 수 있다.
  const [watched, setWatched] = useState<ReadonlySet<ImportId>>(new Set());
  const running = listed.filter(({ status }) => status !== "done" && status !== "failed");
  if (running.some(({ importId }) => !watched.has(importId))) {
    setWatched(new Set([...watched, ...running.map(({ importId }) => importId)]));
  }
  const ours = state.uploads.flatMap(({ importId, step }) =>
    importId !== null && step.kind === "begun" ? importId : [],
  );
  const missing =
    list?.kind === "ready"
      ? [...new Set([...watched, ...ours])].filter((importId) => !listedIds.has(importId))
      : [];
  const views = useViews(missing);

  const targets = ours.flatMap((importId) => {
    const progress = views.get(importId)?.progress;
    return progress?.status === "duplicate" ? ([[importId, progress.duplicateOf]] as const) : [];
  });
  const repeats = new Map(targets);
  const views2 = useViews(
    [...new Set(repeats.values())].filter(
      (importId) => !(listedIds.has(importId) || views.has(importId)),
    ),
  );
  const followed = useSummaries(new Map([...views, ...views2]));

  return {
    lines: linesOf({ ...state, summaries: [...listed, ...followed], repeats, notes, now }),
    hasFailed: list?.kind === "error",
  };
}

function useViews(importIds: readonly ImportId[]): Map<ImportId, ImportView> {
  const answers = useAnswers(
    api.imports.get,
    importIds.map((importId) => ({ importId })),
  );
  return new Map(
    importIds.flatMap((importId, index) => {
      const answer = answers[index];
      return answer?.kind === "ready" ? [[importId, answer.value]] : [];
    }),
  );
}

/** `imports.list` 와 같은 모양으로 바꾼다. 밀린 것과 휴지통에 있는 책은 뺀다. */
function useSummaries(views: ReadonlyMap<ImportId, ImportView>): ImportSummary[] {
  const projectIds = [...views.values()].flatMap(({ progress }) =>
    progress.status === "done" ? progress.projectId : [],
  );
  const projects = useAnswers(
    api.projects.get,
    projectIds.map((projectId) => ({ projectId })),
  );
  return [...views].flatMap(([importId, { progress, warnings, omittedWarnings }]) => {
    if (progress.status === "duplicate") {
      return [];
    }
    if (progress.status !== "done") {
      return { importId, ...progress };
    }
    const project = projects[projectIds.indexOf(progress.projectId)];
    return project?.kind === "ready"
      ? {
          ...{ importId, ...progress, title: project.value.title },
          warningCount: warnings.length + omittedWarnings,
        }
      : [];
  });
}

/** 하루가 지난 줄을 숨기는 데 쓴다. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** 새로고침하기 전에 올리던 것을 이어서 시작한다. */
function useResume(): void {
  const server = useImportServer();
  const { uploads: ours } = useUploads();
  const [list] = useAnswers(api.imports.list, [{}]);
  const waiting =
    list?.kind === "ready" ? list.value.filter(({ status }) => status === "awaiting-upload") : [];
  // 자리를 청한 답이 오기 전에 목록에 먼저 보인다. 그 사이에는 이 탭의 것인지 모른다.
  const isUnsure = ours.some(({ importId, step }) => importId === null && step.kind !== "failed");
  const unknown = waiting
    .map(({ importId }) => importId)
    .filter((importId) => !ours.some((upload) => upload.importId === importId));
  useEffect(() => {
    if (!isUnsure) {
      for (const importId of unknown) {
        void uploads.resume(importId, server);
      }
    }
  });
}

/** 서버가 이어받기 전에 탭을 닫으려 하면 브라우저가 묻는다. */
function useLeaveWarning(): void {
  const isSending = useUploads().uploads.some(({ step }) => step.kind === "sending");
  useEffect(() => {
    if (!isSending) {
      return;
    }
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    globalThis.addEventListener("beforeunload", ask);
    return () => globalThis.removeEventListener("beforeunload", ask);
  }, [isSending]);
}

interface LinesProps {
  lines: readonly Line[];
  toggleRef: RefObject<HTMLButtonElement | null>;
}

function Lines({ lines, toggleRef }: LinesProps) {
  const server = useImportServer();
  const fileInput = useRef<HTMLInputElement>(null);
  const [replaced, setReplaced] = useState<Line | null>(null);

  /** 누른 버튼이 줄과 함께 사라진다. 창도 사라지면 화면의 제목으로 간다. */
  const keepFocus = () => {
    const title = document.querySelector<HTMLElement>("h1");
    if (lines.length > 1) {
      toggleRef.current?.focus();
    } else if (title !== null) {
      title.tabIndex = -1;
      title.focus();
    }
  };
  const close = ({ key, importId }: Line) => {
    keepFocus();
    uploads.forget(key);
    if (importId !== null) {
      closeImport(importId);
    }
  };
  const stop = ({ key, importId, state }: Line) => {
    keepFocus();
    if (state.kind === "sending") {
      uploads.stop(key);
    } else if (importId !== null) {
      void uploads.stopLeftover(importId, server);
    }
  };

  return (
    <>
      <ul>
        {lines.map((line) => (
          <LineItem
            key={line.key}
            line={line}
            onClose={() => close(line)}
            onPickAgain={() => {
              setReplaced(line);
              fileInput.current?.click();
            }}
            onStop={() => stop(line)}
          />
        ))}
      </ul>
      <input
        accept=".epub,application/epub+zip"
        aria-label="다시 가져올 EPUB"
        hidden={true}
        onChange={({ currentTarget }) => {
          const files = [...(currentTarget.files ?? [])];
          currentTarget.value = "";
          if (files.length > 0 && replaced !== null) {
            uploads.start(files, server);
            close(replaced);
          }
        }}
        ref={fileInput}
        type="file"
      />
    </>
  );
}

interface LineItemProps {
  line: Line;
  onClose: () => void;
  onStop: () => void;
  onPickAgain: () => void;
}

function LineItem({ line, onClose, onStop, onPickAgain }: LineItemProps) {
  const { key, importId, fileName, state } = line;
  const nameId = `import-${key}`;
  const name = fileName ?? unnamed(state);
  return (
    <li className="flex flex-col gap-2 border-line border-b px-4 py-3 last:border-b-0">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="wrap-anywhere line-clamp-2 font-medium" id={nameId}>
            {name}
          </p>
          <Stage state={state} />
        </div>
        {!isRunning(line) && (
          <IconButton aria-describedby={nameId} icon={X} label="닫기" onClick={onClose} />
        )}
      </div>
      {(state.kind === "sending" || state.kind === "working") && (
        <ProgressBar
          label={`${name} 가져오기`}
          ratio={state.kind === "sending" ? state.ratio : null}
        />
      )}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {state.kind === "sending" && (
          <Button aria-describedby={nameId} onClick={onStop}>
            그만두기
          </Button>
        )}
        {state.kind === "cut" && (
          <Button aria-describedby={nameId} onClick={onStop}>
            올리기 그만두기
          </Button>
        )}
        {state.kind === "done" && importId !== null && (
          <ButtonLink aria-describedby={nameId} params={{ importId }} to="/imports/$importId">
            보고서 보기
          </ButtonLink>
        )}
        {state.kind === "failed" && state.canRetry && (
          <Button aria-describedby={nameId} onClick={onPickAgain}>
            다시 고르기
          </Button>
        )}
      </div>
    </li>
  );
}

/** 파일 이름은 고른 기기에만 있다. */
function unnamed({ kind }: LineState): string {
  switch (kind) {
    case "done":
      return "가져온 책";
    case "failed":
      return "가져오지 못한 책";
    default:
      return "가져오는 중인 책";
  }
}

/** 단계가 바뀌면 읽어 준다. 퍼센트는 막대가 읽는 값이라 여기서는 읽지 않는다. */
function Stage({ state }: { state: LineState }) {
  return (
    <div className="text-muted text-status">
      <div className="inline" role="status">
        <StageText state={state} />
      </div>
      {state.kind === "sending" && state.ratio !== null && (
        <span aria-hidden={true}> {Math.floor(state.ratio * 100)}%</span>
      )}
    </div>
  );
}

function StageText({ state }: { state: LineState }) {
  switch (state.kind) {
    case "sending":
      return "올리는 중";
    case "cut":
      return (
        <>
          <p>{CUT}</p>
          {state.problem !== undefined && <p className="text-danger">{state.problem}</p>}
        </>
      );
    case "working":
      return (
        <>
          <p>{WORKING[state.status]}</p>
          {state.isRepeated ? <p>같은 파일을 이미 가져오는 중입니다.</p> : null}
          {state.isOurs ? <p>이제 이 탭을 닫아도 됩니다.</p> : null}
        </>
      );
    case "done":
      return (
        <>
          <p className="wrap-anywhere">{titleAsObject(state.title)} 가져왔습니다.</p>
          {state.warningCount > 0 && <p>확인할 것 {formatCount(state.warningCount)}건</p>}
        </>
      );
    case "failed":
      return <p className="text-danger">{state.message}</p>;
  }
}
