import { api } from "@epub/backend/convex/_generated/api.js";
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import { Link } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useEffect, useEffectEvent, useState } from "react";
import type { BookSession, PanelProps } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { useLiveQuery } from "../../lib/liveQuery.js";
import { type ErrorCode, errorCode, errorMessage } from "../../lib/messages.js";
import { Banner } from "../../ui/banner.js";
import { Button } from "../../ui/button.js";
import { Dialog } from "../../ui/dialog.js";
import { SwitchField } from "../../ui/field.js";
import { notify } from "../../ui/notices.js";
import { type DownloadStep, useDownload } from "./download.js";
import { type ExportRow, isRunning } from "./exportRow.js";
import { LatestExport } from "./latestExport.js";
import { PastFiles } from "./pastFiles.js";
import { Refusal } from "./refusal.js";

export interface ExportingProps extends PanelProps {
  book: BookSession;
  /** 다른 창이 떠 있다. 알림의 「열기」가 그 창의 입력을 버리지 않도록 닫힐 때까지 알림을 미룬다. */
  isBehind: boolean;
}

/** 내보내기(docs/SCREENS.md §13.2). 창을 닫아도 진행과 내려받기가 이어지도록 늘 그려 둔다. */
export function Exporting(props: ExportingProps) {
  return <ExportWindow {...props} key={props.book.projectId} />;
}

/** 「내보내기」를 누른 뒤 서버가 받을 때까지. */
type Press =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "unsaved"; chapterIds: Id<"chapters">[] }
  | { kind: "refused"; code: ErrorCode | null; message: string };

/** 버튼의 글이 바뀌는 것은 읽어 주지 않아 따로 알린다. 실패는 그 자리의 `alert` 가 알린다. */
const DOWNLOAD_NEWS: Partial<Record<DownloadStep["kind"], string>> = {
  receiving: "파일을 내려받는 중",
  saved: "파일을 내려받았습니다.",
};

function ExportWindow({ book, open, isBehind, onClose }: ExportingProps) {
  const { projectId } = book;
  const exports = useLiveQuery(api.exports.list, { projectId });
  const { value: project } = useLiveQuery(api.projects.get, { projectId });
  const { value: chapters } = useLiveQuery(api.chapters.list, { projectId });
  const begin = useMutation(api.exports.begin);
  const download = useDownload(project?.title ?? "");
  const [wantsDrafts, setWantsDrafts] = useState(false);
  const [validate, setValidate] = useState(true);
  const [press, setPress] = useState<Press>({ kind: "idle" });
  /** 이 화면에서 진행을 본 적이 있다. 끝난 뒤에도 결과를 진행 자리에 둔다. */
  const [isFollowing, setIsFollowing] = useState(false);

  // 밀려난 내보내기는 목록에서 빠지고 밀어낸 것이 맨 앞에 온다. 맨 앞만 보면 진행이 이어진다.
  const newest = exports.value?.[0];
  if (!isFollowing && newest !== undefined && isRunning(newest.progress)) {
    setIsFollowing(true);
  }
  useFinishedNotice(newest, { open, isBehind, book });
  const latest = isFollowing && exports.error === null ? newest : undefined;
  const isStarting = press.kind === "starting";
  const drafts = chapters?.filter(({ isDraft }) => isDraft).length ?? 0;

  const start = async () => {
    setPress({ kind: "starting" });
    // 옛 결과를 「지난 파일」로 내린다. 시작하지 못했을 때 방금 만든 것으로 보이면 안 된다.
    setIsFollowing(false);
    try {
      const { unsaved } = await book.flushAll();
      // 지운 챕터는 책에 없으므로 막지 않는다. 막으면 영영 내보낼 수 없다.
      const chapterIds = unsaved
        .map(({ chapterId }) => chapterId)
        .filter((id) => chapters?.some(({ _id }) => _id === id) ?? true);
      if (chapterIds.length > 0) {
        setPress({ kind: "unsaved", chapterIds });
        return;
      }
      await begin({ projectId, options: { includeDrafts: wantsDrafts && drafts > 0, validate } });
      setIsFollowing(true);
      setPress({ kind: "idle" });
    } catch (error) {
      setPress({ kind: "refused", code: errorCode(error), message: errorMessage(error) });
    }
  };
  const close = () => {
    if (!isStarting) {
      setPress({ kind: "idle" });
    }
    // 바로 여는 주소는 15분 뒤에 죽는다.
    download.clear();
    onClose();
  };

  const openBookInfo = () => {
    close();
    book.openBookInfo();
  };

  return (
    <Dialog onClose={close} open={open} title="내보내기">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-4">
          {drafts > 0 && (
            <SwitchField
              hint={`초안 ${formatCount(drafts)}개${wantsDrafts ? "도 책에 들어갑니다." : "는 책에 들어가지 않습니다."}`}
              isOn={wantsDrafts}
              label="초안 챕터 포함"
              onChange={setWantsDrafts}
            />
          )}
          <SwitchField
            hint="전자책 표준에 맞는지 확인합니다. 끄면 더 빨리 받습니다."
            isOn={validate}
            label="표준 검사"
            onChange={setValidate}
          />
          <Button
            isPending={isStarting}
            onClick={() => void start()}
            variant={latest?.progress.status === "done" ? "secondary" : "primary"}
          >
            내보내기
          </Button>
          {press.kind === "unsaved" && (
            <UnsavedChapters
              chapterIds={press.chapterIds}
              chapters={chapters}
              onOpen={close}
              projectId={projectId}
            />
          )}
          {press.kind === "refused" && (
            <Refusal code={press.code} onOpenBookInfo={openBookInfo}>
              {press.message}
            </Refusal>
          )}
          <LatestExport
            download={download}
            isStarting={isStarting}
            onOpenBookInfo={openBookInfo}
            row={isStarting ? undefined : latest}
          />
        </div>
        <PastFiles download={download} exports={exports} shownAbove={latest?.exportId} />
      </div>
      <p className="sr-only" role="status">
        {DOWNLOAD_NEWS[download.step.kind]}
      </p>
    </Dialog>
  );
}

/** 알릴 것. `held` 는 다른 창이 떠 있어 미룬 것이다. */
type News = "none" | "held" | "shown";

/** 창을 닫은 사이 지켜보던 내보내기가 다 만들어지면 알린다. 창을 열거나 책을 떠나면 알림을 거둔다. */
function useFinishedNotice(
  newest: ExportRow | undefined,
  { open: isOpen, isBehind, book }: Pick<ExportingProps, "open" | "isBehind" | "book">,
): void {
  const status = newest?.progress.status;
  const isWorking = newest !== undefined && isRunning(newest.progress);
  const [wasWorking, setWasWorking] = useState(false);
  const [news, setNews] = useState<News>("none");
  let next = news;
  if (status !== undefined && isWorking !== wasWorking) {
    setWasWorking(isWorking);
    next = status === "done" ? "held" : "none";
  }
  if (isOpen || (next === "shown" && isBehind)) {
    next = "none";
  } else if (next === "held" && !isBehind) {
    next = "shown";
  }
  if (next !== news) {
    setNews(next);
  }
  const open = useEffectEvent(() => book.openExport());
  useEffect(
    () =>
      news === "shown"
        ? notify("책을 다 만들었습니다.", { label: "열기", run: () => open() })
        : undefined,
    [news],
  );
}

interface UnsavedChaptersProps {
  projectId: Id<"projects">;
  chapterIds: Id<"chapters">[];
  chapters: Doc<"chapters">[] | undefined;
  onOpen: () => void;
}

function UnsavedChapters({ projectId, chapterIds, chapters, onOpen }: UnsavedChaptersProps) {
  return (
    <Banner tone="danger" title="저장하지 못한 챕터가 있어 내보낼 수 없습니다.">
      <ul>
        {chapterIds.map((chapterId) => {
          const chapter = chapters?.find(({ _id }) => _id === chapterId);
          return (
            <li key={chapterId}>
              <Link
                className="wrap-anywhere underline"
                onClick={onOpen}
                params={{ projectId, chapterId }}
                to="/books/$projectId/chapters/$chapterId"
              >
                {chapter?.title || "제목 없음"}
              </Link>
            </li>
          );
        })}
      </ul>
    </Banner>
  );
}
