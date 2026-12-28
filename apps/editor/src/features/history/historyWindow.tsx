import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import { useConvex } from "convex/react";
import { useState } from "react";
import type { BookSession, PanelProps } from "../../contracts.js";
import { formatCount, formatMoment } from "../../lib/format.js";
import { useLiveQuery } from "../../lib/liveQuery.js";
import { errorMessage } from "../../lib/messages.js";
import { Banner } from "../../ui/banner.js";
import { Button } from "../../ui/button.js";
import { Dialog } from "../../ui/dialog.js";
import { notify } from "../../ui/notices.js";
import { BLOCKED_MESSAGES, copyVersion, restoreVersion } from "./actions.js";
import { useHold } from "./hold.js";
import { KeepDialog } from "./keepDialog.js";
import { createOldImages } from "./oldImages.js";
import { OldText } from "./oldText.js";
import { useOpenings } from "./openings.js";
import { VersionList } from "./versionList.js";
import { sourceLabel, useVersions, type Version } from "./versions.js";

interface HistoryWindowProps extends PanelProps {
  book: BookSession;
  chapterId: Id<"chapters">;
}

interface Notice {
  tone: "info" | "warning" | "danger";
  text: string;
}

const omittedText = (count: number): string =>
  count === 0 ? "" : ` 지워진 이미지 ${formatCount(count)}장은 되살리지 못하고 캡션만 남겼습니다.`;

/** 한 번 연 버전 기록 창. 열 때마다 새로 만든다. */
export function HistoryWindow({ book, chapterId: opened, open, onClose }: HistoryWindowProps) {
  // 닫히는 동안 바깥은 이미 다른 챕터를 가리킬 수 있다.
  const [chapterId] = useState(opened);
  const { projectId } = book;
  const convex = useConvex();
  const navigate = useNavigate();
  const { value: project } = useLiveQuery(api.projects.get, { projectId });
  const { value: chapters } = useLiveQuery(api.chapters.list, { projectId });
  const hold = useHold(book, chapterId, open);
  const pages = useVersions(chapterId, hold !== null);
  const [images] = useState(() => createOldImages(convex));
  const [picked, setPicked] = useState<Version | null>(null);
  const [working, setWorking] = useState<"restore" | "copy" | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [retries, setRetries] = useState(0);
  const [shownId, setShownId] = useState<Version["_id"] | null>(null);
  const [isKeeping, setIsKeeping] = useState(false);
  const keepings = useOpenings(isKeeping);

  const [current, previous] = pages.versions;
  const selected = picked ?? previous ?? current;
  const canRestore =
    hold !== null &&
    current !== undefined &&
    selected?._id !== current._id &&
    selected?._id === shownId;
  const title = chapters?.find(({ _id }) => _id === chapterId)?.title || "제목 없음";

  /** 새 목록에서도 보던 기록이 골라져 있다. */
  const refresh = async () => {
    setPicked(selected ?? null);
    return await pages.refresh();
  };
  /** 기다리는 동안 창을 닫았으면 알림으로 남긴다. */
  const report = (tone: Notice["tone"], text: string) => {
    if (hold?.isReleased() === true) {
      notify(`되살리지 못했습니다. ${text}`);
    } else {
      setNotice({ tone, text });
    }
  };
  const work = async (kind: "restore" | "copy", run: () => Promise<void>) => {
    setWorking(kind);
    setNotice(null);
    try {
      await run();
    } catch (error) {
      report("danger", errorMessage(error));
    } finally {
      setWorking(null);
    }
  };
  /** 답을 기다리는 동안 작가가 창을 닫고 다른 창을 열었을 수 있다. */
  const close = () => {
    if (hold?.isReleased() === false) {
      onClose();
    }
  };

  const restore = async () => {
    if (hold === null || current === undefined || selected === undefined) {
      return;
    }
    const target = { convex, hold, chapterId, seen: current.version };
    const result = await restoreVersion(target, selected._id);
    switch (result.kind) {
      case "restored":
        close();
        notify(
          `${formatMoment(selected.savedAt, Date.now())}의 글로 되돌렸습니다. 되돌리기 전 글은 버전 기록에 있습니다.${omittedText(result.omittedImages)}`,
        );
        break;
      case "stale":
        report(
          "warning",
          (await refresh()) === "loaded"
            ? "다른 곳에서 바뀌었습니다. 목록을 새로 불러왔습니다."
            : "다른 곳에서 바뀌었습니다.",
        );
        break;
      case "blocked":
        report("danger", BLOCKED_MESSAGES[result.reason]);
        break;
    }
  };
  const restoreAsNew = async () => {
    if (selected === undefined) {
      return;
    }
    const created = await copyVersion(convex, selected._id);
    if (created.kind === "blocked") {
      report("danger", BLOCKED_MESSAGES[created.reason]);
      return;
    }
    close();
    notify(`새 챕터로 꺼냈습니다.${omittedText(created.omittedImages)}`, {
      label: "열기",
      run: () =>
        void navigate({
          to: "/books/$projectId/chapters/$chapterId",
          params: { projectId, chapterId: created.chapterId },
        }),
    });
  };

  return (
    <Dialog
      footer={
        <>
          <div className="mr-auto">
            <Button
              disabled={hold === null || current === undefined || working !== null}
              onClick={() => setIsKeeping(true)}
            >
              기록 남기기…
            </Button>
          </div>
          <Button
            disabled={!canRestore || working === "restore"}
            isPending={working === "copy"}
            onClick={() => void work("copy", restoreAsNew)}
          >
            새 챕터로 복원
          </Button>
          <Button
            disabled={!canRestore || working === "copy"}
            isPending={working === "restore"}
            onClick={() => void work("restore", restore)}
            variant="primary"
          >
            현재로 복원
          </Button>
        </>
      }
      onClose={onClose}
      open={open}
      size="large"
      title={`버전 기록 · ${title}`}
    >
      <div className="flex flex-col gap-4 md:h-full">
        {notice !== null && <Banner title={notice.text} tone={notice.tone} />}
        <div className="flex min-h-0 flex-1 flex-col gap-4 md:flex-row-reverse">
          <VersionList onSelect={setPicked} pages={pages} selected={selected} />
          <section
            aria-label="고른 기록의 글"
            className="h-72 shrink-0 overflow-y-auto rounded-control border border-line bg-bg md:h-auto md:min-w-0 md:flex-1 md:shrink"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: 긴 글을 키보드로 밀려면 초점을 받아야 한다
            tabIndex={0}
          >
            {selected !== undefined && (
              <div className="mx-auto flex max-w-140 flex-col gap-6 px-6 py-6">
                <Heading isCurrent={selected._id === current?._id} version={selected} />
                <OldText
                  images={images}
                  key={`${selected._id}${retries}`}
                  language={project?.language}
                  onShown={() => setShownId(selected._id)}
                  onRetry={() => setRetries(retries + 1)}
                  version={selected}
                />
              </div>
            )}
          </section>
        </div>
      </div>
      {hold !== null && current !== undefined && keepings > 0 && (
        <KeepDialog
          chapterId={chapterId}
          hold={hold}
          key={keepings}
          onClose={() => setIsKeeping(false)}
          onKept={async () => {
            await refresh();
            setIsKeeping(false);
            setNotice({ tone: "info", text: "기록을 남겼습니다." });
          }}
          open={isKeeping}
          seen={current.version}
        />
      )}
    </Dialog>
  );
}

/** 목록에서 두 줄로 줄인 메모를 여기서 모두 보인다. */
function Heading({ version, isCurrent }: { version: Version; isCurrent: boolean }) {
  const moment = formatMoment(version.savedAt, Date.now());
  return (
    <div className="flex flex-col gap-1 text-muted text-status">
      <p>
        {isCurrent
          ? `현재 · ${moment} · ${sourceLabel(version)}`
          : `${moment} · ${sourceLabel(version)}`}
      </p>
      {version.memo !== undefined && (
        <p className="wrap-anywhere whitespace-pre-line text-text">{version.memo}</p>
      )}
    </div>
  );
}
