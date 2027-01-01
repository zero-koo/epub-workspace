/** 얼마나 찾았는지(docs/SCREENS.md §9.8). */

import { ChevronDown, ChevronUp } from "lucide-react";
import { formatCount } from "../../lib/format.js";
import { IconButton } from "../../ui/button.js";
import { ScanStatus } from "../writing/scanStatus.js";
import type { BookSearch } from "./bookSearch.js";
import type { Found } from "./extensions.js";
import { Group } from "./sidePanel.js";

const NOT_FOUND = "찾는 말이 없습니다.";

interface InChapterProps {
  /** 본문이 열리지 않았으면 `null` 이다. */
  found: Found | null;
  onStep: (by: 1 | -1) => void;
}

export function InChapter({ found, onStep }: InChapterProps) {
  if (found === null) {
    return (
      <Group title="이 챕터">
        <p className="text-muted">본문이 열리면 찾습니다.</p>
      </Group>
    );
  }
  const { matches, current } = found;
  const isEmpty = matches.length === 0;
  return (
    <Group
      aside={
        <div className="flex items-center gap-1">
          <span className={isEmpty ? "text-muted" : ""} role="status">
            {isEmpty ? NOT_FOUND : `${formatCount(current + 1)} / ${formatCount(matches.length)}`}
          </span>
          <IconButton disabled={isEmpty} icon={ChevronUp} label="이전" onClick={() => onStep(-1)} />
          <IconButton
            disabled={isEmpty}
            icon={ChevronDown}
            label="다음"
            onClick={() => onStep(1)}
          />
        </div>
      }
      title="이 챕터"
    />
  );
}

const WORDS = {
  loading: "책 전체에서 찾는 중",
  counting: "에서 찾는 중",
  bar: "찾은 챕터",
  skipped: "빼고 찾았습니다",
};

/** 책 전체를 읽고 찾는 동안과, 다 찾지 못한 까닭. */
export function InBook({ search, count }: { search: BookSearch; count: number }) {
  return (
    <>
      {search.isDone && count === 0 ? <p className="text-muted">{NOT_FOUND}</p> : null}
      <ScanStatus scan={search} words={WORDS} />
    </>
  );
}
