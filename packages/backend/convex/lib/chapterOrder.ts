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
  const placed = await moveBlock(ctx, [chapter], previous, next);
  return placed.find(({ _id }) => _id === chapter._id) ?? null;
}

/**
 * 챕터의 순서를 `order` 로 바꾼다. `chapters` 는 책의 모든 챕터이고, 이어진 챕터 한 묶음을 옮긴 순서여야 한다. 묶음과 건너뛴
 * 챕터 가운데 적은 쪽을 고친다. 바꾼 순서의 챕터를 준다.
 */
export async function reorder(
  ctx: Pick<MutationCtx, "db">,
  chapters: readonly Doc<"chapters">[],
  order: readonly Id<"chapters">[],
): Promise<Doc<"chapters">[]> {
  const byId = new Map(chapters.map((chapter) => [chapter._id, chapter]));
  const moved = order.flatMap((id) => byId.get(id) ?? []);
  const isChanged = (chapter: Doc<"chapters">, index: number) => chapter !== chapters[index];
  const from = moved.findIndex(isChanged);
  if (from === -1) {
    return moved;
  }
  const to = moved.findLastIndex(isChanged) + 1;
  // 바뀐 구간은 두 묶음이 자리를 맞바꾼 것이다. 원래의 첫 챕터가 뒤 묶음의 처음이다.
  const middle = moved.findIndex(({ _id }) => _id === chapters[from]?._id);
  const [first, second] = [moved.slice(from, middle), moved.slice(middle, to)];
  await (first.length <= second.length
    ? moveBlock(ctx, first, moved[from - 1] ?? null, moved[middle] ?? null)
    : moveBlock(ctx, second, moved[middle - 1] ?? null, moved[to] ?? null));
  return moved;
}

/** 이어진 챕터들을 서로 이웃한 `previous` 와 `next` 사이에 놓고, 자리가 바뀐 챕터를 모두 준다. */
async function moveBlock(
  ctx: Pick<MutationCtx, "db">,
  block: readonly Doc<"chapters">[],
  previous: Doc<"chapters"> | null,
  next: Doc<"chapters"> | null,
): Promise<Doc<"chapters">[]> {
  const alone = spread(block, previous?.position, next?.position);
  const placed = alone.length > 0 ? alone : await respaceAround(ctx, block, previous);
  if (placed.length === 0) {
    throw new Error(`챕터를 끼울 자리가 없는 프로젝트: ${block[0]?.projectId}`);
  }
  await Promise.all(placed.map(({ _id, position }) => ctx.db.patch("chapters", _id, { position })));
  return placed;
}

/** `block` 을 `previous` 뒤에 넣고 그 앞뒤의 챕터와 함께 고르게 다시 편다. */
async function respaceAround(
  ctx: Pick<QueryCtx, "db">,
  block: readonly Doc<"chapters">[],
  previous: Doc<"chapters"> | null,
): Promise<Doc<"chapters">[]> {
  const [first] = block;
  if (first === undefined) {
    return [];
  }
  const { before, after } = chaptersOf(ctx, first.projectId);
  // 다시 펴는 챕터에 바깥 경계 하나와 옮기는 챕터들이 더 있을 수 있다.
  const size = RESPACED_PER_SIDE + 1 + block.length;
  const own = new Set(block.map(({ _id }) => _id));
  const others = (chapters: Doc<"chapters">[]) => chapters.filter(({ _id }) => !own.has(_id));
  const right = others(await after(previous?.position).take(size));
  const left = others(await before(right[0]?.position).take(size));
  return spread(
    [...left.slice(0, RESPACED_PER_SIDE).reverse(), ...block, ...right.slice(0, RESPACED_PER_SIDE)],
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
