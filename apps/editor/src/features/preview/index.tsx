import type { ChapterDoc } from "@epub/chapter";
import type { BookStyle } from "@epub/epub/book-style";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  type ChapterView,
  type FrameMessage,
  isBlank,
  previewOrigin,
  type RenderMessage,
  toXhtml,
} from "./frame.js";
import { useScreenTheme } from "./useScreenTheme.js";

const REDRAW_DELAY_MS = 150;
const READY_TIMEOUT_MS = 5000;
/** 새로 받은 주소도 곧바로 죽었으면 받아도 소용없다. 주소는 15분 산다(ADR-0020). */
const IMAGE_RETRY_MS = 60_000;

export interface PreviewProps {
  /** 바뀌면 틀이 새 챕터를 맨 위에서 보인다. */
  chapterId: string;
  doc: ChapterDoc;
  /** 챕터 제목. 내보낸 책처럼 `<title>` 에만 들어가고 화면에는 나오지 않는다. */
  title: string | null;
  /** 책의 언어 태그. */
  language: string;
  /** 내보낸 책과 같은 CSS 가 되는 값. 바뀌면 바로 다시 그린다. */
  style: BookStyle;
  /** 에셋 id 마다 서명한 주소. 아직 받지 못한 것은 없다. */
  imageUrls: ReadonlyMap<string, string>;
  /** 그 에셋의 주소가 열리지 않는다. 프레임을 연 동안 같은 에셋은 1분에 한 번만 부른다. */
  onImageError: (assetId: string) => void;
  /** 틀 아래의 글. */
  note?: ReactNode;
}

/** 미리보기(docs/SCREENS.md §11). 부모를 채운다. */
export function Preview({ note, ...props }: PreviewProps) {
  const [attempt, setAttempt] = useState(0);
  return (
    <section
      aria-label="미리보기"
      className="flex h-full flex-col items-center justify-center gap-4 bg-preview p-6"
    >
      <Phone key={attempt} {...props} onRetry={() => setAttempt(attempt + 1)} />
      <p className="text-center text-muted text-status">
        {note ??
          (isBlank(props.doc)
            ? "아직 쓴 글이 없습니다."
            : "글꼴과 글자 크기는 읽는 앱에 따라 달라집니다")}
      </p>
    </section>
  );
}

function draw(frame: HTMLIFrameElement | null, chapter: ChapterView, theme: "light" | "dark") {
  const message: RenderMessage = {
    type: "render",
    chapterId: chapter.chapterId,
    xhtml: toXhtml(chapter),
    theme,
    style: chapter.style,
  };
  // 프레임의 출처가 `null` 이라 받는 곳을 적을 수 없다. CSP 의 `frame-src` 가 프레임을 우리 사이트에 묶어 둔다(ADR-0013).
  frame?.contentWindow?.postMessage(message, "*");
}

function Phone({
  onRetry,
  onImageError,
  ...chapter
}: Omit<PreviewProps, "note"> & { onRetry: () => void }) {
  const { chapterId, doc, title, language, style, imageUrls } = chapter;
  const frame = useRef<HTMLIFrameElement>(null);
  const reported = useRef(new Map<string, number>());
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const theme = useScreenTheme();

  const receive = useEffectEvent(({ source, data }: MessageEvent<FrameMessage>) => {
    if (source === null || source !== frame.current?.contentWindow) {
      return;
    }
    if (data.type === "ready") {
      draw(frame.current, chapter, theme);
      setState("ready");
      return;
    }
    for (const [assetId, url] of imageUrls) {
      const last = reported.current.get(assetId) ?? Number.NEGATIVE_INFINITY;
      if (url === data.src && Date.now() - last > IMAGE_RETRY_MS) {
        reported.current.set(assetId, Date.now());
        onImageError(assetId);
      }
    }
  });

  useEffect(() => {
    addEventListener("message", receive);
    return () => removeEventListener("message", receive);
  }, []);

  useEffect(() => {
    if (state !== "loading") {
      return;
    }
    const timer = setTimeout(() => setState("failed"), READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    if (state !== "ready") {
      return;
    }
    const timer = setTimeout(
      () => draw(frame.current, { chapterId, doc, title, language, style, imageUrls }, theme),
      REDRAW_DELAY_MS,
    );
    return () => clearTimeout(timer);
  }, [state, chapterId, doc, title, language, style, imageUrls, theme]);

  if (state === "failed") {
    return (
      <div className="flex min-h-0 w-[290px] max-w-full shrink basis-[590px] flex-col items-center justify-center gap-3 text-center">
        <p role="alert">미리보기를 열지 못했습니다. 글은 그대로입니다.</p>
        <button
          className="h-8 rounded-control border border-control bg-bg px-3"
          onClick={onRetry}
          type="button"
        >
          다시 시도
        </button>
      </div>
    );
  }
  return (
    <div
      aria-busy={state === "loading"}
      className="min-h-0 w-[290px] max-w-full shrink basis-[590px] overflow-hidden rounded-[38px] border-[9px] border-phone bg-paper"
    >
      <iframe
        className={`h-full w-full ${state === "loading" ? "invisible" : ""}`}
        ref={frame}
        sandbox="allow-scripts"
        src={previewOrigin()}
        title="미리보기"
      />
    </div>
  );
}
