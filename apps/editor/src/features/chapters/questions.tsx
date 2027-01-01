import type { Part } from "@epub/backend/convex/lib/outline.js";
import type { ChapterActions } from "./actions.js";
import type { Chapter } from "./chapter.js";
import { RemoveDialog, RenameDialog } from "./dialogs.js";

export type Question =
  | { kind: "rename" | "remove"; chapter: Chapter }
  | { kind: "renamePart"; part: Pick<Part, "partId" | "title"> };

/** 묻는 창. 닫히는 동안에도 이름이 보이도록 `isOpen` 만 끈다. */
export type Asking = Question & { isOpen: boolean };

interface QuestionsProps {
  asking: Asking;
  onClose: () => void;
  actions: ChapterActions;
}

export function Questions({ asking, onClose, actions }: QuestionsProps) {
  const { kind, isOpen } = asking;
  if (kind === "renamePart") {
    const { partId, title } = asking.part;
    return (
      <RenameDialog
        key={partId}
        label="부 이름"
        name={title}
        onClose={onClose}
        onRename={(next) => actions.renamePart(partId, next)}
        open={isOpen}
      />
    );
  }
  const { chapter } = asking;
  return (
    <>
      <RenameDialog
        key={chapter._id}
        label="챕터 제목"
        name={chapter.title}
        onClose={onClose}
        onRename={(title) => actions.rename(chapter, title)}
        open={isOpen && kind === "rename"}
      />
      <RemoveDialog
        chapter={chapter}
        onClose={onClose}
        onRemove={() => actions.remove(chapter)}
        open={isOpen && kind === "remove"}
      />
    </>
  );
}
