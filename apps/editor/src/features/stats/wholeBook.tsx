/** 책 전체의 통계(docs/SCREENS.md §9.9). */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { arrange, isPart, type Outline } from "@epub/backend/convex/lib/outline.js";
import { useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { BookSession } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { useLiveQuery } from "../../lib/liveQuery.js";
import { Group } from "../find/sidePanel.js";
import type { BookBodies } from "../writing/bookBodies.js";
import { oncePerBody, useBookScan } from "../writing/bookScan.js";
import { useDocValue } from "../writing/editorValue.js";
import { ScanStatus } from "../writing/scanStatus.js";
import { Bars } from "./bars.js";
import {
  type BookReport,
  bookReportOf,
  type Chapter,
  chapterReportOf,
  type UndescribedImage,
} from "./bookReport.js";
import { Checks } from "./checks.js";
import { goToImage } from "./goToImage.js";

const WORDS = {
  loading: "책 전체를 세는 중",
  counting: "까지 세는 중",
  bar: "센 챕터",
  skipped: "빼고 셌습니다",
};

const NO_PARTS: Outline = [];
const readReport = oncePerBody(chapterReportOf);

export interface WholeBookProps {
  book: BookSession;
  bodies: BookBodies;
}

export function WholeBook({ book, bodies }: WholeBookProps) {
  const { projectId, current } = book;
  const { value: chapters } = useLiveQuery(api.chapters.list, { projectId });
  const { value: project } = useLiveQuery(api.projects.get, { projectId });
  const editor = current?.editor ?? null;
  const openId = current?.chapterId;
  const openReport = useDocValue(editor, chapterReportOf);
  const open = useMemo(
    () =>
      openId === undefined || openReport === null
        ? null
        : { chapterId: openId, result: openReport },
    [openId, openReport],
  );
  const partOf = usePartOf(projectId, chapters);
  const {
    chapters: scanned,
    isFresh,
    ...progress
  } = useBookScan({
    ...{ store: bodies, book, chapters, open },
    ...{ read: readReport, readName: "report" },
    isOn: true,
  });
  const isCounted = progress.isDone && isFresh && !progress.hasFailed;
  const report = useMemo(
    () => (isCounted && partOf !== null ? bookReportOf(scanned, partOf) : null),
    [isCounted, scanned, partOf],
  );
  // 챕터를 옮기면 그 글이 저장되고 다시 올 때까지 옛 글이 섞인다. 그동안 비우면 누른 줄과 함께 초점이 사라진다.
  const [kept, setKept] = useState<BookReport | null>(null);
  if (report !== null && report !== kept) {
    setKept(report);
  }
  const shown = report ?? kept;
  const goTo = useGoToImage(projectId, openId, editor);

  return (
    <>
      <ScanStatus
        scan={{
          ...progress,
          isDone: shown !== null && !progress.hasFailed,
          unreadable: shown?.unreadable ?? progress.unreadable,
        }}
        words={WORDS}
      />
      {shown !== null && (
        <>
          <Totals report={shown} />
          {shown.chapters.length > 0 && (
            <Group title="챕터별 글자 수">
              <Bars
                chapters={shown.chapters}
                longest={shown.longest}
                openId={openId}
                projectId={projectId}
              />
            </Group>
          )}
          <Group title="내보내기 전에 볼 것">
            <Checks
              hasCover={project && project.coverAssetId !== undefined}
              onCover={book.openBookInfo}
              onImage={goTo}
              openId={openId}
              projectId={projectId}
              report={shown}
            />
          </Group>
          <p className="text-muted text-status">
            초안 챕터, 캡션, 각주의 글도 셉니다. 챕터 제목, 루비의 읽기, 이미지 설명은 세지
            않습니다.
          </p>
        </>
      )}
    </>
  );
}

/** 챕터가 든 부. 아직 모르면 `null` 이고, 받지 못하면 부가 없는 책으로 본다. */
function usePartOf(
  projectId: Id<"projects">,
  chapters: readonly Chapter[] | undefined,
): ReadonlyMap<Id<"chapters">, string> | null {
  const { value, error } = useLiveQuery(api.parts.list, { projectId });
  const listed = value ?? (error === null ? null : NO_PARTS);
  return useMemo(() => {
    if (listed === null || chapters === undefined) {
      return null;
    }
    const order = chapters.map(({ _id }) => _id);
    return new Map(
      arrange(order, listed)
        .filter(isPart)
        .flatMap(({ partId, chapterIds }) => chapterIds.map((id) => [id, partId] as const)),
    );
  }, [listed, chapters]);
}

function Totals({ report }: { report: BookReport }) {
  const totals = [
    { label: "글자(공백 포함)", count: report.characters },
    { label: "글자(공백 제외)", count: report.charactersWithoutSpaces },
    { label: "챕터", count: report.chapters.length },
    { label: "이미지", count: report.images },
  ];
  return (
    <dl className="grid grid-cols-2 gap-4">
      {totals.map(({ label, count }) => (
        <div className="flex flex-col-reverse" key={label}>
          <dt className="text-muted">{label}</dt>
          <dd className="font-semibold text-title">{formatCount(count)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 다른 챕터의 이미지면 그 챕터를 열고, 열리면 간다. */
function useGoToImage(
  projectId: Id<"projects">,
  openId: Id<"chapters"> | undefined,
  editor: Editor | null,
): (image: UndescribedImage) => void {
  const navigate = useNavigate();
  const going = useRef<UndescribedImage | null>(null);
  const arrive = useEffectEvent((opened: Editor) => {
    if (going.current !== null && going.current.chapter._id === openId) {
      goToImage(opened, going.current.nth);
    }
    going.current = null;
  });
  useEffect(() => {
    if (editor !== null) {
      arrive(editor);
    }
  }, [editor]);

  return (image) => {
    if (editor !== null && image.chapter._id === openId) {
      goToImage(editor, image.nth);
      return;
    }
    going.current = image;
    void navigate({
      to: "/books/$projectId/chapters/$chapterId",
      params: { projectId, chapterId: image.chapter._id },
    });
  };
}
