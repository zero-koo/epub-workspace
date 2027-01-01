/** 책 전체의 저장된 본문(docs/ARCHITECTURE.md §9.6). 한 번 다 읽고, 다음부터는 바뀐 챕터만 읽는다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { BookBodies as Page } from "@epub/backend/convex/bookText.js";
import type { StoredBody } from "./body.js";

type ChapterId = Id<"chapters">;

/** 바뀔 때마다 새 객체다. */
export interface BodiesSnapshot {
  /** 바뀌지 않은 챕터의 본문은 같은 객체다. 본문마다 셈한 것을 그 객체에 달아 둘 수 있다. */
  bodies: ReadonlyMap<ChapterId, StoredBody>;
  /** 책을 끝까지 읽은 적이 있다. */
  isComplete: boolean;
  /** 마지막으로 읽다가 실패했다. */
  hasFailed: boolean;
}

export interface BookBodies {
  current: () => BodiesSnapshot;
  subscribe: (listener: () => void) => () => void;
  /** 부른 뒤에 저장된 것까지 읽는다. 읽는 중에 여러 번 불러도 한 번만 더 읽는다. */
  refresh: () => Promise<void>;
  /** 이 화면이 방금 저장한 본문. */
  set: (chapterId: ChapterId, body: StoredBody) => void;
}

/** `read` 는 `api.bookText.read` 다. */
export function createBookBodies(read: (after: number) => Promise<Page>): BookBodies {
  const listeners = new Set<() => void>();
  let snapshot: BodiesSnapshot = { bodies: new Map(), isComplete: false, hasFailed: false };
  let after = 0;
  let reading: Promise<void> | null = null;
  let waiting: Promise<void> | null = null;

  const publish = (change: Partial<BodiesSnapshot>) => {
    snapshot = { ...snapshot, ...change };
    for (const listener of listeners) {
      listener();
    }
  };

  /** 막 저장된 본문은 다시 오고, 늦게 온 답은 옛 글일 수 있다. 번호가 큰 것만 받는다. */
  const keep = (received: readonly (StoredBody & { chapterId: ChapterId })[]) => {
    const { bodies } = snapshot;
    const newer = received.filter(
      ({ chapterId, version }) => version > (bodies.get(chapterId)?.version ?? 0),
    );
    return newer.length === 0
      ? bodies
      : new Map([...bodies, ...newer.map((body) => [body.chapterId, body] as const)]);
  };

  const readAll = async () => {
    try {
      let isDone = false;
      while (!isDone) {
        // biome-ignore lint/performance/noAwaitInLoops: 앞의 답이 다음에 읽을 곳을 준다
        const page = await read(after);
        ({ next: after, isDone } = page);
        const bodies = keep(page.bodies);
        const isComplete = snapshot.isComplete || isDone;
        if (
          bodies !== snapshot.bodies ||
          isComplete !== snapshot.isComplete ||
          snapshot.hasFailed
        ) {
          publish({ bodies, isComplete, hasFailed: false });
        }
      }
    } catch {
      publish({ hasFailed: true });
    }
  };
  const start = async () => {
    reading = readAll();
    await reading;
    reading = null;
  };
  const startNext = async () => {
    await reading;
    waiting = null;
    await start();
  };

  return {
    current: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: async () => {
      if (reading === null) {
        await start();
      } else {
        waiting ??= startNext();
        await waiting;
      }
    },
    set: (chapterId, body) => publish({ bodies: keep([{ ...body, chapterId }]) }),
  };
}
