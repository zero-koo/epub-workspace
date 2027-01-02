import type { ChapterDoc, Inline } from "@epub/chapter";
import type { BookStyle } from "@epub/epub/book-style";
import type { Node } from "@tiptap/pm/model";
import type { ChapterSession } from "../../contracts.js";
import { isBlank } from "../preview/frame.js";
import { Preview } from "../preview/index.js";
import { useDocValue } from "../writing/editorValue.js";
import type { ImageUrls } from "../writing/imageUrls.js";
import { LivePreview } from "../writing/livePreview.js";

const text = (value: string): Inline[] => [{ type: "text", text: value }];

/** 쓴 글이 없으면 고른 것이 보이지 않아 대신 보인다. */
const SAMPLE: ChapterDoc = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 1 }, content: text("1화 돌아온 사람") },
    { type: "paragraph", content: text("비가 그친 골목에 가로등이 하나씩 켜졌다.") },
    {
      type: "paragraph",
      content: text(
        "그는 우산을 접고 오래된 문 앞에 섰다. 문패의 글자는 반쯤 지워져 있었지만, 손끝으로 더듬으면 아직 읽을 수 있었다.",
      ),
    },
    { type: "paragraph", content: text("“늦었네.”") },
    { type: "horizontal_rule" },
    { type: "paragraph", content: text("문 너머에서 들려온 목소리는 칠 년 전 그대로였다.") },
    {
      type: "paragraph",
      content: text("그는 대답하지 못했다. 준비해 온 말은 모두 빗물에 씻겨 내려간 뒤였다."),
    },
  ],
};

const NO_IMAGES: ReadonlyMap<string, string> = new Map();
const nothing = () => undefined;
const isBlankNode = (doc: Node) => isBlank(doc.toJSON() as ChapterDoc);

interface StylePreviewProps {
  style: BookStyle;
  language: string;
  /** 연 챕터가 없거나 아직 받지 못했으면 `null` 이다. */
  session: ChapterSession | null;
  images: ImageUrls;
}

/** 고르는 중인 스타일로 그린 지금 챕터. */
export function StylePreview({ style, language, session, images }: StylePreviewProps) {
  const isEmpty = useDocValue(session?.editor ?? null, isBlankNode) ?? true;
  const followsReader = "독자가 앱에서 바꾼 설정이 있으면 그것을 따릅니다.";
  return session === null || isEmpty ? (
    <Preview
      chapterId="sample"
      doc={SAMPLE}
      imageUrls={NO_IMAGES}
      language="ko"
      note={`${session === null ? "" : "아직 쓴 글이 없어 "}예문으로 미리 봅니다. ${followsReader}`}
      onImageError={nothing}
      style={style}
      title={null}
    />
  ) : (
    <LivePreview
      images={images}
      language={language}
      note={`지금 챕터로 미리 봅니다. ${followsReader}`}
      session={session}
      style={style}
    />
  );
}
