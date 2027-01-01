import "../writing/manuscript.css";
import "./compare/changes.css";
import { getSchema } from "@tiptap/core";
import { DOMSerializer } from "@tiptap/pm/model";
import { useEffect, useRef } from "react";
import { MANUSCRIPT_FONT, useSetting } from "../../lib/settings.js";
import { Button } from "../../ui/button.js";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states.js";
import { writingExtensions } from "../writing/extensions/index.js";
import type { ImageUrls } from "../writing/imageUrls.js";
import { refresh } from "../writing/newerEditor.js";
import { changeExtensions } from "./compare/extensions.js";
import { GONE } from "./oldImages.js";
import type { ShownText } from "./shownText.js";

/** 한 프레임에 넣는 블록의 수. */
const BLOCKS_PER_FRAME = 200;

type Doc = Extract<ShownText, { kind: "ready" }>["doc"];

export interface OldTextProps {
  text: ShownText;
  images: ImageUrls;
  language: string | undefined;
  onRetry: () => void;
}

/** 고른 기록의 본문. */
export function OldText({ text, images, language, onRetry }: OldTextProps) {
  const [font] = useSetting(MANUSCRIPT_FONT);
  switch (text.kind) {
    case "loading":
      return (
        <Loading label="글을 불러오는 중">
          <div className="flex flex-col gap-4">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </Loading>
      );
    case "newer":
      return (
        <Empty title="새 버전의 편집기에서 쓴 글입니다. 새로고침해 주세요.">
          <Button onClick={refresh}>새로고침</Button>
        </Empty>
      );
    case "failed":
      return <Failure message="불러오지 못했습니다." onRetry={onRetry} />;
    case "ready":
      return (
        <div className={font === "serif" ? "font-serif" : ""} lang={language}>
          <StillText doc={text.doc} images={images} />
        </div>
      );
  }
}

/** 원고와 같은 모양의 고칠 수 없는 글. */
function StillText({ doc, images }: { doc: Doc; images: ImageUrls }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const text = drawText(doc, images);
    const figures = [...text.querySelectorAll<HTMLElement>("figure[data-asset]")];
    const drawImages = () => {
      for (const figure of figures) {
        drawImage(figure, images);
      }
    };
    drawImages();
    const unsubscribe = images.subscribe(drawImages);
    const stop = place.current === null ? undefined : fill(place.current, text);
    return () => {
      unsubscribe();
      stop?.();
    };
  }, [doc, images]);
  return <div className="manuscript whitespace-break-spaces" ref={place} />;
}

/** 블록을 프레임마다 나눠 넣는다. 25만 자를 한꺼번에 배치하면 창이 멈춘다. 그만두는 함수를 준다. */
function fill(place: HTMLElement, text: DocumentFragment): () => void {
  const blocks = [...text.childNodes];
  let frame = 0;
  // 다 넣을 때까지 앞의 글의 높이를 지켜, 스위치를 눌러도 보던 자리가 밀리지 않는다.
  place.style.minHeight = `${place.offsetHeight}px`;
  place.replaceChildren();
  const next = () => {
    place.append(...blocks.splice(0, BLOCKS_PER_FRAME));
    if (blocks.length > 0) {
      frame = requestAnimationFrame(next);
    } else {
      place.style.minHeight = "";
    }
  };
  next();
  return () => cancelAnimationFrame(frame);
}

function drawText(doc: Doc, images: ImageUrls): DocumentFragment {
  const schema = getSchema([...writingExtensions(images), ...changeExtensions]);
  const text = document.createDocumentFragment();
  DOMSerializer.fromSchema(schema).serializeFragment(
    schema.nodeFromJSON(doc).content,
    { document },
    text,
  );
  // 편집기처럼 빈 문단도 한 줄을 차지한다.
  for (const empty of text.querySelectorAll(":is(p, h1, h2, h3):empty")) {
    empty.append(document.createElement("br"));
  }
  // 원고에서도 링크는 눌리지 않는다. 눌리면 편집기를 떠난다.
  for (const link of text.querySelectorAll("a[href]")) {
    link.removeAttribute("href");
  }
  for (const caption of text.querySelectorAll("figcaption:empty")) {
    caption.setAttribute("data-empty", "");
  }
  for (const figure of text.querySelectorAll<HTMLElement>("figure[data-asset]")) {
    const { asset = "" } = figure.dataset;
    figure.querySelector("img")?.addEventListener("error", () => images.broken(asset));
    images.want(asset);
  }
  return text;
}

function drawImage(figure: HTMLElement, images: ImageUrls): void {
  const image = figure.querySelector("img");
  const url = images.current().get(figure.dataset.asset ?? "");
  if (image === null || url === undefined) {
    return;
  }
  if (url === GONE) {
    const note = document.createElement("p");
    note.className = "rounded-row bg-selected p-4 text-center text-muted text-status";
    note.textContent = "지워진 이미지";
    image.replaceWith(note);
  } else if (image.getAttribute("src") !== url) {
    image.src = url;
  }
}
