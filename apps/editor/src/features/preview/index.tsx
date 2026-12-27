import type { ChapterDoc } from "@epub/chapter";

export interface PreviewProps {
  doc: ChapterDoc;
  /** 본문 맨 앞에 넣을 챕터 제목. 본문에 넣지 않는 챕터면 `null` 이다. */
  title: string | null;
  /** 책의 언어 태그. */
  language: string;
  /** 에셋 id 마다 서명한 주소. 아직 받지 못한 것은 없다. */
  imageUrls: ReadonlyMap<string, string>;
  /** 그 에셋의 주소가 열리지 않는다. */
  onImageError: (assetId: string) => void;
}

/** 미리보기(docs/SCREENS.md §11). */
export function Preview(_props: PreviewProps) {
  return null;
}
