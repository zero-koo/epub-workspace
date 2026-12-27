/** 이 기기에 남은 기록 가운데 되살릴지 물을 것(docs/SCREENS.md §9.6). */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { readBody } from "../writing/body.js";
import { type Draft, readDraft } from "./draft.js";
import type { DraftStore } from "./draftStore.js";
import { reportVersionRegression } from "./log.js";
import type { RecoveryServer } from "./server.js";
import { shouldOfferRestore } from "./shouldOfferRestore.js";
import type { Tabs } from "./tabs.js";

/** §9.6 표의 네 줄. */
export type Situation =
  | "unchanged"
  /** 그 뒤에 다른 곳에서 저장한 글도 있다. */
  | "ahead"
  | "no-chapter"
  /** 책이 휴지통에 있거나 지워졌다. */
  | "no-book";

export interface Offer {
  draft: Draft;
  situation: Situation;
}

export const keyOf = ({ draft }: Offer): string => `${draft.chapterId}/${draft.tabId}`;

interface Sources {
  store: DraftStore;
  tabs: Tabs;
  server: RecoveryServer;
}

export interface Found {
  /** 최근 것부터다. */
  offers: Offer[];
  /** 살아 있어서 묻지 않은 다른 탭. */
  liveTabs: string[];
}

export async function findOffers(
  { store, tabs, server }: Sources,
  userId: Id<"users">,
  isWanted: (draft: Draft) => boolean,
): Promise<Found> {
  const drafts = (await store.list(userId)).filter(isWanted);
  const live = await tabs.live();
  const isOwn = ({ tabId }: Draft) => tabId === tabs.id;
  const answers = await Promise.allSettled(
    drafts
      .filter((draft) => isOwn(draft) || !live.has(draft.tabId))
      .map(async (draft) =>
        isOwn(draft) ? await goneOffer(draft, server) : await offerOf(draft, { store, server }),
      ),
  );
  return {
    // 하나를 못 읽어도 나머지는 묻는다. 못 읽은 기록은 남아 있어 다음에 다시 본다.
    offers: answers.flatMap((answer) =>
      answer.status === "fulfilled" && answer.value !== null ? answer.value : [],
    ),
    liveTabs: [...new Set(drafts.map(({ tabId }) => tabId))].filter(
      (tabId) => tabId !== tabs.id && live.has(tabId),
    ),
  };
}

/** 이 탭이 쓰던 글은 스스로 저장되므로, 저장할 챕터가 없어졌을 때만 묻는다. */
async function goneOffer(draft: Draft, server: RecoveryServer): Promise<Offer | null> {
  return (await server.getBody(draft.chapterId)) === null
    ? { draft, situation: await absenceOf(draft, server) }
    : null;
}

const absenceOf = async (
  { projectId }: Draft,
  server: RecoveryServer,
): Promise<"no-book" | "no-chapter"> =>
  (await server.getTitles(projectId)) === null ? "no-book" : "no-chapter";

/** 물을 것이 없으면 기록을 지우고 `null` 을 준다. */
async function offerOf(
  draft: Draft,
  { store, server }: Pick<Sources, "server" | "store">,
): Promise<Offer | null> {
  const { chapterId, baseVersion } = draft;
  const { doc } = readDraft(draft);
  const stored = await server.getBody(chapterId);
  const isOffered = shouldOfferRestore({
    ...{ localDoc: doc, localVersion: baseVersion, localTs: draft.writtenAt },
    serverDoc: stored && readBody(stored),
    serverVersion: stored?.version ?? null,
  });
  if (stored === null) {
    return { draft, situation: await absenceOf(draft, server) };
  }
  if (!(isOffered || (await isTitleLost(draft, server)))) {
    await store.remove(draft);
    return null;
  }
  if (stored.version < baseVersion) {
    reportVersionRegression({ local: baseVersion, server: stored.version });
  }
  return { draft, situation: stored.version === baseVersion ? "unchanged" : "ahead" };
}

async function isTitleLost(draft: Draft, server: RecoveryServer): Promise<boolean> {
  if (!draft.isTitleUnsaved) {
    return false;
  }
  const titles = await server.getTitles(draft.projectId);
  return titles?.get(draft.chapterId) !== draft.title;
}
