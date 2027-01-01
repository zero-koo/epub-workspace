/** 내보내기 전에 볼 것(docs/SCREENS.md §9.9). 알리기만 하고 내보내기를 막지 않는다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { formatCount } from "../../lib/format.js";
import { titleOf } from "../find/results.js";
import { More } from "../find/sidePanel.js";
import type { BookReport, ReportedChapter, UndescribedImage } from "./bookReport.js";
import { ChapterLink, ROW } from "./chapterLink.js";

const ROWS = 50;

interface ChecksProps {
  projectId: Id<"projects">;
  report: BookReport;
  /** 아직 모르면 `undefined` 다. */
  hasCover: boolean | undefined;
  openId: Id<"chapters"> | undefined;
  onCover: () => void;
  onImage: (image: UndescribedImage) => void;
}

export function Checks({ projectId, report, hasCover, openId, onCover, onImage }: ChecksProps) {
  const chapterRow = ({ chapter: { _id, title, isDraft }, nth }: ReportedChapter) => (
    <li key={_id}>
      <ChapterLink
        chapterId={_id}
        className="flex justify-between gap-2"
        isOpen={_id === openId}
        projectId={projectId}
        title={title}
      >
        <Aside isDraft={isDraft}>{`${formatCount(nth)}번째 챕터`}</Aside>
      </ChapterLink>
    </li>
  );
  return (
    <ul className="-mx-2 flex flex-col">
      <Check items={report.empty} label="빈 챕터" row={chapterRow} unit="개" />
      <Check
        items={report.undescribed}
        label="설명이 없는 이미지"
        row={(image) => (
          <li key={`${image.chapter._id} ${image.nth}`}>
            <button
              className={`${ROW} flex justify-between gap-2`}
              onClick={() => onImage(image)}
              type="button"
            >
              <span className="min-w-0 truncate">{titleOf(image.chapter.title)}</span>
              <Aside
                isDraft={image.chapter.isDraft}
              >{`${formatCount(image.nth)}번째 이미지`}</Aside>
            </button>
          </li>
        )}
        unit="장"
      />
      <Check items={report.sameTitle} label="같은 제목의 챕터" row={chapterRow} unit="개" />
      <li>
        {hasCover === false ? (
          <button aria-haspopup="dialog" className={LINE} onClick={onCover} type="button">
            표지
            <Warning>없음</Warning>
          </button>
        ) : (
          <div className={LINE}>
            표지
            <span className="text-muted">{hasCover === true && "있음"}</span>
          </div>
        )}
      </li>
    </ul>
  );
}

const LINE =
  "flex min-h-9 w-full items-center justify-between gap-2 rounded-row px-2 py-1 text-left [button&]:hover:bg-selected";

interface CheckProps<Item> {
  label: string;
  unit: string;
  items: readonly Item[];
  row: (item: Item) => ReactNode;
}

/** 찾은 것이 있으면 누를 때 그 아래에 편다. */
function Check<Item>({ label, unit, items, row }: CheckProps<Item>) {
  const [isOpen, setOpen] = useState(false);
  const [limit, setLimit] = useState(ROWS);
  const listId = useId();
  if (items.length === 0) {
    return (
      <li className={LINE}>
        {label}
        <span className="text-muted">없음</span>
      </li>
    );
  }
  return (
    <li>
      <button
        aria-controls={isOpen ? listId : undefined}
        aria-expanded={isOpen}
        className={LINE}
        onClick={() => setOpen(!isOpen)}
        type="button"
      >
        {label}
        <Warning isOpen={isOpen}>{`${formatCount(items.length)}${unit}`}</Warning>
      </button>
      {isOpen ? (
        <div className="flex flex-col gap-2 pb-2 pl-2" id={listId}>
          <ul className="flex flex-col">{items.slice(0, limit).map(row)}</ul>
          <More left={items.length - limit} onMore={() => setLimit(limit + ROWS)} unit={unit} />
        </div>
      ) : null}
    </li>
  );
}

function Warning({ isOpen = false, children }: { isOpen?: boolean; children: ReactNode }) {
  return (
    <span className="flex items-center gap-0.5 font-semibold text-warning">
      {children}
      <ChevronRight aria-hidden={true} className={isOpen ? "rotate-90" : ""} size={14} />
    </span>
  );
}

function Aside({ isDraft, children }: { isDraft: boolean; children: ReactNode }) {
  return (
    <span className="shrink-0 text-muted text-status">
      {isDraft ? "초안 · " : null}
      {children}
    </span>
  );
}
