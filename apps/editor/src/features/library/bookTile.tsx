import type { Doc } from "@epub/backend/convex/_generated/dataModel.js";
import { Link } from "@tanstack/react-router";
import { Ellipsis } from "lucide-react";
import { useState } from "react";
import { IconButton } from "../../ui/button.js";
import { Menu, MenuItem, MenuLink } from "../../ui/menu.js";

interface BookTileProps {
  book: Doc<"projects">;
  /** 표지를 읽는 주소. 표지가 없거나 받지 못했으면 없다. */
  coverUrl: string | undefined;
  onCoverLoaded: () => void;
  onCoverBroken: () => void;
  onInfo: () => void;
  onTrash: () => void;
}

/** 표지 한 칸. 누르면 책을 연다. */
export function BookTile({ book, coverUrl, onInfo, onTrash, ...cover }: BookTileProps) {
  const titleId = `book-${book._id}`;
  const params = { projectId: book._id };
  return (
    <li className="relative flex flex-col gap-2">
      <Cover {...cover} title={book.title} url={coverUrl} />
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
  title: string;
  url: string | undefined;
  onCoverLoaded: () => void;
  onCoverBroken: () => void;
}

/** 그림이 없거나 열리지 않으면 제목을 글로 넣는다. 칸 아래에 같은 제목이 있어 읽어 주지는 않는다. */
function Cover({ title, url, onCoverLoaded, onCoverBroken }: CoverProps) {
  const [brokenUrl, setBrokenUrl] = useState<string>();
  return (
    <div className="aspect-2/3 overflow-hidden rounded-cover border border-line bg-panel">
      {url === undefined || url === brokenUrl ? (
        <p aria-hidden={true} className="line-clamp-6 wrap-anywhere m-4 text-center font-semibold">
          {title}
        </p>
      ) : (
        // biome-ignore lint/a11y/noNoninteractiveElementInteractions: 작가의 동작이 아니라 그림이 열렸는지를 듣는다
        <img
          alt=""
          className="size-full object-cover"
          height={300}
          onError={() => {
            setBrokenUrl(url);
            onCoverBroken();
          }}
          onLoad={onCoverLoaded}
          src={url}
          width={200}
        />
      )}
    </div>
  );
}
