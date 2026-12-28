/** 어느 탭이 살아 있는지(docs/ARCHITECTURE.md §9.2). 탭은 저마다 잠금을 하나 쥐고, 닫히거나 죽으면 브라우저가 놓는다. */

const PREFIX = "epub-draft-tab:";

export interface Tabs {
  /** 이 탭. 새로고침하면 다른 탭이다. */
  id: string;
  /** 살아 있다고 알린다. 첫 기록을 남기기 전에 기다려야 다른 탭이 그 글을 죽은 탭의 것으로 보지 않는다. */
  claim: () => Promise<void>;
  live: () => Promise<ReadonlySet<string>>;
  /** 그 탭이 죽으면 부른다. */
  whenGone: (tabId: string, run: () => void) => () => void;
}

export function browserTabs(): Tabs {
  const id = crypto.randomUUID();
  let claimed: Promise<void> | null = null;
  return {
    id,
    claim: async () => {
      claimed ??= holdForever(PREFIX + id);
      await claimed;
    },
    live: async () => {
      const { held = [] } = await navigator.locks.query();
      return new Set(
        held.flatMap(({ name }) => (name?.startsWith(PREFIX) ? name.slice(PREFIX.length) : [])),
      );
    },
    whenGone: (tabId, run) => {
      const waiting = new AbortController();
      navigator.locks
        .request(PREFIX + tabId, { mode: "shared", signal: waiting.signal }, run)
        // 기다리기를 그만두면 거절된다.
        .catch(() => undefined);
      return () => waiting.abort();
    },
  };
}

function holdForever(name: string): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  navigator.locks
    .request(name, () => {
      resolve();
      return new Promise<never>(() => undefined);
    })
    .catch(reject);
  return promise;
}
