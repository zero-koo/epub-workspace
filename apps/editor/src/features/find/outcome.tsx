/** 책 전체에서 바꾸는 동안과 끝난 뒤(docs/SCREENS.md §9.8). */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { Link } from "@tanstack/react-router";
import { formatCount } from "../../lib/format.js";
import { Button } from "../../ui/button.js";
import { ProgressBar } from "../../ui/progressBar.js";
import { titleOf } from "./results.js";
import type { SkipReason } from "./rewrite.js";
import type { Rewrite, Rewriter } from "./useRewrite.js";

const MAX_SKIPPED = 50;

const REASONS: Record<Exclude<SkipReason, "stale">, string> = {
  conflict: "다른 곳에서 먼저 저장한 글이 있습니다. 원고 위에서 어느 글을 둘지 먼저 골라 주세요.",
  offline: "서버와 이어지지 않았습니다.",
  rejected: "지금 글을 저장할 수 없습니다. 원고 위의 안내대로 먼저 고쳐 주세요.",
  locked: "원고 위의 물음에 먼저 답해 주세요.",
  "too-long": "바꾸면 챕터가 너무 길어집니다. 25만 자까지 저장할 수 있습니다.",
  gone: "지운 챕터입니다.",
  "signed-out": "로그인이 풀렸습니다.",
  failed: "저장하지 못했습니다. 다시 시도해 주세요.",
  stopped: "그 전에 멈췄습니다.",
};
const STALE = {
  replace: "찾은 뒤에 글이 바뀌었습니다. 다시 찾은 것을 보고 바꿔 주세요.",
  undo: "바꾼 뒤에 글을 고쳤습니다. 바꾸기 전의 글은 버전 기록에 있습니다.",
};

type Ended = Extract<Rewrite, { kind: "ended" }>;

/** 무엇을 했는지 한 줄. */
export function summaryOf({ task, result: { done } }: Ended): string {
  const chapters = `${formatCount(done.length)}개 챕터`;
  if (task === "undo") {
    return done.length === 0
      ? "되돌린 챕터가 없습니다."
      : `${chapters}를 바꾸기 전의 글로 되돌렸습니다.`;
  }
  const places = done.reduce((sum, { count }) => sum + count, 0);
  return done.length === 0
    ? "바꾼 곳이 없습니다."
    : `${chapters}에서 ${formatCount(places)}곳을 바꿨습니다.`;
}

interface OutcomeProps {
  rewriter: Rewriter;
  projectId: Id<"projects">;
  /** 지운 챕터의 제목은 없다. */
  titles: ReadonlyMap<Id<"chapters">, string>;
}

export function Outcome({ rewriter: { state, stop, undo }, projectId, titles }: OutcomeProps) {
  if (state.kind === "idle") {
    return null;
  }
  if (state.kind === "running") {
    const { task, finished, total, isStopping } = state;
    const label = task === "replace" ? "바꾸는 중" : "되돌리는 중";
    return (
      <>
        <p>{`${label} · 챕터 ${formatCount(finished)} / ${formatCount(total)}`}</p>
        <ProgressBar label={label} ratio={finished / total} />
        <div>
          <Button isPending={isStopping} onClick={stop}>
            {isStopping ? "멈추는 중" : "멈추기"}
          </Button>
        </div>
      </>
    );
  }
  const { task, result } = state;
  const { done, skipped } = result;
  return (
    <>
      <p className="font-medium" role="status">
        {summaryOf(state)}
      </p>
      {task === "replace" && done.length > 0 && (
        <>
          <p className="text-muted text-status">
            바꾸기 전의 글은 챕터마다 버전 기록에 남아 있습니다.
          </p>
          <div>
            <Button onClick={undo}>되돌리기</Button>
          </div>
        </>
      )}
      {skipped.length > 0 && (
        <>
          <p>{`${formatCount(skipped.length)}개 챕터는 그대로 두었습니다.`}</p>
          <ul className="flex flex-col gap-2">
            {skipped.slice(0, MAX_SKIPPED).map(({ chapterId, reason }) => {
              const title = titles.get(chapterId);
              return (
                <li className="wrap-anywhere" key={chapterId}>
                  {title === undefined ? (
                    "지운 챕터"
                  ) : (
                    <Link
                      className="underline"
                      params={{ projectId, chapterId }}
                      to="/books/$projectId/chapters/$chapterId"
                    >
                      {titleOf(title)}
                    </Link>
                  )}
                  <span className="block text-muted text-status">
                    {reason === "stale" ? STALE[task] : REASONS[reason]}
                  </span>
                </li>
              );
            })}
          </ul>
          {skipped.length > MAX_SKIPPED && (
            <p className="text-muted text-status">
              {`이 밖에 ${formatCount(skipped.length - MAX_SKIPPED)}개가 더 있습니다.`}
            </p>
          )}
        </>
      )}
    </>
  );
}
