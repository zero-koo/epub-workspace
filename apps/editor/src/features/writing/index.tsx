import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { BASIC_STYLE } from "@epub/epub/book-style";
import { CatchBoundary, type ErrorComponentProps, useRouter } from "@tanstack/react-router";
import { useConvex, useConvexAuth } from "convex/react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useLiveQuery, valueOrThrow } from "../../lib/liveQuery.js";
import { errorCode } from "../../lib/messages.js";
import { MANUSCRIPT_FONT, rememberChapter, useSetting } from "../../lib/settings.js";
import { ShortcutsDialog } from "../../ui/shortcutsDialog.js";
import { useBookColor } from "../bookColor/index.js";
import { BookInfo } from "../bookInfo/index.js";
import { BookStyleSettings } from "../bookStyle/index.js";
import { ChapterList } from "../chapters/index.js";
import { Clips } from "../clips/index.js";
import { Exporting } from "../exporting/index.js";
import { ExportingMark } from "../exporting/mark.js";
import { Find } from "../find/index.js";
import { History, KeepVersion } from "../history/index.js";
import { Images } from "../images/index.js";
import { Recovery } from "../recovery/index.js";
import { Stats } from "../stats/index.js";
import { type BookBodies, createBookBodies } from "./bookBodies.js";
import { charactersOf, useDocValue } from "./editorValue.js";
import { WritingFrame } from "./frame.js";
import { LivePreview } from "./livePreview.js";
import { Manuscript } from "./manuscript.js";
import { NewerEditor } from "./newerEditor.js";
import { NoChapters } from "./noChapters.js";
import { useBookSession } from "./session.js";
import type { SidePanel, WritingWindow } from "./windows.js";

export interface WritingProps {
  projectId: Id<"projects">;
  /** 챕터가 하나도 없는 책이면 `null` 이다. */
  chapterId: Id<"chapters"> | null;
  /** 커서를 옮길 자리. 가져오기 경고의 `location` 이다(`"3.0.1"`). */
  at?: string | undefined;
}

/** 집필 화면(docs/SCREENS.md §9). */
export function Writing({ projectId, chapterId, at }: WritingProps) {
  const router = useRouter();
  const project = valueOrThrow(useLiveQuery(api.projects.get, { projectId }));
  const listing = useLiveQuery(api.chapters.list, { projectId });
  const { value: chapters } = listing;
  const [window, setWindow] = useState<WritingWindow | null>(null);
  const [side, setSide] = useState<SidePanel | null>(null);
  const { book, view, images, retry, hasLocalBackup } = useBookSession(
    projectId,
    chapterId,
    chapters,
    setWindow,
  );
  const { current } = book;
  const bodies = useBookBodies(projectId);
  const editor = current?.editor ?? null;
  const characters = useDocValue(editor, charactersOf);
  const closeWindow = () => setWindow(null);
  const closeSide = () => setSide(null);

  useBookColor(project);
  useManuscriptFont();
  useEffect(() => {
    if (chapterId !== null) {
      rememberChapter(projectId, chapterId);
    }
  }, [projectId, chapterId]);
  // 좁은 창의 서랍에서 챕터를 고르면 서랍을 닫는다. 이미 열린 챕터를 골라 주소가 그대로여도 온다.
  useEffect(() => router.subscribe("onBeforeNavigate", () => setWindow(null)), [router]);

  return (
    <>
      <WritingFrame
        book={project ?? null}
        chapters={
          <Beside>
            <ChapterList book={book} chapterId={chapterId} listing={listing} />
          </Beside>
        }
        characters={characters}
        exportingMark={<ExportingMark projectId={projectId} />}
        hasLocalBackup={hasLocalBackup}
        manuscript={
          chapterId === null ? (
            <NoChapters projectId={projectId} />
          ) : (
            <>
              <div className="mx-auto flex max-w-140 flex-col gap-4 px-6 pt-6 empty:hidden">
                <NewerEditor />
                <Beside>
                  <Recovery book={book} />
                </Beside>
              </div>
              <Manuscript
                at={at}
                chapterId={chapterId}
                key={chapterId}
                language={project?.language}
                onOpenImages={() => setWindow({ kind: "images" })}
                onRetry={retry}
                projectId={projectId}
                title={chapters?.find(({ _id }) => _id === chapterId)?.title ?? null}
                view={view}
              />
            </>
          )
        }
        onOpenHistory={() => {
          if (chapterId !== null) {
            book.openHistory(chapterId);
          }
        }}
        onSave={() => void current?.flush()}
        onSide={setSide}
        onWindow={setWindow}
        preview={
          current !== null && (
            <LivePreview
              images={images}
              language={project?.language ?? "ko"}
              session={current}
              style={project?.style ?? BASIC_STYLE}
            />
          )
        }
        side={side}
        sidePanels={
          <Beside>
            <Find
              bodies={bodies}
              book={book}
              onClose={closeSide}
              onOpen={() => setSide("find")}
              open={side === "find"}
            />
            <Clips editor={editor} onClose={closeSide} open={side === "clips"} />
            <Stats bodies={bodies} book={book} onClose={closeSide} open={side === "stats"} />
          </Beside>
        }
        status={current?.status ?? null}
        window={window}
      />
      <Beside>
        <BookInfo onClose={closeWindow} open={window?.kind === "bookInfo"} projectId={projectId} />
        {project !== undefined && (
          <BookStyleSettings
            images={images}
            onClose={closeWindow}
            open={window?.kind === "bookStyle"}
            project={project}
            session={current}
          />
        )}
        <Exporting
          book={book}
          isBehind={window !== null && window.kind !== "export"}
          onClose={closeWindow}
          open={window?.kind === "export"}
        />
        <Images
          editor={editor}
          onClose={closeWindow}
          open={window?.kind === "images"}
          projectId={projectId}
        />
        {chapterId !== null && (
          <>
            <History
              book={book}
              chapterId={window?.kind === "history" ? window.chapterId : chapterId}
              onClose={closeWindow}
              open={window?.kind === "history"}
            />
            <KeepVersion book={book} onClose={closeWindow} open={window?.kind === "keepVersion"} />
          </>
        )}
      </Beside>
      <ShortcutsDialog onClose={closeWindow} open={window?.kind === "shortcuts"} />
    </>
  );
}

/**
 * 원고 곁의 부품. 로그인이 풀리면 이들의 `useQuery` 가 오류를 던진다. 원고까지 사라지지 않게 그 부품만 비우고, 다시
 * 로그인하면 그린다(docs/SCREENS.md §4).
 */
function Beside({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useConvexAuth();
  return (
    <CatchBoundary errorComponent={SignedOutOnly} getResetKey={() => String(isAuthenticated)}>
      {children}
    </CatchBoundary>
  );
}

function SignedOutOnly({ error }: ErrorComponentProps) {
  if (errorCode(error) !== "unauthenticated") {
    throw error;
  }
  return null;
}

/** 책 전체의 글. 찾기나 통계가 처음 물을 때 읽고, 집필 화면을 떠나면 함께 사라진다. */
function useBookBodies(projectId: Id<"projects">): BookBodies {
  const convex = useConvex();
  return useMemo(
    () =>
      createBookBodies(
        async (after) => await convex.query(api.bookText.read, { projectId, after }),
      ),
    [convex, projectId],
  );
}

/** 명조를 고를 때만 글꼴 파일을 받는다(docs/SCREENS.md §2.4). */
function useManuscriptFont(): void {
  const [font] = useSetting(MANUSCRIPT_FONT);
  useEffect(() => {
    if (font === "serif") {
      // 새로 배포해 파일이 없으면 `NewerEditor` 가 알린다. 글은 기기의 글꼴로 보인다.
      import("@fontsource-variable/noto-serif-kr/index.css").catch(() => undefined);
    }
  }, [font]);
}
