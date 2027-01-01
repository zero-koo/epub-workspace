/** 책마다의 색(docs/SCREENS.md §2.1, ADR-0028). */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Doc } from "@epub/backend/convex/_generated/dataModel.js";
import type { BookColor } from "@epub/backend/convex/lib/bookColors.js";
import { useConvex } from "convex/react";
import { useEffect, useEffectEvent, useLayoutEffect, useState } from "react";
import { looksOf } from "./palette.js";
import { colorOfImage, colorOfUrl } from "./readCover.js";

type Book = Pick<Doc<"projects">, "_id" | "coverAssetId" | "coverColor">;

/** 표지의 색을 아직 모르면 `null` 이다. */
const knownColor = ({ _id, coverAssetId, coverColor }: Book): BookColor | null =>
  coverAssetId === undefined ? looksOf(_id).color : (coverColor ?? null);

/** 표지를 못 받은 칸에도 색은 있어야 한다. */
export const colorOf = (book: Book): BookColor => knownColor(book) ?? looksOf(book._id).color;

/** 서재가 이미 받은 그림에서 색을 읽어 적는다. 색 때문에 파일을 더 읽지 않는다. */
export function useColorCover(): (book: Book, image: HTMLImageElement) => void {
  const convex = useConvex();
  return ({ _id: projectId, coverAssetId, coverColor: known }, image) => {
    const coverColor = known === undefined ? colorOfImage(image) : null;
    if (coverAssetId !== undefined && coverColor !== null) {
      // 적지 못하면 다음에 서재나 책을 열 때 다시 한다.
      convex
        .mutation(api.projects.colorCover, { projectId, coverAssetId, coverColor })
        .catch(() => undefined);
    }
  };
}

/**
 * 책이 열려 있는 동안 화면 전체를 그 책의 색으로 물들인다. 메뉴와 창은 `<body>` 에 그려지므로 `<html>` 에 적는다. 색을
 * 알기 전에는 물들이지 않는다. 다른 색을 먼저 보이지 않으려는 것이다.
 */
export function useBookColor(book: Book | undefined): void {
  const color = useColor(book) ?? "unknown";
  useLayoutEffect(() => {
    document.documentElement.dataset.bookColor = color;
    return () => {
      delete document.documentElement.dataset.bookColor;
    };
  }, [color]);
}

/** 색이 적히지 않은 표지는 한 번 읽어 적는다. 읽지 못하면 이번에는 표지가 없는 책의 색으로 둔다. */
function useColor(book: Book | undefined): BookColor | null {
  const convex = useConvex();
  const [unreadable, setUnreadable] = useState<Book["coverAssetId"]>();
  const known = book === undefined ? null : knownColor(book);
  const coverAssetId = known === null ? book?.coverAssetId : undefined;

  const read = useEffectEvent(async (assetId: NonNullable<typeof coverAssetId>) => {
    try {
      const [url = ""] = await convex.action(api.assets.getUrls, { assetIds: [assetId] });
      const coverColor = await colorOfUrl(url);
      if (coverColor !== null && book !== undefined) {
        const args = { projectId: book._id, coverAssetId: assetId, coverColor };
        await convex.mutation(api.projects.colorCover, args);
        return;
      }
    } catch {
      // 아래에서 읽지 못한 표지로 둔다.
    }
    setUnreadable(assetId);
  });
  useEffect(() => {
    if (coverAssetId !== undefined) {
      void read(coverAssetId);
    }
  }, [coverAssetId]);

  const isUnreadable = coverAssetId !== undefined && unreadable === coverAssetId;
  return book !== undefined && isUnreadable ? colorOf(book) : known;
}
