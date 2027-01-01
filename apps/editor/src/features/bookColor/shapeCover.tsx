import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { BookColor } from "@epub/backend/convex/lib/bookColors.js";
import type { ReactNode } from "react";
import { looksOf, type Shape } from "./palette.js";

/**
 * 도형은 아래쪽 45% 에만 있다. 위쪽은 바탕색뿐이라 제목이 어느 색에서나 읽힌다. 좌표는 2:3 인 178×267 칸의 것이다.
 */
const DRAWINGS: Record<Shape, ReactNode> = {
  arcs: (
    <>
      <circle className="cover-mid" cx="178" cy="267" r="118" />
      <circle className="cover-light" cx="178" cy="267" r="76" />
      <circle className="cover-pale" cx="178" cy="267" r="35" />
    </>
  ),
  bands: (
    <>
      <path className="cover-mid" d="M0 194L178 149V267H0Z" />
      <path className="cover-light" d="M0 227L178 182V267H0Z" />
      <path className="cover-pale" d="M0 260L178 215V267H0Z" />
    </>
  ),
  tiles: (
    <>
      <path className="cover-mid" d="M0 178H89V267H0Z" />
      <path className="cover-pale" d="M89 267A89 89 0 0 1 178 178V267Z" />
      <circle className="cover-light" cx="44.5" cy="222.5" r="26" />
    </>
  ),
};

/** 좁은 칸에서 이보다 긴 제목은 큰 글자로 세 줄에 들지 않는다. */
const SHORT_TITLE = 14;

interface ShapeCoverProps {
  projectId: Id<"projects">;
  color: BookColor;
  title: string;
}

/** 표지가 없는 책의 도형 표지. 서재에서만 쓰고 책에는 들어가지 않는다. 옆에 같은 제목이 있어 읽어 주지 않는다. */
export function ShapeCover({ projectId, color, title }: ShapeCoverProps) {
  const isShort = Array.from(title).length <= SHORT_TITLE;
  return (
    // 표지는 화면이 어두워도 같은 그림이다.
    <div
      aria-hidden={true}
      className="scheme-light relative size-full bg-primary text-on-primary"
      data-book-color={color}
    >
      {/* biome-ignore lint/a11y/noSvgWithoutTitle: 바깥 칸이 읽어 주지 않는 장식이다 */}
      <svg className="absolute inset-0 size-full" viewBox="0 0 178 267">
        {DRAWINGS[looksOf(projectId).shape]}
      </svg>
      <p
        className={`wrap-anywhere absolute inset-x-3 top-3 break-keep font-semibold ${isShort ? "line-clamp-3 text-title" : "line-clamp-5 text-ui"}`}
      >
        {title}
      </p>
    </div>
  );
}
