import { type ChapterDoc, writeChapter } from "@epub/chapter";
import type { BookStyle } from "@epub/epub/book-style";
import { browserXmlAdapter } from "@epub/xml/browser";
import { PREVIEW_ORIGINS } from "../../../csp.js";

/** 편집기를 연 곳에 맞는 미리보기 사이트. 고른 곳이 CSP 의 `frame-src` 와 다르면 프레임이 열리지 않는다. */
export const previewOrigin = (): string =>
  PREVIEW_ORIGINS[location.hostname === "localhost" ? "development" : "production"];

/** 프레임과 주고받는 글. 받는 쪽은 `apps/preview/src/messages.ts` 다. */
export type FrameMessage = { type: "ready" } | { type: "image-error"; src: string };

export interface RenderMessage {
  type: "render";
  chapterId: string;
  xhtml: string;
  theme: "light" | "dark";
  style: BookStyle;
}

/** 그릴 챕터와 그리는 데 필요한 것. */
export interface ChapterView {
  style: BookStyle;
  chapterId: string;
  doc: ChapterDoc;
  title: string | null;
  language: string;
  imageUrls: ReadonlyMap<string, string>;
}

/** XML 1.0 의 `Char` 가 아닌 글자. 붙여넣은 글에 섞여 온다. 저장할 때는 `validateShape` 가 빼지만 미리보기는 저장하기 전의 글을 그린다. */
const NOT_XML = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

const withoutControls = (doc: ChapterDoc): ChapterDoc =>
  JSON.parse(JSON.stringify(doc), (_key, value) =>
    typeof value === "string" ? value.replaceAll(NOT_XML, "") : value,
  );

/** 내보내기와 같은 XHTML. 주소를 아직 받지 못한 이미지는 대체 텍스트로 보인다. */
export const toXhtml = ({ doc, title, language, imageUrls }: ChapterView): string =>
  writeChapter(withoutControls(doc), {
    xml: browserXmlAdapter,
    title: title ?? "",
    language,
    imageSrc: (assetId) => imageUrls.get(assetId) ?? "",
  });

export const isBlank = (doc: ChapterDoc): boolean =>
  doc.content.every((block) => block.type === "paragraph" && !block.content?.length);
