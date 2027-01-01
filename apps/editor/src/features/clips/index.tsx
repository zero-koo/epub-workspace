import { api } from "@epub/backend/convex/_generated/api.js";
import type { Editor } from "@tiptap/core";
import { type ConvexReactClient, useConvex } from "convex/react";
import { Plus } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import type { PanelProps } from "../../contracts.js";
import { isOnline } from "../../lib/connection.js";
import { useLiveQuery } from "../../lib/liveQuery.js";
import { errorCode, errorMessage } from "../../lib/messages.js";
import { particleAfter } from "../../lib/particle.js";
import { ConfirmDialog } from "../../ui/dialog.js";
import { TextField } from "../../ui/field.js";
import { Failure, Loading, Skeleton } from "../../ui/states.js";
import { SidePanel } from "../find/sidePanel.js";
import { CharacterGrid } from "./characterGrid.js";
import { type Clip, matching, readClip, type StoredClip } from "./clip.js";
import { ClipCard } from "./clipCard.js";
import { type ClipDraft, draftOf } from "./draft.js";
import { insertCharacter, insertClip } from "./insert.js";
import { NameDialog } from "./nameDialog.js";

const NOTHING_SELECTED = "원고에서 상용구로 쓸 글을 먼저 골라 주세요.";
const NO_TEXT = "고른 것에 글이 없습니다. 이미지는 상용구에 담지 않습니다.";
const UNSAVABLE = "고른 글은 상용구로 저장할 수 없습니다. 다른 글을 골라 주세요.";
const OFFLINE = "서버와 이어지지 않아 상용구를 바꿀 수 없습니다. 이어진 뒤에 다시 시도해 주세요.";
const GONE = "이미 지운 상용구입니다.";
const READ_ONLY = "지금은 원고를 고칠 수 없습니다. 원고 위의 안내를 먼저 봐 주세요.";

/** 상용구를 바꾸는 창. */
type Task =
  | { kind: "create"; draft: ClipDraft }
  | { kind: "rename"; clip: StoredClip }
  | { kind: "replace"; clip: StoredClip; draft: ClipDraft }
  | { kind: "remove"; clip: StoredClip };

export interface ClipsProps extends PanelProps {
  /** 열려 있는 챕터가 없으면 `null` 이다. */
  editor: Editor | null;
}

/** 상용구와 특수문자(docs/SCREENS.md §9.10). */
export function Clips({ open, editor, onClose }: ClipsProps) {
  const convex = useConvex();
  /** 창이 닫히는 동안에도 남아 있다. */
  const [task, setTask] = useState<Task | null>(null);
  const [isTaskOpen, setIsTaskOpen] = useState(false);
  /** 하지 못한 까닭. 다음 일을 하면 사라진다. */
  const [refusal, setRefusal] = useState<string | null>(null);
  if (!open && refusal !== null) {
    setRefusal(null);
  }

  const start = (next: Task) => {
    const isReachable = isOnline(convex);
    setRefusal(isReachable ? null : OFFLINE);
    if (isReachable) {
      setTask(next);
      setIsTaskOpen(true);
    }
  };
  const startWithText = (next: (draft: ClipDraft) => Task) => {
    const selected = readSelection(editor);
    if (selected.kind === "refused") {
      setRefusal(selected.reason);
    } else {
      start(next(selected.draft));
    }
  };
  const insert = (run: (editor: Editor) => void) => {
    setRefusal(editor?.isEditable === false ? READ_ONLY : null);
    if (editor?.isEditable) {
      run(editor);
    }
  };

  return (
    <>
      <SidePanel
        onClose={onClose}
        onFocusManuscript={() => editor?.commands.focus(null, { scrollIntoView: false })}
        open={open}
        title="상용구"
      >
        <Contents
          isReady={editor !== null}
          onCreate={() => startWithText((draft) => ({ kind: "create", draft }))}
          onInsert={insert}
          onReplace={(clip) => startWithText((draft) => ({ kind: "replace", clip, draft }))}
          onTask={start}
          refusal={refusal}
        />
      </SidePanel>
      {task !== null && (
        <TaskDialog
          onClose={() => setIsTaskOpen(false)}
          onRefuse={setRefusal}
          open={isTaskOpen}
          task={task}
        />
      )}
    </>
  );
}

type Selected = { kind: "ready"; draft: ClipDraft } | { kind: "refused"; reason: string };

/** 고른 글을 읽는다. */
function readSelection(editor: Editor | null): Selected {
  if (editor === null || editor.state.selection.empty) {
    return { kind: "refused", reason: NOTHING_SELECTED };
  }
  try {
    const draft = draftOf(editor.state);
    return draft === null ? { kind: "refused", reason: NO_TEXT } : { kind: "ready", draft };
  } catch {
    return { kind: "refused", reason: UNSAVABLE };
  }
}

/** 상용구를 바꾼다. 바꾸지 못했으면 그 까닭을 준다. */
async function change(
  convex: ConvexReactClient,
  send: () => Promise<unknown>,
): Promise<string | null> {
  // 끊긴 채 보내면 Convex 가 쌓아 두었다가, 작가가 잊은 뒤에 바꾼다. 창을 연 뒤에 끊겼을 수도 있다.
  if (!isOnline(convex)) {
    return OFFLINE;
  }
  try {
    await send();
    return null;
  } catch (error) {
    return errorCode(error) === "not-found" ? GONE : errorMessage(error);
  }
}

interface ContentsProps {
  /** 본문이 열렸다. */
  isReady: boolean;
  refusal: string | null;
  onInsert: (run: (editor: Editor) => void) => void;
  onCreate: () => void;
  onReplace: (clip: StoredClip) => void;
  onTask: (task: Task) => void;
}

function Contents({ isReady, refusal, onInsert, onCreate, onReplace, onTask }: ContentsProps) {
  const [query, setQuery] = useState("");
  const charactersId = useId();
  const charactersRef = useRef<HTMLElement>(null);
  return (
    <>
      <TextField
        autoComplete="off"
        isLabelHidden={true}
        label="상용구 찾기"
        onChange={setQuery}
        placeholder="상용구 찾기"
        value={query}
      />
      {refusal !== null && (
        // 목록이 길어 아래에서 눌러도 보이게 붙어 있다.
        <p
          className="sticky top-2 z-10 rounded-control border border-danger bg-danger-bg p-3 text-danger text-status"
          role="alert"
        >
          {refusal}
        </p>
      )}
      <ClipList
        isReady={isReady}
        onInsert={onInsert}
        onReplace={onReplace}
        onTask={onTask}
        query={query}
      />
      <button
        className="flex min-h-8 items-center gap-1 self-start rounded-control text-left font-medium text-primary hover:underline"
        onClick={onCreate}
        onMouseDown={(event) => event.preventDefault()}
        type="button"
      >
        <Plus aria-hidden={true} className="shrink-0" size={16} />
        고른 글을 상용구로 저장
      </button>
      <section aria-labelledby={charactersId} className="flex flex-col gap-2" ref={charactersRef}>
        <h3 className="font-medium" id={charactersId}>
          특수문자
        </h3>
        <CharacterGrid
          isDisabled={!isReady}
          labelledBy={charactersId}
          onInsert={(character) =>
            onInsert((editor) => insertCharacter(editor, character, charactersRef.current))
          }
        />
      </section>
      <p className="text-muted text-status">
        {isReady ? "누르면 커서 자리에 들어갑니다" : "본문이 열리면 넣을 수 있습니다"}
      </p>
    </>
  );
}

interface ClipListProps
  extends Pick<ContentsProps, "isReady" | "onInsert" | "onReplace" | "onTask"> {
  query: string;
}

function ClipList({ query, isReady, onInsert, onReplace, onTask }: ClipListProps) {
  const { value, error, retry } = useLiveQuery(api.clips.list, {});
  const clips = useMemo(() => value?.map(readClip), [value]);
  if (clips === undefined) {
    return error === null ? (
      <Loading label="상용구를 불러오는 중">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      </Loading>
    ) : (
      <Failure message="상용구를 불러오지 못했습니다." onRetry={retry} />
    );
  }
  if (clips.length === 0) {
    return (
      <p className="text-muted">
        저장한 상용구가 없습니다. 자주 쓰는 글을 저장하면 모든 책에서 쓸 수 있습니다.
      </p>
    );
  }
  const found = matching(clips, query);
  if (found.length === 0) {
    return <p className="text-muted">찾는 상용구가 없습니다.</p>;
  }
  const insert = ({ body }: Clip) => {
    if (body.kind === "ready") {
      onInsert((editor) => insertClip(editor, body.doc));
    }
  };
  return (
    <ul className="flex flex-col gap-2">
      {found.map((clip) => (
        <ClipCard
          clip={clip}
          isDisabled={!isReady}
          key={clip.stored._id}
          onInsert={() => insert(clip)}
          onRemove={() => onTask({ kind: "remove", clip: clip.stored })}
          onRename={() => onTask({ kind: "rename", clip: clip.stored })}
          onReplace={() => onReplace(clip.stored)}
        />
      ))}
    </ul>
  );
}

interface TaskDialogProps {
  task: Task;
  open: boolean;
  onClose: () => void;
  /** 적은 것이 없는 창은 닫고 여기로 알린다. */
  onRefuse: (reason: string | null) => void;
}

function TaskDialog({ task, open, onClose, onRefuse }: TaskDialogProps) {
  const convex = useConvex();
  const window = { open, onClose };
  switch (task.kind) {
    case "create":
      return (
        <NameDialog
          {...window}
          name=""
          onSubmit={(name) =>
            change(convex, () => convex.mutation(api.clips.create, { name, doc: task.draft.doc }))
          }
          submitLabel="저장"
          title="상용구로 저장"
        >
          {notesOf(task.draft).map((note) => (
            <p className="text-muted text-status" key={note}>
              {note}
            </p>
          ))}
        </NameDialog>
      );
    case "rename":
      return (
        <NameDialog
          {...window}
          name={task.clip.name}
          onSubmit={(name) =>
            change(convex, () => convex.mutation(api.clips.save, { clipId: task.clip._id, name }))
          }
          submitLabel="이름 바꾸기"
          title="이름 바꾸기"
        />
      );
    case "replace":
      return (
        <ConfirmDialog
          {...window}
          confirmLabel="글 바꾸기"
          description={["앞의 글은 되살릴 수 없습니다.", ...notesOf(task.draft)].join(" ")}
          onConfirm={async () => {
            const { doc } = task.draft;
            onRefuse(
              await change(convex, () =>
                convex.mutation(api.clips.save, { clipId: task.clip._id, doc }),
              ),
            );
          }}
          title={`${quoted(task.clip.name)} 지금 고른 글로 바꿀까요?`}
        />
      );
    case "remove":
      return (
        <ConfirmDialog
          {...window}
          confirmLabel="상용구 지우기"
          description="모든 책에서 없어지고 되살릴 수 없습니다. 이미 원고에 넣은 글은 그대로 있습니다."
          onConfirm={async () => {
            onRefuse(
              await change(convex, () =>
                convex.mutation(api.clips.remove, { clipId: task.clip._id }),
              ),
            );
          }}
          title={`${quoted(task.clip.name)} 지울까요?`}
        />
      );
  }
}

const quoted = (name: string): string => `「${name}」${particleAfter(name, "을", "를")}`;

/** 고른 글과 다르게 저장하는 것. */
const notesOf = ({ images, footnotes }: ClipDraft): string[] => [
  ...(images > 0
    ? [`이미지 ${images}장은 빼고 저장합니다. 이미지는 책마다 따로라 다른 책에 넣을 수 없습니다.`]
    : []),
  ...(footnotes > 0
    ? [`각주 ${footnotes}개도 함께 저장합니다. 넣을 때마다 새 각주가 됩니다.`]
    : []),
];
