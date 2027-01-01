import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { titleOf } from "../find/results.js";

/** 목록의 한 줄. 지금 챕터는 바탕으로도 알린다. */
export const ROW =
  "min-h-8 w-full items-center rounded-row px-2 py-1 text-left hover:bg-selected aria-[current=page]:bg-selected";

interface ChapterLinkProps {
  projectId: Id<"projects">;
  chapterId: Id<"chapters">;
  title: string;
  isOpen: boolean;
  className: string;
  /** 제목 뒤에 오는 것. */
  children: ReactNode;
}

export function ChapterLink({
  projectId,
  chapterId,
  title,
  isOpen,
  className,
  children,
}: ChapterLinkProps) {
  return (
    <Link
      aria-current={isOpen ? "page" : undefined}
      className={`${ROW} ${className}`}
      params={{ projectId, chapterId }}
      to="/books/$projectId/chapters/$chapterId"
    >
      <span className={`min-w-0 truncate ${isOpen ? "font-semibold text-book" : ""}`}>
        {titleOf(title)}
      </span>
      {children}
    </Link>
  );
}
