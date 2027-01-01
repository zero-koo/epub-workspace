/** 얼마나 찾았는지(docs/SCREENS.md §9.8). */

import { ChevronDown, ChevronUp } from "lucide-react";
import { formatCount } from "../../lib/format.js";
import { IconButton } from "../../ui/button.js";
import { ProgressBar } from "../../ui/progressBar.js";
import { Failure, Loading } from "../../ui/states.js";
import type { BookSearch } from "./bookSearch.js";
import type { Found } from "./extensions.js";
import { Group } from "./results.js";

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

/** 책 전체를 읽고 찾는 동안과, 다 찾지 못한 까닭. */
export function InBook({ search, count }: { search: BookSearch; count: number }) {
  const { searched, total, isDone, unreadable, hasFailed, retry } = search;
  if (hasFailed && !isDone) {
    return (
      <Failure
        message="책 전체의 글을 불러오지 못했습니다. 쓴 글은 그대로 있습니다."
        onRetry={retry}
      />
    );
  }
  return (
    <>
      {isDone ? null : (
        <Loading label="책 전체에서 찾는 중">
          <div className="flex flex-col gap-2">
            <p aria-hidden={true}>
              {`챕터 ${formatCount(searched)} / ${formatCount(total)}에서 찾는 중`}
            </p>
            <ProgressBar label="찾은 챕터" ratio={total === 0 ? null : searched / total} />
          </div>
        </Loading>
      )}
      {isDone && count === 0 ? <p className="text-muted">{NOT_FOUND}</p> : null}
      {unreadable > 0 ? (
        <p className="text-muted text-status">
          {`${formatCount(unreadable)}개 챕터는 이 화면에서 읽을 수 없어 빼고 찾았습니다.`}
        </p>
      ) : null}
    </>
  );
}
