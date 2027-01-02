import type { ChapterDoc } from "@epub/chapter";
import type { BookStyle } from "@epub/epub/book-style";
import type { Node } from "@tiptap/pm/model";
import { type ReactNode, useMemo, useSyncExternalStore } from "react";
import type { ChapterSession } from "../../contracts.js";
import { Preview } from "../preview/index.js";
import { useDocValue } from "./editorValue.js";
import type { ImageUrls } from "./imageUrls.js";

interface LivePreviewProps {
  session: ChapterSession;
  language: string;
  style: BookStyle;
  /** 틀 아래의 글. */
  note?: ReactNode;
  images: ImageUrls;
}

const whole = (doc: Node) => doc;

/** 지금 원고의 미리보기. 미리보기를 켰을 때만 그려져, 끄면 글자를 칠 때마다 문서를 옮겨 적지 않는다. */
export function LivePreview({ session, images, ...rest }: LivePreviewProps) {
  const { chapterId, editor } = session;
  const node = useDocValue(editor, whole) ?? editor.state.doc;
  const doc = useMemo(() => node.toJSON() as ChapterDoc, [node]);
  const imageUrls = useSyncExternalStore(images.subscribe, images.current);
  return (
    <Preview
      {...rest}
      chapterId={chapterId}
      doc={doc}
      imageUrls={imageUrls}
      onImageError={images.broken}
      // 제목 칸의 글은 책의 본문에 나오지 않는다. 넣은 제목은 본문에 있다.
      title={null}
    />
  );
}
