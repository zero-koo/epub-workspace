import type { Doc } from "@epub/backend/convex/_generated/dataModel.js";
import { Link } from "@tanstack/react-router";
import { Ellipsis } from "lucide-react";
import { IconButton } from "../../ui/button.js";
import { Menu, MenuItem, MenuLink } from "../../ui/menu.js";
import { colorOf, useColorCover } from "../bookColor/index.js";
import { ShapeCover } from "../bookColor/shapeCover.js";

interface BookTileProps {
  book: Doc<"projects">;
  /** 표지를 읽는 주소. 표지가 없거나 받지 못했으면 `null`, 아직 묻고 있으면 `undefined` 다. */
  coverUrl: string | null | undefined;
  onCoverBroken: () => void;
  onInfo: () => void;
  onTrash: () => void;
}

/** 표지 한 칸. 누르면 책을 연다. */
export function BookTile({ book, coverUrl, onCoverBroken, onInfo, onTrash }: BookTileProps) {
  const titleId = `book-${book._id}`;
  const params = { projectId: book._id };
  return (
    <li className="relative flex flex-col gap-2">
      <Cover book={book} onCoverBroken={onCoverBroken} url={coverUrl} />
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          {/* 링크가 칸 전체를 덮는다. 「더 보기」만 그 위에 있다. */}
          <Link
            className="line-clamp-2 wrap-anywhere font-medium outline-none after:absolute after:inset-0 after:rounded-cover focus-visible:after:outline-2 focus-visible:after:outline-focus focus-visible:after:outline-offset-2"
            id={titleId}
            params={params}
            to="/books/$projectId"
          >
            {book.title}
          </Link>
          {book.metadata.author !== undefined && (
            <p className="truncate text-muted text-status">{book.metadata.author}</p>
          )}
        </div>
        <div className="relative">
          <Menu
            align="end"
            trigger={<IconButton aria-describedby={titleId} icon={Ellipsis} label="더 보기" />}
          >
            <MenuLink params={params} to="/books/$projectId">
              열기
            </MenuLink>
            <MenuItem onSelect={onInfo}>책 정보</MenuItem>
            <MenuItem onSelect={onTrash}>휴지통으로 옮기기</MenuItem>
          </Menu>
        </div>
      </div>
    </li>
  );
}

interface CoverProps {
  book: Doc<"projects">;
  url: string | null | undefined;
  onCoverBroken: () => void;
}

/** 그림이 없거나 열리지 않으면 도형 표지로 대신한다. 올 그림이 있으면 빈 칸으로 기다린다. */
function Cover({ book, url, onCoverBroken }: CoverProps) {
  const colorCover = useColorCover();
  return (
    <div className="aspect-2/3 overflow-hidden rounded-cover border border-line bg-panel">
      {url === null && <ShapeCover color={colorOf(book)} projectId={book._id} title={book.title} />}
      {typeof url === "string" && (
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: 작가의 동작이 아니라 그림이 열렸는지를 듣는다
        <img
          alt=""
          className="size-full object-cover"
          // 없으면 다른 출처의 그림이라 색을 읽지 못한다.
          crossOrigin="anonymous"
          height={300}
          onError={onCoverBroken}
          onLoad={({ currentTarget }) => colorCover(book, currentTarget)}
          src={url}
          width={200}
        />
      )}
    </div>
  );
}
