import type { ChapterDoc } from "@epub/chapter";
import type { BookStyle } from "./bookStyle.js";
import type { EpubFile } from "./epub-zip/write.js";

/** 백엔드의 `projectMetadataValidator` 와 같은 모양이다. Convex 가 읽기 전용 배열을 받지 않아 배열을 그대로 둔다. */
export interface BookMetadata {
  author?: string;
  publisher?: string;
  isbn?: string;
  description?: string;
  subjects: string[];
  /** `role` 은 `ill` 같은 MARC 코드이거나 작가가 적은 글이다. 모르면 빈 글자다. */
  contributors: { name: string; role: string }[];
}

/** 가져오기가 내놓고 내보내기가 받는 책 한 권. */
export interface Book {
  title: string;
  language: string;
  metadata: BookMetadata;
  /** 읽는 순서다. */
  chapters: BookChapter[];
  assets: BookAsset[];
  /** 표지로 쓰는 에셋의 `id`. */
  coverId?: string;
  /** 없으면 내보낼 때 챕터 제목으로 만든다. */
  toc?: BookTocEntry[];
  /** 없으면 `BASIC_STYLE` 이다. 가져오기는 주지 않는다. */
  style?: BookStyle;
}

/** 책의 목차 항목. 챕터 문서에는 `id` 가 없어 챕터 단위로만 가리킨다. */
export interface BookTocEntry {
  title: string;
  /** `chapters` 의 번호. 하위 항목을 묶기만 하는 제목에는 없다. */
  chapter?: number;
  children: BookTocEntry[];
}

export interface BookChapter {
  title: string;
  doc: ChapterDoc;
}

/** 이미지나 폰트. */
export interface BookAsset {
  /** 본문의 `image.src` 가 가리키는 이름. 읽은 책에서는 아카이브 안 경로, 만들 책에서는 저장된 에셋의 id 다. */
  id: string;
  mediaType: string;
  /**
   * 함수로 주면 내보낼 때 하나씩 흘려 읽는다. 책이 바이트를 모두 들고 있지 않아도 된다.
   *
   * 시간 제한은 이 함수를 만드는 쪽이 건다(`fetch` 라면 `AbortSignal.timeout`). 멈춘 연결을 끊을 수 있는 곳이 여기뿐이다. 제한이 없으면
   * 내보내기도 함께 멈춘다. 던진 오류는 내보내기의 스트림에서 그대로 나온다.
   */
  data: EpubFile["data"];
  /** 가져온 그대로의 SVG 라 스크립트가 있을 수 있다. 저장하거나 보여 주기 전에 정화한다(docs/ARCHITECTURE.md §11). */
  isUnsanitizedSvg?: true;
}
