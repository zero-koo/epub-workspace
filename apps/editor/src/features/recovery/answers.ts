/** 저장 충돌과 복구 제안에 답했을 때 하는 일(docs/SCREENS.md §9.5, §9.6). 어느 쪽이든 중간에 실패하면 두 글이 그대로 남는다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type ChapterDoc, ChapterError, normalize } from "@epub/chapter";
import type { ChapterSession } from "../../contracts.js";
import { errorCode, errorMessage } from "../../lib/messages.js";
import { readBody, type StoredBody, writeBody } from "../writing/body.js";
import { replaceDoc } from "../writing/manuscriptEditor.js";
import { type Draft, fitTitle, otherTitle, readDraft } from "./draft.js";
import type { DraftStore } from "./draftStore.js";
import { omitImages } from "./images.js";
import type { Offer } from "./offers.js";
import { type ManualSave, missingImagesOf, type RecoveryServer } from "./server.js";
import { isSameDoc } from "./shouldOfferRestore.js";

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
  return error instanceof ChapterError ? codeText(error) : errorMessage(error);
}

const codeText = ({ code }: ChapterError): string =>
  code === "newer-schema-version"
    ? "편집기가 새로워졌습니다. 새로고침해 주세요."
    : "글을 읽지 못했습니다. 쓴 글은 이 기기에 남아 있습니다.";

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

/** 화면의 글이 이미 들어간 새 챕터. 서버의 글을 불러오다 실패했으면 다시 눌러도 또 만들지 않는다. */
export interface MovedText {
  chapterId: Id<"chapters">;
  doc: string;
}

export interface MoveMineOptions {
  projectId: Id<"projects">;
  title: string;
  moved: MovedText | null;
  onMoved: (moved: MovedText) => void;
}

/** 화면의 글을 새 초안 챕터에 두고, 원래 챕터는 서버의 글로 바꾼다. */
export async function moveMine(
  server: RecoveryServer,
  session: ChapterSession,
  { projectId, title, moved, onMoved }: MoveMineOptions,
): Promise<Id<"chapters">> {
  assertOnline(server);
  session.pause();
  try {
    const doc = writeBody(session.editor);
    let target = moved?.doc === doc ? moved : null;
    if (target === null) {
      const chapterId = await server.createChapter({
        ...{ projectId, doc, isDraft: true },
        title: otherTitle(title),
      });
      target = { chapterId, doc };
      onMoved(target);
    }
    const latest = await server.getBody(session.chapterId);
    if (latest !== null) {
      session.replaceBody(readBody(latest), latest.version);
    }
    return target.chapterId;
  } finally {
    session.resume();
  }
}

export interface Restored {
  /** 되살리지 못한 이미지의 수. */
  omittedImages: number;
}

/** 열려 있는 챕터에 되살린다. 원고는 부르는 쪽이 멈춰 두었다. */
export async function restoreHere(
  { store, server }: Sources,
  session: ChapterSession,
  draft: Draft,
): Promise<Restored> {
  assertOnline(server);
  // 이 탭에서 쓰던 글이 있으면 먼저 버전 기록에 들어가야 한다.
  if ((await session.flush()) !== "saved") {
    throw new NotNow("지금 화면의 글을 저장하지 못해 되살릴 수 없습니다. 저장된 뒤에 눌러 주세요.");
  }
  const omittedImages = await restoreBody(server, session, draft);
  if (draft.isTitleUnsaved) {
    await server.rename(draft.chapterId, fitTitle(draft.title));
  }
  await store.remove(draft);
  return { omittedImages };
}

interface Sources {
  store: DraftStore;
  server: RecoveryServer;
}

async function restoreBody(
  server: RecoveryServer,
  session: ChapterSession,
  draft: Draft,
): Promise<number> {
  const { doc } = readDraft(draft);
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
    await putBackUnsaved(server, session, doc);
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
  server: RecoveryServer,
  session: ChapterSession,
  doc: ChapterDoc,
): Promise<void> {
  const current = await bodyOf(server, session);
  const version = await saveOver(server, {
    ...{ chapterId: session.chapterId, doc: current.doc },
    baseVersion: current.version,
  });
  session.replaceBody(readBody(current), version);
  replaceDoc(session.editor, doc);
}

export interface RestoredElsewhere extends Restored {
  projectId: Id<"projects">;
  chapterId: Id<"chapters">;
  title: string;
}

/** 새 챕터로 되살린다. 원래 챕터가 남아 있으면 책에 두 번 들어가지 않게 초안으로 둔다. */
export async function restoreAsChapter(
  { store, server }: Sources,
  { draft, situation }: Offer,
): Promise<RestoredElsewhere> {
  assertOnline(server);
  const { projectId } = draft;
  const isBeside = situation === "ahead";
  const title = isBeside ? otherTitle(draft.title) : fitTitle(draft.title);
  const { result: chapterId, omittedImages } = await sendWithoutMissing(
    JSON.stringify(normalize(readDraft(draft).doc)),
    async (doc) => await server.createChapter({ projectId, title, isDraft: isBeside, doc }),
  );
  await store.remove(draft);
  return { projectId, chapterId, title, omittedImages };
}

/** 새 책으로 되살린다. 옛 책의 이미지는 쓸 수 없어 모두 뺀다. */
export async function restoreAsBook(
  { store, server }: Sources,
  { draft }: Offer,
): Promise<RestoredElsewhere> {
  assertOnline(server);
  const { doc, omitted } = omitImages(draft.doc);
  const projectId = await server.createBook({ title: draft.bookTitle, language: draft.language });
  // 여기서 멈추면 다음에는 이 책에 새 챕터로 되살릴지 묻는다. 책을 또 만들지 않는다.
  const moved: Draft = { ...draft, projectId, doc };
  await store.put(moved);
  const restored = await restoreAsChapter(
    { store, server },
    { draft: moved, situation: "no-chapter" },
  );
  return { ...restored, omittedImages: omitted.size };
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
