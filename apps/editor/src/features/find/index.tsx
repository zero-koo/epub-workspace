import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { useEditorState } from "@tiptap/react";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { BookSession, PanelProps } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { useLiveQuery } from "../../lib/liveQuery.js";
import { isComposing, shortcutLabel, useShortcuts } from "../../lib/shortcuts.js";
import { Button } from "../../ui/button.js";
import { NotedField } from "../../ui/field.js";
import { notify } from "../../ui/notices.js";
import { Segments } from "../../ui/segments.js";
import type { BookBodies } from "../writing/bookBodies.js";
import { type BookSearch, type FoundChapter, useBookSearch } from "./bookSearch.js";
import { createPicker, type Excluded, NONE_EXCLUDED, toggled } from "./choice.js";
import {
  clearSearch,
  type Found,
  foundOf,
  goTo,
  searchFor,
  showCurrent,
  stepTo,
} from "./extensions.js";
import { noticeOf, Outcome } from "./outcome.js";
import { type Place, queryFrom } from "./places.js";
import { replaceInEditor } from "./replace.js";
import { Places, type PlacesProps, Titles } from "./results.js";
import type { Replacement } from "./rewrite.js";
import { PanelFooter, SidePanel } from "./sidePanel.js";
import { InBook, InChapter } from "./status.js";
import { withTitle } from "./titles.js";
import { type Rewriter, useRewrite } from "./useRewrite.js";

type ChapterId = Id<"chapters">;
type Scope = "chapter" | "book";

const SCOPES = [
  { value: "chapter", label: "이 챕터" },
  { value: "book", label: "책 전체" },
] as const;
const HINTS: Record<Scope, string> = {
  chapter: "지금 챕터의 본문과 모든 챕터의 제목에서 찾습니다",
  book: "모든 챕터의 본문과 제목에서 찾습니다",
};

export interface FindProps extends PanelProps {
  book: BookSession;
  bodies: BookBodies;
  /** 닫은 사이에 끝난 일의 결과를 보려고 연다. */
  onOpen: () => void;
}

/** 찾기와 바꾸기(docs/SCREENS.md §9.8). */
export function Find({ open, book, bodies, onClose, onOpen }: FindProps) {
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);
  const rewriter = useRewrite(book, bodies, (ended) => {
    if (!isHere.current) {
      notify(noticeOf(ended));
    } else if (!open) {
      notify(noticeOf(ended), { label: "보기", run: onOpen });
    }
  });
  const editor = book.current?.editor ?? null;
  return (
    <SidePanel
      onClose={onClose}
      onFocusManuscript={() => editor?.commands.focus(null, { scrollIntoView: false })}
      open={open}
      title="찾기와 바꾸기"
    >
      <Search bodies={bodies} book={book} editor={editor} rewriter={rewriter} />
    </SidePanel>
  );
}

interface SearchProps {
  book: BookSession;
  bodies: BookBodies;
  /** 열려 있는 챕터가 없으면 `null` 이다. */
  editor: Editor | null;
  rewriter: Rewriter;
}

function Search({ book, bodies, editor, rewriter }: SearchProps) {
  const { projectId, current } = book;
  const navigate = useNavigate();
  const { value: chapters } = useLiveQuery(api.chapters.list, { projectId });
  const [query, setQuery] = useState("");
  /** `null` 이면 찾기만 한다. 비어 있으면 찾은 말을 지운다. */
  const [replacement, setReplacement] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>("chapter");
  const [excluded, setExcluded] = useState<Excluded>(NONE_EXCLUDED);
  const [replaced, setReplaced] = useState<Replaced | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  /** 목록에서 고른 다른 챕터의 자리. 그 챕터가 열리면 간다. */
  const going = useRef<{ chapterId: ChapterId; from: number } | null>(null);
  const found = useEditorState({
    editor,
    // 받은 `editor` 는 다음에 글이 바뀔 때까지 앞 챕터의 것일 수 있다.
    selector: () => (editor === null ? null : foundOf(editor)),
    equalityFn: Object.is,
  });
  const openId = current?.chapterId;
  const open = useMemo(
    () =>
      openId === undefined || found === null ? null : { chapterId: openId, result: found.matches },
    [openId, found],
  );
  const folded = queryFrom(query);
  const isSearching = folded !== "";
  const inBook = useBookSearch({
    ...{ store: bodies, book, chapters, open },
    query: folded,
    isOn: scope === "book",
  });

  // 챕터를 바꾸면 새 원고에서도 찾는다. 고른 자리가 있으면 그리로 가고, 없으면 보던 자리를 옮기지 않는다.
  const searchAgain = useEffectEvent((opened: Editor) => {
    searchFor(opened, query);
    if (going.current !== null && going.current.chapterId === openId) {
      goTo(opened, going.current.from);
    }
    going.current = null;
  });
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

  // 누른 버튼이 사라지므로 결과로 초점을 옮긴다.
  const isRunning = rewriter.state.kind === "running";
  useLayoutEffect(() => {
    if (isRunning || replaced !== null) {
      outcomeRef.current?.focus();
    }
  }, [isRunning, replaced]);
  // 「멈추기」에 초점을 둔 채 끝나면 버튼과 함께 초점도 사라진다.
  const hasEnded = rewriter.state.kind === "ended";
  useLayoutEffect(() => {
    if (hasEnded && document.activeElement === document.body) {
      outcomeRef.current?.focus();
    }
  }, [hasEnded]);

  const step = (by: 1 | -1) => {
    if (editor !== null) {
      stepTo(editor, by);
    }
  };
  /** 찾거나 바꿀 것이 달라지면 앞의 결과를 치운다. */
  const startOver = () => {
    setReplaced(null);
    rewriter.dismiss();
  };
  const go = (chapterId: ChapterId, { from }: Place) => {
    if (editor !== null && chapterId === openId) {
      goTo(editor, from);
    } else {
      going.current = { chapterId, from };
      void navigate({
        to: "/books/$projectId/chapters/$chapterId",
        params: { projectId, chapterId },
      });
    }
  };

  const inChapter: FoundChapter[] =
    open === null
      ? []
      : [{ chapterId: open.chapterId, title: "", places: open.result, body: null }];
  const shown = scope === "book" ? inBook.found : inChapter;
  const count = countIn(shown);
  const replace = (picked: readonly Replacement[]) => {
    startOver();
    if (scope === "book") {
      rewriter.replace(picked, replacement ?? "");
    } else if (editor !== null) {
      // 읽기만 하는 원고는 누르는 사이에도 생긴다.
      if (editor.isEditable) {
        replaceInEditor(editor, picked[0]?.places ?? [], replacement ?? "");
        setReplaced({ kind: "changed", count: countIn(picked), doc: editor.state.doc });
      } else {
        setReplaced({ kind: "locked" });
      }
    }
  };

  const isCounted = isSearching && (scope === "book" ? inBook.isDone : found !== null);
  const titled = withTitle(chapters ?? [], query);
  return (
    <>
      <Segments
        disabled={isRunning}
        label="찾을 곳"
        onChange={(next) => {
          setScope(next);
          startOver();
        }}
        options={SCOPES}
        value={scope}
      />
      <div className="flex flex-col gap-2">
        <NotedField
          disabled={isRunning}
          label="찾는 말"
          note={<span role="status">{isCounted ? `${formatCount(count)}곳` : null}</span>}
          onChange={(next) => {
            setQuery(next);
            setExcluded(NONE_EXCLUDED);
            startOver();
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
          placeholder="찾는 말"
          ref={inputRef}
          value={query}
        />
        <NotedField
          disabled={isRunning}
          label="바꿀 말"
          note={<span aria-hidden={true}>바꿀 말</span>}
          onChange={(next) => {
            setReplacement(next);
            startOver();
          }}
          onFocus={() => setReplacement((now) => now ?? "")}
          value={replacement ?? ""}
        />
      </div>
      <section
        aria-label="바꾼 결과"
        className="flex flex-col gap-2 outline-none empty:hidden"
        ref={outcomeRef}
        tabIndex={-1}
      >
        {replaced !== null && editor !== null && (
          <ReplacedHere editor={editor} key={openId} replaced={replaced} />
        )}
        <Outcome
          projectId={projectId}
          rewriter={rewriter}
          titles={new Map(chapters?.map(({ _id, title }) => [_id, title]))}
        />
      </section>
      {!isSearching && <p className="text-muted text-status">{HINTS[scope]}</p>}
      {isSearching && !isRunning && (
        <Results
          excluded={excluded}
          found={found}
          inBook={scope === "book" ? inBook : null}
          key={`${scope} ${folded}`}
          onGo={go}
          onReplace={replace}
          onStep={step}
          onToggle={(chapterId, toggle) => setExcluded(toggled(excluded, chapterId, toggle))}
          replacement={replacement}
          shown={shown}
          titles={
            titled.length > 0 && (
              <Titles chapters={titled} isReplacing={replacement !== null} projectId={projectId} />
            )
          }
        />
      )}
    </>
  );
}

const countIn = (chapters: readonly { places: readonly Place[] }[]): number =>
  chapters.reduce((sum, { places }) => sum + places.length, 0);

interface ResultsProps {
  /** 열려 있는 원고에서 찾은 것. */
  found: Found | null;
  /** 이 챕터에서만 찾으면 `null` 이다. */
  inBook: BookSearch | null;
  shown: readonly FoundChapter[];
  /** 제목에서 찾은 챕터. */
  titles: ReactNode;
  replacement: string | null;
  excluded: Excluded;
  onToggle: PlacesProps["onToggle"];
  onGo: PlacesProps["onGo"];
  onStep: (by: 1 | -1) => void;
  onReplace: (picked: readonly Replacement[]) => void;
}

function Results({
  found,
  inBook,
  shown,
  titles,
  replacement,
  excluded,
  onToggle,
  onGo,
  onStep,
  onReplace,
}: ResultsProps) {
  const pick = useMemo(() => createPicker(replacement ?? "", excluded), [replacement, excluded]);
  const count = countIn(shown);
  const picked =
    replacement === null
      ? []
      : shown
          .map(({ chapterId, body, places }) => ({
            ...{ chapterId, body },
            places: pick(chapterId, places),
          }))
          .filter(({ places }) => places.length > 0);
  const pickedCount = countIn(picked);
  return (
    <>
      {titles}
      {inBook === null ? (
        <InChapter found={found} onStep={onStep} />
      ) : (
        <InBook count={count} search={inBook} />
      )}
      <Places
        chapters={shown}
        current={found?.matches[found.current]}
        excluded={excluded}
        isGrouped={inBook !== null}
        onGo={onGo}
        onToggle={onToggle}
        replacement={replacement}
      />
      {replacement !== null && count > 0 && (
        <PanelFooter>
          <p className="text-muted text-status">
            {count > pickedCount && `${formatCount(count - pickedCount)}곳은 그대로 둡니다`}
          </p>
          <Button
            disabled={inBook?.isDone === false || pickedCount === 0}
            onClick={() => onReplace(picked)}
            variant="primary"
          >
            {`${formatCount(pickedCount)}곳 ${replacement === "" ? "지우기" : "바꾸기"}`}
          </Button>
        </PanelFooter>
      )}
    </>
  );
}

/** 열린 챕터에서 바꾼 것. `doc` 은 바꾼 직후의 글이다. */
type Replaced =
  | { kind: "changed"; count: number; doc: Node }
  /** 원고가 읽기만 하는 중이라 바꾸지 못했다. */
  | { kind: "locked" };

function ReplacedHere({ editor, replaced }: { editor: Editor; replaced: Replaced }) {
  // 그 뒤에 글을 고쳤으면 되돌리기가 그것부터 되돌린다.
  const isLatest = useEditorState({
    editor,
    selector: () => replaced.kind === "changed" && editor.state.doc === replaced.doc,
  });
  if (replaced.kind === "locked") {
    return <p role="status">원고 위의 물음에 먼저 답해 주세요. 바꾼 곳이 없습니다.</p>;
  }
  return (
    <>
      <p
        className="font-medium"
        role="status"
      >{`${formatCount(replaced.count)}곳을 바꿨습니다.`}</p>
      {isLatest && (
        <>
          <p className="text-muted text-status">{`원고에서 ${shortcutLabel("Z")}를 눌러도 한 번에 돌아옵니다.`}</p>
          <div>
            <Button onClick={() => editor.chain().undo().focus().run()}>되돌리기</Button>
          </div>
        </>
      )}
    </>
  );
}
