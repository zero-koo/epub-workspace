import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useLocation, useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import { type KeyboardEvent, useEffect, useId, useRef } from "react";
import { codeMessage } from "../../lib/messages.js";
import { isComposing } from "../../lib/shortcuts.js";
import { Button } from "../../ui/button.js";
import { useDocValue } from "./editorValue.js";
import type { OpenChapter } from "./openChapter.js";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** 방금 만든 챕터다. 원고가 제목 칸에 초점을 둔다. */
    focusTitle?: boolean;
  }
}

interface ChapterTitleProps {
  chapterId: Id<"chapters">;
  /** 서버의 제목. */
  title: string;
  /** 본문을 받기 전에는 `null` 이다. 그때와 멈춰 둔 동안에는 고칠 수 없다. */
  chapter: OpenChapter | null;
}

/** 챕터 제목 칸(docs/SCREENS.md §9.2). */
export function ChapterTitle({ chapterId, title: savedTitle, chapter }: ChapterTitleProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const errorId = useId();
  const title = chapter?.session().titleDraft ?? savedTitle;
  const isLocked = chapter === null || chapter.isPaused();
  const rejection = chapter?.title.rejection() ?? null;
  const editor = chapter?.session().editor ?? null;
  useFocusWhenMade(inputRef, chapterId);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !isComposing(event)) {
      event.preventDefault();
      editor?.commands.focus("start");
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <input
        aria-describedby={rejection === null ? hintId : `${errorId} ${hintId}`}
        aria-invalid={rejection !== null}
        aria-label="챕터 제목"
        className="w-full rounded-row bg-bg font-semibold text-chapter-title text-text placeholder:text-muted"
        onBlur={chapter?.title.hurry}
        onChange={(event) => chapter?.title.change(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="제목 없음"
        readOnly={isLocked}
        ref={inputRef}
        value={title}
      />
      <div className="flex min-h-8 flex-wrap items-center gap-x-2 text-muted text-status">
        <p id={hintId}>목차에 나오는 제목입니다</p>
        {editor !== null && !isLocked && title.trim() !== "" && (
          <PutInBody editor={editor} title={title} />
        )}
      </div>
      {rejection !== null && (
        <p className="text-danger text-status" id={errorId} role="alert">
          {codeMessage(rejection.code, { field: "title" })}
        </p>
      )}
    </div>
  );
}

/** 새로고침이나 뒤로 가기로 다시 열었을 때 초점을 또 가져오지 않게 한 번 쓰고 지운다. */
function useFocusWhenMade(
  inputRef: { current: HTMLInputElement | null },
  chapterId: Id<"chapters">,
): void {
  // 주소가 화면보다 먼저 바뀐다. 곧 사라질 앞 챕터의 칸이 초점을 써 버리지 않게 한다.
  const isMade = useLocation({
    select: ({ state, pathname }) => state.focusTitle === true && pathname.endsWith(chapterId),
  });
  const navigate = useNavigate();
  useEffect(() => {
    if (isMade) {
      inputRef.current?.focus();
      void navigate({
        to: ".",
        search: true,
        replace: true,
        state: ({ focusTitle: _, ...rest }) => rest,
      });
    }
  }, [isMade, inputRef, navigate]);
}

/** 제목 칸의 글은 책의 본문에 나오지 않는다. 본문이 제목으로 시작하지 않을 때만 보인다. */
function PutInBody({ editor, title }: { editor: Editor; title: string }) {
  const startsWithHeading = useDocValue(editor, (doc) => doc.firstChild?.type.name === "heading");
  if (startsWithHeading === true) {
    return null;
  }
  const put = () => {
    editor
      .chain()
      .insertContentAt(0, {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: title }],
      })
      // 누른 버튼이 없어지므로 초점을 원고로 옮긴다.
      .focus("start")
      .run();
  };
  return (
    <Button onClick={put} variant="quiet">
      본문 맨 앞에도 넣기
    </Button>
  );
}
