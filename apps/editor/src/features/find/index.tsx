import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { Link, useParams } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { PanelProps } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { isComposing, useShortcuts } from "../../lib/shortcuts.js";
import { IconButton } from "../../ui/button.js";
import { TextField } from "../../ui/field.js";
import { Loading, Skeleton } from "../../ui/states.js";
import { useLiveQuery } from "../exporting/liveQuery.js";
import { clearSearch, type Found, foundOf, searchFor, showCurrent, stepTo } from "./extensions.js";
import { SidePanel } from "./sidePanel.js";
import { withTitle } from "./titles.js";

const MAX_TITLES = 50;
const NOT_FOUND = <p className="text-muted">찾는 말이 없습니다.</p>;

export interface FindProps extends PanelProps {
  /** 열려 있는 챕터가 없으면 `null` 이다. */
  editor: Editor | null;
  projectId: Id<"projects">;
}

/** 찾기(docs/SCREENS.md §9.8). */
export function Find({ open, editor, projectId, onClose }: FindProps) {
  return (
    <SidePanel
      onClose={onClose}
      onFocusManuscript={() => editor?.commands.focus(null, { scrollIntoView: false })}
      open={open}
      title="찾기"
    >
      <Search editor={editor} projectId={projectId} />
    </SidePanel>
  );
}

function Search({ editor, projectId }: Pick<FindProps, "editor" | "projectId">) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const found = useEditorState({
    editor,
    // 받은 `editor` 는 다음에 글이 바뀔 때까지 앞 챕터의 것일 수 있다.
    selector: () => (editor === null ? null : foundOf(editor)),
    equalityFn: Object.is,
  });

  // 챕터를 바꾸면 새 원고에서도 찾는다. 보던 자리는 옮기지 않는다.
  const searchAgain = useEffectEvent((opened: Editor) => searchFor(opened, query));
  useEffect(() => {
    if (editor !== null) {
      searchAgain(editor);
      return () => clearSearch(editor);
    }
  }, [editor]);

  useShortcuts({
    f: () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    },
  });

  const step = (by: 1 | -1) => {
    if (editor !== null) {
      stepTo(editor, by);
    }
  };

  return (
    <>
      <TextField
        autoComplete="off"
        label="찾는 말"
        onChange={(next) => {
          setQuery(next);
          if (editor !== null) {
            searchFor(editor, next);
            showCurrent(editor);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !isComposing(event)) {
            event.preventDefault();
            step(event.shiftKey ? -1 : 1);
          }
        }}
        ref={inputRef}
        value={query}
      />
      {query.trim() !== "" && (
        <>
          <Group title="이 챕터">
            {found === null ? (
              <p className="text-muted">본문이 열리면 찾습니다.</p>
            ) : (
              <InChapter found={found} onStep={step} />
            )}
          </Group>
          <Group title="챕터 제목">
            <Titles projectId={projectId} query={query} />
          </Group>
        </>
      )}
      <p className="text-muted text-status">지금 챕터의 본문과 모든 챕터의 제목에서 찾습니다</p>
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 className="font-medium" id={id}>
        {title}
      </h3>
      {children}
    </section>
  );
}

function InChapter({
  found: { matches, current },
  onStep,
}: {
  found: Found;
  onStep: (by: 1 | -1) => void;
}) {
  const isEmpty = matches.length === 0;
  return (
    <div className="flex min-h-8 items-center gap-1">
      <div className="flex-1" role="status">
        {isEmpty ? NOT_FOUND : `${formatCount(current + 1)} / ${formatCount(matches.length)}`}
      </div>
      <IconButton disabled={isEmpty} icon={ChevronUp} label="이전" onClick={() => onStep(-1)} />
      <IconButton disabled={isEmpty} icon={ChevronDown} label="다음" onClick={() => onStep(1)} />
    </div>
  );
}

function Titles({ projectId, query }: { projectId: Id<"projects">; query: string }) {
  const { value: chapters } = useLiveQuery(api.chapters.list, { projectId });
  const { chapterId: openId } = useParams({ strict: false });
  if (chapters === undefined) {
    return (
      <Loading label="챕터 제목을 불러오는 중">
        <Skeleton className="h-8 w-full" />
      </Loading>
    );
  }
  const matches = withTitle(chapters, query);
  if (matches.length === 0) {
    return NOT_FOUND;
  }
  return (
    <>
      <ul className="-mx-2 flex flex-col">
        {matches.slice(0, MAX_TITLES).map(({ _id, title }) => (
          <li key={_id}>
            <Link
              aria-current={_id === openId ? "page" : undefined}
              className="flex min-h-8 items-center rounded-row px-2 py-1 hover:bg-selected aria-[current=page]:bg-selected aria-[current=page]:font-semibold"
              params={{ projectId, chapterId: _id }}
              to="/books/$projectId/chapters/$chapterId"
            >
              <span className="min-w-0 truncate">{title}</span>
            </Link>
          </li>
        ))}
      </ul>
      {matches.length > MAX_TITLES && (
        <p className="text-muted text-status">
          {`맞는 챕터 ${formatCount(matches.length)}개 가운데 ${MAX_TITLES}개입니다. 찾는 말을 더 적어 주세요.`}
        </p>
      )}
    </>
  );
}
