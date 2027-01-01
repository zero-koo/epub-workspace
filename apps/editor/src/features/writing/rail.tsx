import { Link } from "@tanstack/react-router";
import { BarChart3, Bookmark, Image, LibraryBig, type LucideIcon, Search } from "lucide-react";
import type { SidePanel } from "./windows.js";

const ITEM =
  "flex w-14 flex-col items-center gap-1 rounded-control py-2 text-label hover:bg-selected aria-pressed:bg-selected aria-pressed:font-semibold";

interface RailProps {
  /** 좁은 창의 서랍 안에서는 가로로 눕는다. */
  isHorizontal: boolean;
  side: SidePanel | null;
  onSide: (side: SidePanel) => void;
  onImages: () => void;
}

const SIDE_ITEMS = {
  find: { icon: Search, label: "검색" },
  clips: { icon: Bookmark, label: "상용구" },
  stats: { icon: BarChart3, label: "통계" },
} satisfies Record<SidePanel, { icon: LucideIcon; label: string }>;

export function Rail({ isHorizontal, side, onSide, onImages }: RailProps) {
  const toggle = (panel: SidePanel) => {
    const { icon, label } = SIDE_ITEMS[panel];
    return (
      <button
        aria-pressed={side === panel}
        className={ITEM}
        onClick={() => onSide(panel)}
        type="button"
      >
        <Face icon={icon} label={label} />
      </button>
    );
  };
  return (
    <nav
      aria-label="도구"
      className={`flex shrink-0 bg-panel ${isHorizontal ? "-mx-2 mb-2 border-line border-b pb-2" : "w-14 flex-col overflow-y-auto border-line border-r py-2"}`}
    >
      <Link className={ITEM} to="/">
        <Face icon={LibraryBig} label="서재" />
      </Link>
      {toggle("find")}
      <button aria-haspopup="dialog" className={ITEM} onClick={onImages} type="button">
        <Face icon={Image} label="이미지" />
      </button>
      {toggle("clips")}
      {toggle("stats")}
    </nav>
  );
}

function Face({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <>
      <Icon aria-hidden={true} size={18} />
      {label}
    </>
  );
}
