import type { BookStyle } from "@epub/epub/book-style";

/** 편집기가 프레임에 보낸다. 프레임의 출처가 `null` 이라 받는 곳은 `"*"` 다(ADR-0013). */
export interface RenderMessage {
  type: "render";
  /** 바뀌면 맨 위에서 다시 읽기 시작한다. 같으면 밀어 둔 자리를 지킨다. */
  chapterId: string;
  /** `writeChapter` 가 쓴 XHTML 파일. */
  xhtml: string;
  theme: "light" | "dark";
  /** 없거나 틀린 값이면 `BASIC_STYLE` 로 그린다. 편집기와 미리보기의 배포가 잠시 어긋날 수 있다. */
  style?: BookStyle;
}

/** 프레임이 편집기에 보낸다. */
export type FrameMessage =
  /** 이제 `RenderMessage` 를 받을 수 있다. */
  | { type: "ready" }
  /** 불러오지 못한 이미지. `src` 는 XHTML 에 적혀 있던 그대로다. */
  | { type: "image-error"; src: string };
