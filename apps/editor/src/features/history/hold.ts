import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useEffect, useEffectEvent, useState } from "react";
import type { BookSession, FlushResult } from "../../contracts.js";
import { readBody, type StoredBody } from "../writing/body.js";

export type Unsaved = Exclude<FlushResult, "saved">;

/** 창이 떠 있는 동안 붙들어 둔 챕터. 붙드는 동안 화면의 글은 다른 곳의 저장을 따라가지 않는다. */
export interface Hold {
  /** 저장하지 못한 글을 보낸다. 앞서 부른 뒤로 보낼 것이 없었으면 `clean` 이다. */
  settle: () => Promise<"clean" | FlushResult>;
  /** 서버의 글을 원고에 보인다. 열려 있지 않은 챕터이거나 이미 놓았으면 아무것도 하지 않는다. */
  show: (body: StoredBody) => void;
  isReleased: () => boolean;
  release: () => void;
}

export function holdChapter(book: BookSession, chapterId: Id<"chapters">): Hold {
  const session = book.current?.chapterId === chapterId ? book.current : null;
  // 복구 제안이 이미 멈춰 둔 원고는 놓을 때 풀지 않는다(docs/SCREENS.md §9.6).
  const isMine = session?.editor.isEditable ?? false;
  const textNow = () => session?.editor.state.doc ?? null;
  let settledText: ReturnType<typeof textNow> | undefined;
  let isReleased = false;
  if (isMine) {
    session?.pause();
  }

  const flush = async (): Promise<FlushResult> => {
    if (session !== null) {
      return await session.flush();
    }
    // 앞서 열었다가 저장하지 못한 채 옮겨 온 챕터일 수 있다.
    const { unsaved } = await book.flushAll();
    return unsaved.find((chapter) => chapter.chapterId === chapterId)?.reason ?? "saved";
  };

  return {
    settle: async () => {
      const text = textNow();
      if (settledText === text) {
        return "clean";
      }
      const result = await flush();
      if (result === "saved") {
        settledText = text;
      }
      return result;
    },
    show: (body) => {
      if (session !== null && !isReleased) {
        session.replaceBody(readBody(body), body.version);
        settledText = textNow();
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
  const start = useEffectEvent(() => holdChapter(book, chapterId));
  useEffect(() => {
    if (!open) {
      return;
    }
    const hold = start();
    const ready = async () => {
      await hold.settle();
      if (!hold.isReleased()) {
        setSettled(hold);
      }
    };
    void ready();
    return hold.release;
  }, [open]);
  return settled;
}
