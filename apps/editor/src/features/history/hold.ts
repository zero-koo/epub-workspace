import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BookSession, FlushResult } from "../../contracts.js";
import { readBody, type StoredBody } from "../writing/body.js";

export type UnsavedReason = Exclude<FlushResult, "saved">;

/** 창이 떠 있는 동안 붙들어 둔 챕터. 붙드는 동안 화면의 글은 다른 곳의 저장을 따라가지 않는다. */
export interface Hold {
  /** 저장하지 못한 글을 보낸다. */
  settle: () => Promise<FlushResult>;
  /**
   * 화면의 글이 바탕으로 삼은 서버의 버전. 붙드는 동안에는 자기 저장과 `show` 만 바꾼다. 열려 있지 않은 챕터이고
   * `show` 를 부른 적이 없으면 `null` 이다.
   */
  version: () => number | null;
  /** 서버의 글로 바꾼다. 이미 놓았으면 그 뒤에 쓴 글이 있을 수 있어 아무것도 하지 않는다. */
  show: (body: StoredBody) => void;
  isReleased: () => boolean;
  release: () => void;
}

/** `latestBook` 은 부를 때마다 가장 새 모습을 준다. */
export function holdChapter(latestBook: () => BookSession, chapterId: Id<"chapters">): Hold {
  const sessionNow = () => {
    const { current } = latestBook();
    return current?.chapterId === chapterId ? current : null;
  };
  const session = sessionNow();
  // 복구 제안이 이미 멈춰 둔 원고는 놓을 때 풀지 않는다(docs/SCREENS.md §9.6).
  const isMine = session?.editor.isEditable ?? false;
  let shown: number | null = null;
  let isReleased = false;
  if (isMine) {
    session?.pause();
  }

  return {
    settle: async () => {
      if (session !== null) {
        const result = await session.flush();
        // 저장이 올린 버전이 화면의 props 로 내려온 뒤에 돌려준다.
        await new Promise((resolve) => setTimeout(resolve));
        return result;
      }
      // 앞서 열었다가 저장하지 못한 채 옮겨 온 챕터일 수 있다.
      const { unsaved } = await latestBook().flushAll();
      return unsaved.find((chapter) => chapter.chapterId === chapterId)?.reason ?? "saved";
    },
    version: () => (session === null ? shown : (sessionNow() ?? session).baseVersion),
    show: (body) => {
      if (!isReleased) {
        shown = body.version;
        session?.replaceBody(readBody(body), body.version);
      }
    },
    isReleased: () => isReleased,
    release: () => {
      isReleased = true;
      if (isMine) {
        session?.resume();
      }
    },
  };
}

/** `open` 인 동안 챕터를 붙든다. 저장하지 못한 글을 한 번 보낸 뒤에 준다. */
export function useHold(book: BookSession, chapterId: Id<"chapters">, open: boolean): Hold | null {
  const [settled, setSettled] = useState<Hold | null>(null);
  const latest = useRef(book);
  useLayoutEffect(() => {
    latest.current = book;
  }, [book]);
  useEffect(() => {
    if (!open) {
      return;
    }
    const hold = holdChapter(() => latest.current, chapterId);
    const ready = async () => {
      await hold.settle();
      if (!hold.isReleased()) {
        setSettled(hold);
      }
    };
    void ready();
    return hold.release;
  }, [open, chapterId]);
  return settled;
}
