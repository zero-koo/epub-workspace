import { type ChapterDoc, writeChapter } from "@epub/chapter";
import { browserXmlAdapter } from "@epub/xml/browser";
import { PREVIEW_ORIGINS } from "../../../csp.js";

/** 편집기를 연 곳에 맞는 미리보기 사이트. 고른 곳이 CSP 의 `frame-src` 와 다르면 프레임이 열리지 않는다. */
export const previewOrigin = (): string =>
  PREVIEW_ORIGINS[location.hostname === "localhost" ? "development" : "production"];

/** 프레임과 주고받는 글. 받는 쪽은 `apps/preview/src/messages.ts` 다. */
export type FrameMessage = { type: "ready" } | { type: "image-error"; src: string };

export interface RenderMessage {
  type: "render";
  xhtml: string;
  theme: "light" | "dark";
}

/** 그릴 챕터와 그리는 데 필요한 것. */
export interface ChapterView {
  doc: ChapterDoc;
  title: string | null;
  language: string;
  imageUrls: ReadonlyMap<string, string>;
}

/** 내보내기와 같은 XHTML. 주소를 아직 받지 못한 이미지는 대체 텍스트로 보인다. */
export const toXhtml = ({ doc, title, language, imageUrls }: ChapterView): string =>
  writeChapter(doc, {
    xml: browserXmlAdapter,
    title: title ?? "",
    language,
    imageSrc: (assetId) => imageUrls.get(assetId) ?? "",
  });

export const isBlank = (doc: ChapterDoc): boolean =>
  doc.content.every((block) => block.type === "paragraph" && !block.content?.length);
