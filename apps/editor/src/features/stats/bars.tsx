import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { memo, useState } from "react";
import { formatCount } from "../../lib/format.js";
import { More } from "../find/sidePanel.js";
import type { ReportedChapter } from "./bookReport.js";
import { ChapterLink } from "./chapterLink.js";

const FIRST_ROWS = 20;
const MORE_ROWS = 100;

interface BarsProps {
  projectId: Id<"projects">;
  chapters: readonly ReportedChapter[];
  longest: number;
  openId: Id<"chapters"> | undefined;
}

/** 챕터별 글자 수. 가장 긴 챕터가 끝까지 찬 막대다. */
export function Bars({ projectId, chapters, longest, openId }: BarsProps) {
  const [limit, setLimit] = useState(FIRST_ROWS);
  return (
    <>
      <ul className="-mx-2 flex flex-col">
        {chapters.slice(0, limit).map(({ chapter: { _id, title }, characters }) => (
          <Bar
            chapterId={_id}
            characters={characters}
            isOpen={_id === openId}
            key={_id}
            projectId={projectId}
            ratio={longest === 0 ? 0 : (characters ?? 0) / longest}
            title={title}
          />
        ))}
      </ul>
      <More
        left={chapters.length - limit}
        onMore={() => setLimit(limit === FIRST_ROWS ? MORE_ROWS : limit + MORE_ROWS)}
        unit="개"
      />
    </>
  );
}

interface BarProps {
  projectId: Id<"projects">;
  chapterId: Id<"chapters">;
  title: string;
  characters: number | null;
  ratio: number;
  isOpen: boolean;
}

/** 글자를 칠 때마다 모두 그리면 입력이 늦는다. 달라진 줄만 그린다. */
const Bar = memo(function ChapterBar({ characters, ratio, ...link }: BarProps) {
  return (
    <li>
      <ChapterLink {...link} className="grid grid-cols-[6.5rem_1fr_3.25rem] gap-2">
        <span aria-hidden={true} className="flex">
          {ratio > 0 && (
            <span
              className="h-2 min-w-1 rounded-full bg-primary"
              // biome-ignore lint/style/noInlineStyles: 길이는 챕터의 글자 수다
              style={{ width: `${ratio * 100}%` }}
            />
          )}
        </span>
        <span className="text-right text-muted tabular-nums">
          {characters === null ? (
            <>
              <span aria-hidden={true}>—</span>
              <span className="sr-only">읽을 수 없음</span>
            </>
          ) : (
            <>
              {formatCount(characters)}
              <span className="sr-only">자</span>
            </>
          )}
        </span>
      </ChapterLink>
    </li>
  );
});
