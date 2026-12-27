import "../writing/manuscript.css";
import { api } from "@epub/backend/convex/_generated/api.js";
import { type ChapterDoc, ChapterError } from "@epub/chapter";
import { getSchema } from "@tiptap/core";
import { DOMSerializer } from "@tiptap/pm/model";
import { useConvex } from "convex/react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { MANUSCRIPT_FONT, useSetting } from "../../lib/settings.js";
import { Button } from "../../ui/button.js";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states.js";
import { readBody } from "../writing/body.js";
import { writingExtensions } from "../writing/extensions/index.js";
import type { ImageUrls } from "../writing/imageUrls.js";
import { refresh } from "../writing/newerEditor.js";
import { GONE } from "./oldImages.js";
import type { Version } from "./versions.js";

/** ↑↓ 를 누르고 있는 동안 지나가는 기록의 본문은 받지 않는다. */
const PAUSE_MS = 100;

type Body = { kind: "loading" } | { kind: "failed" | "newer" } | { kind: "ready"; doc: ChapterDoc };

export interface OldTextProps {
  version: Version;
  images: ImageUrls;
  language: string | undefined;
  /** 글이 보인다. 보지 못한 글은 되살리지 않는다. */
  onShown: () => void;
  onRetry: () => void;
}

/** 고른 기록의 본문. 기록마다, 다시 시도할 때마다 `key` 를 달리해 그린다. */
export function OldText({ version, images, language, onShown, onRetry }: OldTextProps) {
  const convex = useConvex();
  const [font] = useSetting(MANUSCRIPT_FONT);
  const [body, setBody] = useState<Body>({ kind: "loading" });
  const { _id: versionId, version: number } = version;

  const report = useEffectEvent(onShown);
  useEffect(() => {
    let isCurrent = true;
    const load = async (): Promise<Body> => {
      try {
        const stored = await convex.query(api.chapterOps.getVersionBody, { versionId });
        return { kind: "ready", doc: readBody({ ...stored, version: number }) };
      } catch (error) {
        const isNewer = error instanceof ChapterError && error.code === "newer-schema-version";
        return { kind: isNewer ? "newer" : "failed" };
      }
    };
    const timer = setTimeout(async () => {
      const next = await load();
      if (isCurrent) {
        setBody(next);
        if (next.kind === "ready") {
          report();
        }
      }
    }, PAUSE_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [convex, versionId, number]);

  switch (body.kind) {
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
          <StillText doc={body.doc} images={images} />
        </div>
      );
  }
}

/** 원고와 같은 모양의 고칠 수 없는 글. */
function StillText({ doc, images }: { doc: ChapterDoc; images: ImageUrls }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const text = drawText(doc, images);
    const figures = [...text.querySelectorAll<HTMLElement>("figure[data-asset]")];
    const drawImages = () => {
      for (const figure of figures) {
        drawImage(figure, images);
      }
    };
    place.current?.replaceChildren(text);
    drawImages();
    return images.subscribe(drawImages);
  }, [doc, images]);
  return <div className="manuscript whitespace-break-spaces" ref={place} />;
}

function drawText(doc: ChapterDoc, images: ImageUrls): DocumentFragment {
  const schema = getSchema(writingExtensions(images));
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
