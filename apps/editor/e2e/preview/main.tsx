/** 미리보기만 420px 자리에 띄운다. 테스트가 `show` 로 받는 값을 바꾼다. */

import type { ChapterDoc } from "@epub/chapter";
import { BASIC_STYLE } from "@epub/epub/book-style";
import { createRoot } from "react-dom/client";
import { Preview } from "../../src/features/preview/index.js";
import "../../src/styles.css";

interface Harness {
  /** 미리보기가 알린 에셋. */
  brokenImages: string[];
  show: (doc: ChapterDoc, imageUrls?: Record<string, string>) => void;
}

declare global {
  // biome-ignore lint/style/useVarsOnTop: 전역 변수의 타입은 `var` 로만 적을 수 있다
  var harness: Harness;
}

const brokenImages: string[] = [];
const root = createRoot(document.querySelector("#root")!);

globalThis.harness = {
  brokenImages,
  show: (doc, imageUrls = {}) =>
    root.render(
      <div className="h-screen max-w-[420px]">
        <Preview
          chapterId="c1"
          doc={doc}
          imageUrls={new Map(Object.entries(imageUrls))}
          language="ko"
          onImageError={(assetId) => brokenImages.push(assetId)}
          style={BASIC_STYLE}
          title="비밀 제목"
        />
      </div>,
    ),
};

harness.show({ type: "doc", content: [{ type: "paragraph" }] });
