import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useConvex, useConvexAuth } from "convex/react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { BookSession } from "../../contracts.js";
import { useLiveQuery } from "../../lib/liveQuery.js";
import { type Device, knownAuthor, openDevice, rememberAuthor } from "./device.js";
import type { Draft } from "./draft.js";
import { findOffers, keyOf, type Offer } from "./offers.js";
import { countOffer, type RecoveryServer, recoveryServer } from "./server.js";

export interface Recovering extends Device {
  server: RecoveryServer;
  /** 아직 모르면 `null` 이다. */
  userId: Id<"users"> | null;
}

export function useRecovering(): Recovering {
  const convex = useConvex();
  const { value: me } = useLiveQuery(api.users.me, {});
  const userId = me?._id ?? knownAuthor();
  useEffect(() => {
    if (userId !== null) {
      rememberAuthor(userId);
    }
  }, [userId]);
  const { isAuthenticated } = useConvexAuth();
  const { recorder } = openDevice(convex);
  useEffect(() => {
    // 로그아웃하며 이 탭의 책을 모두 버렸다. 새로 읽어야 다시 쓴다.
    if (isAuthenticated && recorder.isStopped()) {
      location.reload();
    }
  }, [recorder, isAuthenticated]);
  return useMemo(
    () => ({ ...openDevice(convex), server: recoveryServer(convex), userId }),
    [convex, userId],
  );
}

/**
 * 열려 있는 책의 저장되지 않은 글을 이 기기에 비춘다. `title` 은 서버의 챕터 제목이다. 아직 모르면 빈 글자로 적고
 * 본문은 남긴다.
 */
export function useRecording(
  { recorder, userId }: Recovering,
  book: BookSession,
  title: string | null,
): void {
  const { projectId, current, statuses } = book;
  const { value: project } = useLiveQuery(api.projects.get, { projectId });
  const backup = useSyncExternalStore(recorder.subscribe, recorder.backup);

  useEffect(() => {
    if (current !== null && userId !== null && project !== undefined) {
      recorder.follow(current, {
        ...{ userId, projectId, title: title ?? "" },
        bookTitle: project.title,
        language: project.language,
      });
    }
  }, [recorder, current, userId, projectId, project, title]);
  // `follow` 뒤여야 방금 연 챕터의 상태도 본다.
  useEffect(() => recorder.settle(statuses), [recorder, statuses]);
  useEffect(() => book.setLocalBackup(backup), [book, backup]);
}

/** 어느 기록을 볼지. 적지 않은 것은 가리지 않는다. */
export interface Scope {
  chapterId?: Id<"chapters"> | undefined;
}

const isWithin = ({ chapterId }: Scope, draft: Draft): boolean =>
  chapterId === undefined || draft.chapterId === chapterId;

export interface Offers {
  /** 최근 것부터다. */
  offers: Offer[];
  /** 작가가 답했다. 이 탭과 다른 탭에서 거둔다. */
  settle: (offer: Offer) => void;
}

export function useOffers(
  { store, tabs, server, userId }: Recovering,
  { chapterId }: Scope,
  /** 바뀌면 다시 찾는다. */
  savability = "",
): Offers {
  const { isAuthenticated } = useConvexAuth();
  const [found, setFound] = useState<Offer[]>([]);
  const [round, setRound] = useState(0);

  useEffect(() => store.listen(() => setRound((before) => before + 1)), [store]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` 나 `savability` 가 바뀌면 다시 찾는다
  useEffect(() => {
    if (userId === null || !isAuthenticated) {
      return;
    }
    let stops: (() => void)[] = [];
    let isOver = false;
    const find = async () => {
      const { offers, liveTabs } = await findOffers({ store, tabs, server }, userId, (draft) =>
        isWithin({ chapterId }, draft),
      );
      if (!isOver) {
        setFound(offers);
        stops = liveTabs.map((tabId) =>
          tabs.whenGone(tabId, () => setRound((before) => before + 1)),
        );
      }
    };
    // 이 기기의 저장 공간을 열 수 없으면 물을 것도 없다. 상태 줄이 알린다.
    find().catch(() => undefined);
    return () => {
      isOver = true;
      for (const stop of stops) {
        stop();
      }
    };
  }, [store, tabs, server, userId, isAuthenticated, chapterId, savability, round]);

  const settle = useCallback(
    (offer: Offer) => {
      setFound((before) => before.filter((other) => keyOf(other) !== keyOf(offer)));
      store.tell({ kind: "answered" });
    },
    [store],
  );
  // 챕터를 옮긴 바로 뒤에는 앞 챕터의 것이 남아 있다.
  return { offers: found.filter(({ draft }) => isWithin({ chapterId }, draft)), settle };
}

/** 이 탭에서 이미 센 기록. 화면을 오가도 같은 제안을 또 세지 않는다. */
const counted = new Set<string>();

/** 배너 하나가 보이는 제안을 한 번 센다(docs/SCREENS.md §15). */
export function useOfferCount(shown: readonly Offer[]): void {
  const convex = useConvex();
  useEffect(() => {
    const fresh = shown.filter((offer) => !counted.has(keyOf(offer)));
    if (fresh.length > 0) {
      for (const offer of fresh) {
        counted.add(keyOf(offer));
      }
      countOffer(
        convex,
        fresh.some(({ situation }) => situation === "ahead"),
      );
    }
  }, [convex, shown]);
}
