import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useAction } from "convex/react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

type AssetId = Id<"assets">;

/** 주소는 15분 뒤에 죽는다. 이만큼 지난 뒤 창에 돌아오면 새로 받는다(docs/SCREENS.md §5). */
const STALE_AFTER_MS = 10 * 60 * 1000;

interface Covers {
  /** 표지를 읽는 주소. 묻고 있으면 `undefined`, 받지 못했거나 열리지 않으면 `null` 이다. */
  urlOf: (assetId: AssetId) => string | null | undefined;
  /** 주소는 받았는데 그림이 열리지 않았다. 그 주소를 버리고 한 번 새로 받는다. */
  onBroken: (assetId: AssetId) => void;
}

/**
 * 서재에 보일 표지의 주소를 한 번에 받는다. 하나라도 지워졌으면 서버가 전체를 거절하므로, 목록이 바뀌면 새 목록으로
 * 다시 묻는다. 받지 못해도 던지지 않는다.
 */
export function useCoverUrls(assetIds: readonly AssetId[]): Covers {
  const getUrls = useAction(api.assets.getUrls);
  const [urls, setUrls] = useState<ReadonlyMap<AssetId, string>>(new Map());
  /** 답이 온 표지. 주소가 없으면 받지 못한 것이다. */
  const [answered, setAnswered] = useState<ReadonlySet<AssetId>>(new Set());
  const receivedAt = useRef(Number.NEGATIVE_INFINITY);
  /** 마지막으로 물은 것만 받아들인다. 기다리는 답이 없으면 `null` 이다. */
  const pending = useRef<symbol | null>(null);
  /** 그림이 열리지 않아 이미 새로 물은 표지. 다시 열리지 않으면 더 묻지 않는다. */
  const retried = useRef(new Set<AssetId>());

  const ask = async () => {
    const turn = Symbol("ask");
    pending.current = turn;
    try {
      const received = await getUrls({ assetIds: [...assetIds] });
      if (pending.current === turn) {
        receivedAt.current = Date.now();
        setUrls(new Map(assetIds.flatMap((id, index) => pair(id, received[index]))));
      }
    } catch {
      // 도형 표지로 대신한다. 목록이 바뀌거나 창에 돌아오면 다시 묻는다.
      if (pending.current === turn) {
        receivedAt.current = Number.NEGATIVE_INFINITY;
      }
    }
    if (pending.current === turn) {
      pending.current = null;
      setAnswered(new Set(assetIds));
    }
  };

  const askForMissing = useEffectEvent(() => {
    if (assetIds.some((id) => !urls.has(id))) {
      retried.current.clear();
      void ask();
    }
  });
  const key = assetIds.join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: 목록이 바뀔 때만 다시 본다
  useEffect(() => askForMissing(), [key]);

  const onReturn = useEffectEvent(() => {
    const isStale = Date.now() - receivedAt.current > STALE_AFTER_MS;
    if (
      document.visibilityState === "visible" &&
      isStale &&
      pending.current === null &&
      assetIds.length > 0
    ) {
      retried.current.clear();
      void ask();
    }
  });
  useEffect(() => {
    const listener = () => onReturn();
    window.addEventListener("focus", listener);
    document.addEventListener("visibilitychange", listener);
    return () => {
      window.removeEventListener("focus", listener);
      document.removeEventListener("visibilitychange", listener);
    };
  }, []);

  return {
    urlOf: (id) => urls.get(id) ?? (answered.has(id) ? null : undefined),
    onBroken: (id) => {
      setUrls((known) => new Map([...known].filter(([knownId]) => knownId !== id)));
      if (retried.current.has(id)) {
        return;
      }
      retried.current.add(id);
      setAnswered((known) => new Set([...known].filter((knownId) => knownId !== id)));
      if (pending.current === null) {
        void ask();
      }
    },
  };
}

const pair = (id: AssetId, url: string | undefined): [AssetId, string][] =>
  url === undefined ? [] : [[id, url]];
