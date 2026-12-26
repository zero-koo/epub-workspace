import type { ChapterDoc } from "@epub/chapter";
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

/** 가져오기가 내놓고 내보내기가 받는 책 한 권. 목차는 아직 없다(epub-workspace#27, #28). */
export interface Book {
  title: string;
  language: string;
  metadata: BookMetadata;
  /** 읽는 순서다. */
  chapters: BookChapter[];
  assets: BookAsset[];
  /** 표지로 쓰는 에셋의 `id`. */
  coverId?: string;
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
  /** 함수로 주면 내보낼 때 하나씩 흘려 읽는다. 책이 바이트를 모두 들고 있지 않아도 된다. */
  data: EpubFile["data"];
}
