import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ChapterDoc } from "@epub/chapter";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { MANUSCRIPT_FONT, rememberChapter, useSetting } from "../../lib/settings.js";
import { ShortcutsDialog } from "../../ui/shortcutsDialog.js";
import { BookInfo } from "../bookInfo/index.js";
import { ChapterList } from "../chapters/index.js";
import { Exporting } from "../exporting/index.js";
import { Find } from "../find/index.js";
import { History, KeepVersion } from "../history/index.js";
import { Images } from "../images/index.js";
import { Preview } from "../preview/index.js";
import { Recovery } from "../recovery/index.js";
import { Stats } from "../stats/index.js";
import { WritingFrame } from "./frame.js";
import { useKeptQuery } from "./keptQuery.js";
import { Manuscript } from "./manuscript.js";
import { NoChapters } from "./noChapters.js";
import { useBookSession } from "./session.js";
import type { SidePanel, WritingWindow } from "./windows.js";

const EMPTY_DOC: ChapterDoc = { type: "doc", content: [{ type: "paragraph" }] };
const NO_IMAGES: ReadonlyMap<string, string> = new Map();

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
  const project = useKeptQuery(api.projects.get, { projectId });
  const [window, setWindow] = useState<WritingWindow | null>(null);
  const [side, setSide] = useState<SidePanel | null>(null);
  const { book, hasLocalBackup } = useBookSession(projectId, setWindow);
  const { current } = book;
  const editor = current?.editor ?? null;
  const closeWindow = () => setWindow(null);
  const closeSide = () => setSide(null);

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
        chapters={chapterId !== null && <ChapterList book={book} chapterId={chapterId} />}
        characters={null}
        hasLocalBackup={hasLocalBackup}
        manuscript={
          chapterId === null ? (
            <NoChapters projectId={projectId} />
          ) : (
            <>
              <Recovery book={book} />
              <Manuscript at={at} book={book} chapterId={chapterId} />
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
          <Preview
            chapterId={chapterId ?? ""}
            doc={EMPTY_DOC}
            imageUrls={NO_IMAGES}
            language={project?.language ?? "ko"}
            onImageError={() => undefined}
            title={null}
          />
        }
        side={side}
        sidePanels={
          <>
            <Find
              editor={editor}
              onClose={closeSide}
              open={side === "find"}
              projectId={projectId}
            />
            <Stats
              editor={editor}
              onClose={closeSide}
              open={side === "stats"}
              projectId={projectId}
            />
          </>
        }
        status={current?.status ?? null}
        window={window}
      />
      <BookInfo onClose={closeWindow} open={window?.kind === "bookInfo"} projectId={projectId} />
      <Exporting book={book} onClose={closeWindow} open={window?.kind === "export"} />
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
      <ShortcutsDialog onClose={closeWindow} open={window?.kind === "shortcuts"} />
    </>
  );
}

/** 명조를 고를 때만 글꼴 파일을 받는다(docs/SCREENS.md §2.4). */
function useManuscriptFont(): void {
  const [font] = useSetting(MANUSCRIPT_FONT);
  useEffect(() => {
    if (font === "serif") {
      // 받지 못하면 기기의 명조로 보인다.
      import("@fontsource-variable/noto-serif-kr/index.css").catch(() => undefined);
    }
  }, [font]);
}
