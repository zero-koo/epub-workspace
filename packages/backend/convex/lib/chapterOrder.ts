/** 챕터의 위치(docs/ARCHITECTURE.md §5.1). 위치는 순서만 정하고 값에는 뜻이 없다. 앞으로 옮기면 음수도 된다. */

import type { Doc, Id } from "../_generated/dataModel.js";
import type { MutationCtx, QueryCtx } from "../_generated/server.js";

const POSITION_GAP = 1024;
/**
 * 간격이 다 찼을 때 한쪽에서 다시 펴는 챕터의 수. Convex 는 고치는 문서마다 조회를 하나로 세므로(한도 4 096번) 챕터가 많은
 * 책 전체의 번호를 한 mutation 에서 다시 매길 수 없다.
 */
const RESPACED_PER_SIDE = 500;

const chaptersOf = ({ db }: Pick<QueryCtx, "db">, projectId: Id<"projects">) => ({
  /** `position` 앞의 챕터를 가까운 것부터. 없으면 책의 끝에서부터. */
  before: (position = Number.POSITIVE_INFINITY) =>
    db
      .query("chapters")
      .withIndex("by_project_and_position", (q) =>
        q.eq("projectId", projectId).lt("position", position),
      )
      .order("desc"),
  /** `position` 뒤의 챕터를 가까운 것부터. 없으면 책의 처음부터. */
  after: (position = Number.NEGATIVE_INFINITY) =>
    db
      .query("chapters")
      .withIndex("by_project_and_position", (q) =>
        q.eq("projectId", projectId).gt("position", position),
      ),
});

/** 빈 책을 채울 때 `number` 번째(0 부터) 챕터의 자리. */
export const positionOf = (number: number): number => (number + 1) * POSITION_GAP;

/** 책의 맨 끝 자리. */
export async function lastPosition(
  ctx: Pick<QueryCtx, "db">,
  projectId: Id<"projects">,
): Promise<number> {
  const last = await chaptersOf(ctx, projectId).before().first();
  return (last?.position ?? 0) + POSITION_GAP;
}

/** `chapter` 가 `previous` 의 바로 다음 챕터다. */
export async function isRightAfter(
  ctx: Pick<QueryCtx, "db">,
  chapter: Doc<"chapters">,
  previous: Doc<"chapters">,
): Promise<boolean> {
  const next = await chaptersOf(ctx, previous.projectId).after(previous.position).first();
  return next?._id === chapter._id;
}

/** `chapter` 를 `previous` 바로 뒤로, `null` 이면 맨 앞으로 옮긴다. 이미 그 자리면 `null` 을, 아니면 옮긴 챕터를 준다. */
export async function moveChapter(
  ctx: Pick<MutationCtx, "db">,
  chapter: Doc<"chapters">,
  previous: Doc<"chapters"> | null,
): Promise<Doc<"chapters"> | null> {
  const next = await chaptersOf(ctx, chapter.projectId).after(previous?.position).first();
  if (previous?._id === chapter._id || next?._id === chapter._id) {
    return null;
  }
  const alone = spread([chapter], previous?.position, next?.position);
  const placed = alone.length > 0 ? alone : await respaceAround(ctx, chapter, previous);
  const moved = placed.find(({ _id }) => _id === chapter._id);
  if (moved === undefined) {
    throw new Error(`챕터를 끼울 자리가 없는 프로젝트: ${chapter.projectId}`);
  }
  await Promise.all(placed.map(({ _id, position }) => ctx.db.patch("chapters", _id, { position })));
  return moved;
}

/** `chapter` 를 `previous` 뒤에 넣고 그 앞뒤의 챕터와 함께 고르게 다시 편다. */
async function respaceAround(
  ctx: Pick<QueryCtx, "db">,
  chapter: Doc<"chapters">,
  previous: Doc<"chapters"> | null,
): Promise<Doc<"chapters">[]> {
  const { before, after } = chaptersOf(ctx, chapter.projectId);
  // 다시 펴는 챕터에 바깥 경계 하나와 옮기는 챕터 자신이 더 있을 수 있다.
  const size = RESPACED_PER_SIDE + 2;
  const others = (chapters: Doc<"chapters">[]) => chapters.filter(({ _id }) => _id !== chapter._id);
  const right = others(await after(previous?.position).take(size));
  const left = others(await before(right[0]?.position).take(size));
  return spread(
    [...left.slice(0, RESPACED_PER_SIDE).reverse(), chapter, ...right.slice(0, RESPACED_PER_SIDE)],
    left[RESPACED_PER_SIDE]?.position,
    right[RESPACED_PER_SIDE]?.position,
  );
}

/**
 * `chapters` 를 `low` 와 `high` 사이에 고르게 놓는다. 경계가 없는 쪽으로는 `POSITION_GAP` 씩 벌린다. 소수로도 끼울 자리가 없으면
 * 빈 배열이다.
 */
function spread(
  chapters: readonly Doc<"chapters">[],
  low: number | undefined,
  high: number | undefined,
): Doc<"chapters">[] {
  const steps = chapters.length + 1;
  const start = low ?? (high ?? 0) - POSITION_GAP * steps;
  const end = high ?? start + POSITION_GAP * steps;
  const placed = chapters.map((chapter, index) => ({
    ...chapter,
    position: start + ((end - start) * (index + 1)) / steps,
  }));
  const bounded = [start, ...placed.map(({ position }) => position), end];
  const isIncreasing = bounded
    .slice(1)
    .every((position, index) => position > (bounded[index] ?? position));
  return isIncreasing ? placed : [];
}
