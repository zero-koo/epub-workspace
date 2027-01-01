/** 책 전체를 얼마나 셈했는지(docs/SCREENS.md §9.8, §9.9). */

import { formatCount } from "../../lib/format.js";
import { ProgressBar } from "../../ui/progressBar.js";
import { Failure, Loading } from "../../ui/states.js";
import type { ScanProgress } from "./bookScan.js";

export interface ScanWords {
  /** 읽어 주는 말. 「책 전체에서 찾는 중」. */
  loading: string;
  /** 「챕터 340 / 1,000」 뒤에 잇는 말. 「에서 찾는 중」. */
  counting: string;
  /** 막대의 이름. 「찾은 챕터」. */
  bar: string;
  /** 읽을 수 없는 챕터를 어떻게 했는지. 「빼고 찾았습니다」. */
  skipped: string;
}

/** 읽고 셈하는 동안과, 다 셈하지 못한 까닭. 다 했으면 비어 있다. */
export function ScanStatus({ scan, words }: { scan: ScanProgress; words: ScanWords }) {
  const { scanned, total, isDone, unreadable, hasFailed, retry } = scan;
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
        <Loading label={words.loading}>
          <div className="flex flex-col gap-2">
            <p aria-hidden={true}>
              {`챕터 ${formatCount(scanned)} / ${formatCount(total)}${words.counting}`}
            </p>
            <ProgressBar label={words.bar} ratio={total === 0 ? null : scanned / total} />
          </div>
        </Loading>
      )}
      {unreadable > 0 ? (
        <p className="text-muted text-status">
          {`${formatCount(unreadable)}개 챕터는 이 화면에서 읽을 수 없어 ${words.skipped}.`}
        </p>
      ) : null}
    </>
  );
}
