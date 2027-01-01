/** 찾은 것의 목록(docs/SCREENS.md §9.8). */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { Link, useParams } from "@tanstack/react-router";
import { memo, type ReactNode, useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { formatCount } from "../../lib/format.js";
import { Button } from "../../ui/button.js";
import { Checkbox } from "../../ui/checkbox.js";
import type { FoundChapter } from "./bookSearch.js";
import { type Excluded, excludedIn } from "./choice.js";
import { type Context, contextOf, type Place } from "./places.js";
import { type Effect, effectOf } from "./replace.js";

type ChapterId = Id<"chapters">;

const FIRST_ROWS = 100;
const FIRST_TITLES = 5;
const MORE_TITLES = 50;
/** 아래에 붙은 줄이 초점을 가리지 않게 한다. */
const ROW = "scroll-my-16 rounded-row hover:bg-selected";

export const titleOf = (title: string): string => (title.trim() === "" ? "제목 없음" : title);

interface GroupProps {
  title: string;
  /** 제목의 오른쪽에 두는 것. */
  aside?: ReactNode;
  children?: ReactNode;
}

export function Group({ title, aside, children }: GroupProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex min-h-5 items-center justify-between gap-2">
        <h3 className="min-w-0 truncate font-semibold" id={id}>
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export interface PlacesProps {
  chapters: readonly FoundChapter[];
  /** 바꿀 말. `null` 이면 찾기만 한다. */
  replacement: string | null;
  excluded: Excluded;
  onToggle: (chapterId: ChapterId, toggle: { places: readonly Place[]; index: number }) => void;
  onGo: (chapterId: ChapterId, place: Place) => void;
  /** 원고에서 지금 보는 자리. */
  current: Place | undefined;
  /** 챕터가 하나뿐이면 제목을 적지 않는다. */
  isGrouped: boolean;
}

export function Places({ chapters, isGrouped, ...rows }: PlacesProps) {
  const [limit, setLimit] = useState(FIRST_ROWS);
  const total = chapters.reduce((sum, { places }) => sum + places.length, 0);
  let left = limit;
  const shown = chapters.flatMap((chapter) => {
    const places = chapter.places.slice(0, left);
    left -= places.length;
    return places.length === 0 ? [] : [{ ...chapter, shown: places }];
  });
  return (
    <>
      {shown.map(({ chapterId, title, places, shown: rowsShown }) => {
        const list = (
          <Rows
            {...rows}
            chapterId={chapterId}
            count={rowsShown.length}
            key={chapterId}
            places={places}
          />
        );
        return isGrouped ? (
          <Group
            aside={
              <span className="text-muted">
                {formatCount(places.length)}
                <span className="sr-only">곳</span>
              </span>
            }
            key={chapterId}
            title={titleOf(title)}
          >
            {list}
          </Group>
        ) : (
          list
        );
      })}
      <More left={total - limit} onMore={() => setLimit(limit + FIRST_ROWS)} unit="곳" />
    </>
  );
}

function More({ left, unit, onMore }: { left: number; unit: string; onMore: () => void }) {
  return (
    left > 0 && (
      <div>
        <Button onClick={onMore}>{`더 보기 · ${formatCount(left)}${unit} 남음`}</Button>
      </div>
    )
  );
}

type RowsProps = Omit<PlacesProps, "chapters" | "isGrouped"> & {
  chapterId: ChapterId;
  places: readonly Place[];
  /** 앞에서부터 보이는 수. */
  count: number;
};

function Rows({
  chapterId,
  places,
  count,
  replacement,
  excluded,
  onToggle,
  onGo,
  current,
}: RowsProps) {
  const left = excludedIn(excluded, chapterId, places);
  const latest = useRef({ chapterId, places, onToggle, onGo });
  useLayoutEffect(() => {
    latest.current = { chapterId, places, onToggle, onGo };
  });
  const go = useCallback((index: number) => {
    const { places: now, ...target } = latest.current;
    const place = now[index];
    if (place !== undefined) {
      target.onGo(target.chapterId, place);
    }
  }, []);
  const toggle = useCallback((index: number) => {
    const { places: now, ...target } = latest.current;
    target.onToggle(target.chapterId, { places: now, index });
  }, []);
  return (
    <ul className="-mx-2 flex flex-col">
      {places.slice(0, count).map((place, index) => {
        const effect = replacement === null ? null : effectOf(place, replacement);
        return (
          <Row
            {...contextOf(place)}
            canChange={effect?.kind === "change"}
            index={index}
            isCurrent={place === current}
            isLeft={left.has(index)}
            // biome-ignore lint/suspicious/noArrayIndexKey: 자리로 하면 앞에 글자를 칠 때마다 모든 줄을 새로 만든다
            key={index}
            note={effect && noteOf(effect)}
            onGo={go}
            onToggle={toggle}
            replacement={replacement}
          />
        );
      })}
    </ul>
  );
}

interface RowProps extends Context {
  index: number;
  replacement: string | null;
  canChange: boolean;
  isLeft: boolean;
  note: string | null;
  isCurrent: boolean;
  onGo: (index: number) => void;
  onToggle: (index: number) => void;
}

/** 글자를 칠 때마다 자리가 밀려도 보이는 것이 같으면 다시 그리지 않는다. 모두 그리면 긴 챕터에서 입력이 늦는다. */
const Row = memo(function PlaceRow({
  index,
  replacement,
  canChange,
  isLeft,
  note,
  isCurrent,
  onGo,
  onToggle,
  ...context
}: RowProps) {
  const isReplacing = replacement !== null;
  return (
    <li className="flex items-start gap-1">
      {isReplacing && (
        <span className="flex h-8 w-7 shrink-0 items-center justify-center">
          <Checkbox
            disabled={!canChange}
            isOn={canChange && !isLeft}
            label={`${context.before}${context.match}${context.after} 바꾸기`}
            onChange={() => onToggle(index)}
          />
        </span>
      )}
      <button
        aria-current={isCurrent || undefined}
        className={`${ROW} min-h-8 min-w-0 flex-1 px-2 py-1 text-left aria-[current=true]:bg-selected aria-[current=true]:text-book ${isReplacing ? "pl-1" : ""}`}
        onClick={() => onGo(index)}
        type="button"
      >
        <Preview context={context} replacement={canChange ? replacement : null} />
        {note !== null && <span className="block text-muted text-status">{note}</span>}
      </button>
    </li>
  );
});

/** 앞뒤의 글과 바뀔 모습. */
function Preview({
  context: { before, match, after },
  replacement,
}: {
  context: Context;
  replacement: string | null;
}) {
  return (
    <span className="wrap-anywhere line-clamp-2">
      {before}
      {replacement === null ? (
        <mark className="bg-found text-text">{match}</mark>
      ) : (
        <>
          <del className="bg-danger-bg text-danger">{match}</del>
          {replacement !== "" && (
            <ins className="bg-success-bg text-success no-underline">{replacement}</ins>
          )}
        </>
      )}
      {after}
    </span>
  );
}

function noteOf(effect: Effect): string | null {
  switch (effect.kind) {
    case "footnote":
      return "각주가 달린 글이라 바꿀 수 없습니다";
    case "same":
      return "바꿔도 같은 글입니다";
    default:
      return effect.dropsRuby ? "루비가 빠집니다" : null;
  }
}

interface TitlesProps {
  projectId: Id<"projects">;
  /** 제목에 찾는 말이 든 챕터. */
  chapters: readonly { _id: ChapterId; title: string }[];
  isReplacing: boolean;
}

export function Titles({ projectId, chapters, isReplacing }: TitlesProps) {
  const { chapterId: openId } = useParams({ strict: false });
  const [limit, setLimit] = useState(FIRST_TITLES);
  return (
    <Group
      aside={<span className="text-muted">{formatCount(chapters.length)}</span>}
      title="챕터 제목"
    >
      <ul className="-mx-2 flex flex-col">
        {chapters.slice(0, limit).map(({ _id, title }) => (
          <li key={_id}>
            <Link
              aria-current={_id === openId ? "page" : undefined}
              className={`${ROW} flex min-h-8 items-center px-2 py-1 aria-[current=page]:bg-selected aria-[current=page]:font-semibold aria-[current=page]:text-book`}
              params={{ projectId, chapterId: _id }}
              to="/books/$projectId/chapters/$chapterId"
            >
              <span className="min-w-0 truncate">{title}</span>
            </Link>
          </li>
        ))}
      </ul>
      <More
        left={chapters.length - limit}
        onMore={() => setLimit(limit === FIRST_TITLES ? MORE_TITLES : limit + MORE_TITLES)}
        unit="개"
      />
      {isReplacing ? (
        <p className="text-muted text-status">본문만 바꿉니다. 챕터 제목은 그대로입니다.</p>
      ) : null}
    </Group>
  );
}
