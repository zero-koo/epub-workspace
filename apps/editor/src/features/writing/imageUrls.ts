/** 본문 이미지의 서명한 주소. 원고와 미리보기가 함께 쓴다(docs/ARCHITECTURE.md §8.2). */

/** `assets.getUrls` 가 한 번에 받는 수. */
const BATCH = 100;
/** 새로 받은 주소도 열리지 않으면 파일이 없는 것이다. 이 안에는 또 받지 않는다. */
const REFRESH_AFTER_MS = 60_000;

export interface ImageUrls {
  /** 에셋 id 마다 받은 주소. 바뀌면 새 객체다. */
  current: () => ReadonlyMap<string, string>;
  subscribe: (listener: () => void) => () => void;
  /** 주소가 없으면 받는다. 한꺼번에 부른 것은 모아서 받는다. */
  want: (assetId: string) => void;
  /** 주소가 열리지 않는다. 새 주소를 한 번 받는다. */
  broken: (assetId: string) => void;
  /** 받지 못한 주소를 다시 받는다. 네트워크나 로그인이 돌아왔을 때 부른다. */
  retry: () => void;
}

export function createImageUrls(
  load: (assetIds: string[]) => Promise<readonly string[]>,
): ImageUrls {
  let urls: ReadonlyMap<string, string> = new Map();
  const listeners = new Set<() => void>();
  const askedAt = new Map<string, number>();
  const failed = new Set<string>();
  let queue: string[] = [];

  const ask = (assetId: string): void => {
    askedAt.set(assetId, Date.now());
    if (queue.length === 0) {
      queueMicrotask(() => {
        const wanted = queue;
        queue = [];
        for (let start = 0; start < wanted.length; start += BATCH) {
          void receive(wanted.slice(start, start + BATCH));
        }
      });
    }
    queue.push(assetId);
  };

  const receive = async (assetIds: string[]): Promise<void> => {
    try {
      const received = await load(assetIds);
      urls = new Map([
        ...urls,
        ...assetIds.map((assetId, index): [string, string] => [assetId, received[index] ?? ""]),
      ]);
      for (const listener of listeners) {
        listener();
      }
    } catch {
      // 하나라도 지워졌으면 서버는 묶음을 모두 거절한다. 나머지는 보여야 한다.
      if (assetIds.length > 1) {
        await Promise.all(assetIds.map((assetId) => receive([assetId])));
      } else {
        for (const assetId of assetIds) {
          failed.add(assetId);
        }
      }
    }
  };

  return {
    current: () => urls,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    want: (assetId) => {
      if (!askedAt.has(assetId)) {
        ask(assetId);
      }
    },
    broken: (assetId) => {
      if (Date.now() - (askedAt.get(assetId) ?? 0) >= REFRESH_AFTER_MS) {
        ask(assetId);
      }
    },
    retry: () => {
      for (const assetId of failed) {
        ask(assetId);
      }
      failed.clear();
    },
  };
}
