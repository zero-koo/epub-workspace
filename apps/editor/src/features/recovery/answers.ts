/** 저장 충돌과 복구 제안에 답했을 때 하는 일(docs/SCREENS.md §9.5, §9.6). 어느 쪽이든 중간에 실패하면 두 글이 그대로 남는다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type ChapterDoc, ChapterError, normalize } from "@epub/chapter";
import type { Editor } from "@tiptap/core";
import type { ChapterSession } from "../../contracts.js";
import { codeMessage, errorCode, errorMessage } from "../../lib/messages.js";
import { SaveRejected } from "../writing/autosaver.js";
import { readBody, type StoredBody, writeBody } from "../writing/body.js";
import { replaceDoc } from "../writing/manuscriptEditor.js";
import { type Draft, fitTitle, otherTitle, readDraft, sendableDoc } from "./draft.js";
import type { DraftStore } from "./draftStore.js";
import { omitImages } from "./images.js";
import type { Offer } from "./offers.js";
import { type ManualSave, missingImagesOf, type RecoveryServer } from "./server.js";
import { isSameDoc } from "./shouldOfferRestore.js";
import type { Tabs } from "./tabs.js";

const REPLACED_MEMO = "다른 곳의 글 대신 저장";
const RESTORED_MEMO = "저장하지 못한 글 되살림";
/** 되살리는 동안 다른 곳이 자꾸 저장하면 그만둔다. */
const MAX_TRIES = 3;

/** 지금은 할 수 없다. 문구를 그대로 보인다. */
export class NotNow extends Error {
  override readonly name = "NotNow";
}

export function answerFailure(error: unknown): string {
  if (error instanceof NotNow) {
    return error.message;
  }
  if (error instanceof SaveRejected) {
    return codeMessage(error.rejection.code);
  }
  return error instanceof ChapterError ? codeMessage(error.code) : errorMessage(error);
}

/** 끊긴 채 부르면 이어질 때까지 답이 오지 않는다. */
function assertOnline(server: RecoveryServer): void {
  if (!server.isOnline()) {
    throw new NotNow("서버와 끊겨 있습니다. 다시 이어지면 눌러 주세요.");
  }
}

/** 화면의 글을 서버의 글 대신 저장한다. 그 사이 또 바뀌었으면 아무것도 하지 않아 배너가 남는다. */
export async function keepMine(server: RecoveryServer, session: ChapterSession): Promise<void> {
  assertOnline(server);
  const { chapterId, editor } = session;
  session.pause();
  try {
    const doc = writeBody(editor);
    const latest = await server.getBody(chapterId);
    if (latest === null) {
      throw new NotNow("챕터가 지워졌습니다. 내 글은 새 챕터로 둘 수 있습니다.");
    }
    const { stale, version } = await server.saveManual({
      ...{ chapterId, doc, baseVersion: latest.version },
      memo: REPLACED_MEMO,
    });
    if (stale) {
      throw new NotNow("그 사이 다른 곳에서 또 저장했습니다. 다시 눌러 주세요.");
    }
    session.replaceBody(JSON.parse(doc) as ChapterDoc, version);
  } finally {
    session.resume();
  }
}

/**
 * 화면의 글이 이미 들어간 새 챕터. 서버의 글을 불러오다 실패했으면, 다른 챕터에 다녀와 다시 눌러도 또 만들지 않는다. 편집기는
 * 저장하지 못한 글이 있는 동안 살아 있다.
 */
const movedTexts = new WeakMap<Editor, { chapterId: Id<"chapters">; doc: string }>();

export interface Moved {
  chapterId: Id<"chapters">;
  /** 원래 챕터가 지워져 불러올 글이 없다. */
  isOriginalGone: boolean;
}

/** 화면의 글을 새 초안 챕터에 두고, 원래 챕터는 서버의 글로 바꾼다. */
export async function moveMine(
  server: RecoveryServer,
  session: ChapterSession,
  { projectId, title }: { projectId: Id<"projects">; title: string },
): Promise<Moved> {
  assertOnline(server);
  session.pause();
  try {
    const doc = writeBody(session.editor);
    let target = movedTexts.get(session.editor);
    if (target?.doc !== doc) {
      const chapterId = await server.createChapter({
        ...{ projectId, doc, isDraft: true },
        title: otherTitle(title),
      });
      target = { chapterId, doc };
      movedTexts.set(session.editor, target);
    }
    const latest = await server.getBody(session.chapterId);
    if (latest === null) {
      // 글은 새 챕터에 있다. 저장할 것으로 두면 지워진 챕터의 글로 또 묻는다.
      session.replaceBody(JSON.parse(doc) as ChapterDoc, session.baseVersion);
    } else {
      session.replaceBody(readBody(latest), latest.version);
    }
    movedTexts.delete(session.editor);
    return { chapterId: target.chapterId, isOriginalGone: latest === null };
  } finally {
    session.resume();
  }
}

export interface Restored {
  /** 되살리지 못한 이미지의 수. */
  omittedImages: number;
}

/** 열려 있는 챕터에 되살린다. 원고는 멈춘 채로 둔다. 남은 제안이 있는지는 부르는 쪽이 안다. */
export async function restoreHere(
  { store, server, tabs }: Sources,
  session: ChapterSession,
  draft: Draft,
): Promise<Restored> {
  assertOnline(server);
  session.pause();
  // 이 탭에서 쓰던 글이 있으면 먼저 버전 기록에 들어가야 한다.
  if ((await session.flush()) !== "saved") {
    session.resume();
    throw new NotNow("지금 화면의 글을 저장하지 못해 되살릴 수 없습니다. 저장된 뒤에 눌러 주세요.");
  }
  const omittedImages = await restoreBody({ store, server, tabs }, session, draft);
  if (draft.isTitleUnsaved) {
    await server.rename(draft.chapterId, fitTitle(draft.title));
  }
  await store.remove(draft);
  return { omittedImages };
}

interface Sources {
  store: DraftStore;
  server: RecoveryServer;
  tabs: Tabs;
}

async function restoreBody(
  sources: Sources,
  session: ChapterSession,
  draft: Draft,
): Promise<number> {
  const { server } = sources;
  const doc = readDraft(draft);
  const current = await bodyOf(server, session);
  if (isSameDoc(doc, readBody(current))) {
    return 0;
  }
  try {
    const sent = await sendWithoutMissing(
      JSON.stringify(normalize(doc)),
      async (text) =>
        await saveOver(server, {
          ...{ chapterId: session.chapterId, doc: text },
          baseVersion: current.version,
        }),
    );
    session.replaceBody(JSON.parse(sent.doc) as ChapterDoc, sent.result);
    return sent.omittedImages;
  } catch (error) {
    if (!isBodyRejected(error)) {
      throw error;
    }
    await putBackUnsaved(sources, session, draft);
    return 0;
  }
}

async function bodyOf(server: RecoveryServer, { chapterId }: ChapterSession): Promise<StoredBody> {
  const body = await server.getBody(chapterId);
  if (body === null) {
    throw new NotNow("챕터가 지워졌습니다. 서재에서 새 챕터로 되살릴 수 있습니다.");
  }
  return body;
}

/** 서버의 글 위에 저장하고 새 버전을 준다. 밀려난 글은 모두 버전 기록에 남으므로 그 사이 바뀌었어도 다시 저장한다. */
async function saveOver(
  server: RecoveryServer,
  edit: Omit<ManualSave, "memo">,
  tries = MAX_TRIES,
): Promise<number> {
  const { stale, version } = await server.saveManual({ ...edit, memo: RESTORED_MEMO });
  if (!stale) {
    return version;
  }
  if (tries <= 1) {
    throw new NotNow("다른 곳에서 계속 저장하고 있습니다. 잠시 뒤에 눌러 주세요.");
  }
  return await saveOver(server, { ...edit, baseVersion: version }, tries - 1);
}

const NOT_ABOUT_BODY = new Set(["unauthenticated", "not-found", "memo-too-long"]);

/** 너무 긴 챕터처럼 서버가 받지 않는 글이다. */
function isBodyRejected(error: unknown): boolean {
  const code = errorCode(error);
  return code !== null && !NOT_ABOUT_BODY.has(code);
}

/**
 * 서버가 받지 않는 글을 고칠 수 있게 원고에 돌려놓는다. 저장은 자동 저장이 다시 하고, 거절되면 그 까닭이 배너로 뜬다. 그 전에
 * 서버의 글을 직접 저장으로 남겨 두어야 고친 글에 밀려나도 지워지지 않는다.
 */
async function putBackUnsaved(
  { store, server, tabs }: Sources,
  session: ChapterSession,
  draft: Draft,
): Promise<void> {
  const current = await bodyOf(server, session);
  const version = await saveOver(server, {
    ...{ chapterId: session.chapterId, doc: current.doc },
    baseVersion: current.version,
  });
  session.replaceBody(readBody(current), version);
  // 부르는 쪽이 죽은 탭의 기록을 지운다. 그 전에 이 탭의 기록으로 옮겨 둔다.
  await tabs.claim();
  await store.put({ ...draft, tabId: tabs.id, baseVersion: version });
  replaceDoc(session.editor, readDraft(draft));
}

type Elsewhere = Omit<Sources, "tabs">;

export interface RestoredElsewhere extends Restored {
  projectId: Id<"projects">;
  chapterId: Id<"chapters">;
}

/** 찾은 뒤에도 이 탭에서 더 썼을 수 있다. */
export const latestOf = async (store: DraftStore, draft: Draft): Promise<Draft> =>
  (await store.list(draft.userId)).find(
    ({ chapterId, tabId }) => chapterId === draft.chapterId && tabId === draft.tabId,
  ) ?? draft;

/** 새 챕터로 되살린다. 원래 챕터가 남아 있으면 책에 두 번 들어가지 않게 초안으로 둔다. */
export async function restoreAsChapter(
  { store, server }: Elsewhere,
  { draft: found, situation }: Offer,
): Promise<RestoredElsewhere> {
  assertOnline(server);
  const draft = await latestOf(store, found);
  const { projectId } = draft;
  const isBeside = situation === "ahead";
  const title = isBeside ? otherTitle(draft.title) : fitTitle(draft.title);
  const { result: chapterId, omittedImages } = await sendWithoutMissing(
    sendableDoc(draft),
    async (doc) => await server.createChapter({ projectId, title, isDraft: isBeside, doc }),
  );
  // 챕터는 만들었다. 실패로 알리면 다시 눌러 또 만든다. 남은 기록은 다음에 열 때 다시 묻는다.
  await store.remove(draft).catch(() => undefined);
  return { projectId, chapterId, omittedImages };
}

/** 새 책으로 되살린다. 옛 책의 이미지는 쓸 수 없어 모두 뺀다. */
export async function restoreAsBook(
  { store, server }: Elsewhere,
  { draft: found }: Offer,
): Promise<RestoredElsewhere> {
  assertOnline(server);
  const draft = await latestOf(store, found);
  const { doc, omitted } = omitImages(draft.doc);
  // 새 책에 들어갈 수 없는 글이면 빈 책을 만들지 않는다.
  sendableDoc({ ...draft, doc });
  const projectId = await server.createBook({ title: draft.bookTitle, language: draft.language });
  const moved: Draft = { ...draft, projectId, doc };
  await store.put(moved);
  try {
    const restored = await restoreAsChapter(
      { store, server },
      { draft: moved, situation: "no-chapter" },
    );
    return { ...restored, omittedImages: omitted.size };
  } catch (error) {
    // 이제 이 책에 새 챕터로 되살릴지 묻는다. 책을 또 만들지 않는다.
    store.tell({ kind: "answered" });
    throw error;
  }
}

interface Sent<Result> {
  result: Result;
  /** 서버가 받은 글. */
  doc: string;
  omittedImages: number;
}

/** 서버가 없다고 한 이미지를 빼고 다시 보낸다. */
async function sendWithoutMissing<Result>(
  doc: string,
  send: (doc: string) => Promise<Result>,
): Promise<Sent<Result>> {
  try {
    return { result: await send(doc), doc, omittedImages: 0 };
  } catch (error) {
    const { doc: left, omitted } = omitImages(doc, missingImagesOf(error));
    if (omitted.size === 0) {
      throw error;
    }
    const sent = await sendWithoutMissing(left, send);
    return { ...sent, omittedImages: sent.omittedImages + omitted.size };
  }
}
