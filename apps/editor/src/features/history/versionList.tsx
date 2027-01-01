import { type KeyboardEvent, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { formatMoment } from "../../lib/format.js";
import { Failure, Loading, Skeleton } from "../../ui/states.js";
import { byDay, sourceLabel, type Version, type VersionPages } from "./versions.js";

/** 끝에 이만큼 남으면 다음 쪽을 받는다. */
const AHEAD = "200px";

export interface VersionListProps {
  pages: VersionPages;
  selected: Version | undefined;
  onSelect: (version: Version) => void;
}

/** 시각 목록(docs/SCREENS.md §12). 초점은 목록 하나가 받고 ↑↓ 로 고른다. */
export function VersionList({ pages, selected, onSelect }: VersionListProps) {
  const { versions, status, isDone, loadNext } = pages;
  const scroller = useRef<HTMLDivElement>(null);
  return (
    <div className="flex h-72 shrink-0 flex-col gap-3 md:h-auto md:w-70">
      <div className="min-h-0 flex-1 overflow-y-auto p-1" ref={scroller}>
        {versions.length > 0 && (
          <Options onSelect={onSelect} selected={selected} versions={versions} />
        )}
        {versions.length === 1 && isDone && (
          <p className="px-3 py-2 text-muted">아직 이전 기록이 없습니다.</p>
        )}
        {status === "loading" && <LoadingRows />}
        {status === "failed" && (
          <Failure message="불러오지 못했습니다." onRetry={() => void loadNext()} />
        )}
        {status === "idle" && !isDone && (
          <ListEnd key={versions.length} onReach={() => void loadNext()} scroller={scroller} />
        )}
      </div>
      <p className="text-muted text-status">
        자동 저장은 최근 1시간은 모두, 하루까지는 시간마다, 7일까지는 날마다 하나씩 남습니다
      </p>
    </div>
  );
}

interface OptionsProps {
  versions: readonly Version[];
  selected: Version | undefined;
  onSelect: (version: Version) => void;
}

function Options({ versions, selected, onSelect }: OptionsProps) {
  const id = useId();
  const [now] = useState(() => Date.now());
  const [current, ...older] = versions;
  const index = versions.findIndex(({ _id }) => _id === selected?._id);

  const targets: Partial<Record<string, number>> = {
    ArrowDown: Math.min(index + 1, versions.length - 1),
    ArrowUp: Math.max(index - 1, 0),
    Home: 0,
    End: versions.length - 1,
  };
  const move = (event: KeyboardEvent) => {
    const target = versions[targets[event.key] ?? -1];
    if (target !== undefined) {
      event.preventDefault();
      onSelect(target);
      event.currentTarget
        .querySelector(`[id="${id}${target._id}"]`)
        ?.scrollIntoView({ block: "nearest" });
    }
  };
  const option = (version: Version, label: string, detail: string) => (
    // biome-ignore lint/a11y/useKeyWithClickEvents: 키는 초점을 가진 목록이 받는다
    // biome-ignore lint/a11y/useFocusableInteractive: 초점은 목록에 있고 `aria-activedescendant` 가 줄을 가리킨다
    <div
      aria-selected={version._id === selected?._id}
      className="cursor-default select-none rounded-row px-3 py-1 hover:bg-selected aria-selected:bg-selected aria-selected:font-semibold"
      id={`${id}${version._id}`}
      key={version._id}
      onClick={() => onSelect(version)}
      role="option"
    >
      <span className="flex gap-2">
        <span className="tabular-nums">{label}</span>
        <span className="min-w-0 flex-1">{detail}</span>
      </span>
      {version.memo !== undefined && (
        <span className="line-clamp-2 wrap-anywhere text-muted text-status">{version.memo}</span>
      )}
    </div>
  );

  return (
    <div
      aria-activedescendant={index === -1 ? undefined : `${id}${selected?._id}`}
      aria-label="버전 기록"
      className="flex flex-col gap-3 rounded-row"
      onKeyDown={move}
      role="listbox"
      tabIndex={0}
    >
      {current !== undefined &&
        option(current, "현재", `${formatMoment(current.savedAt, now)} · ${sourceLabel(current)}`)}
      {byDay(older, now).map(({ label, versions: saved }, day) => (
        // biome-ignore lint/a11y/useSemanticElements: `fieldset` 은 목록의 자식이 될 수 없다
        <div aria-labelledby={`${id}day${day}`} key={saved[0]?._id} role="group">
          <div className="px-3 py-1 text-muted text-status" id={`${id}day${day}`}>
            {label}
          </div>
          {saved.map((version) =>
            option(version, formatMoment(version.savedAt, version.savedAt), sourceLabel(version)),
          )}
        </div>
      ))}
    </div>
  );
}

function LoadingRows() {
  return (
    <Loading label="기록을 불러오는 중">
      <div className="flex flex-col gap-2 py-2">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    </Loading>
  );
}

interface ListEndProps {
  scroller: { readonly current: HTMLElement | null };
  onReach: () => void;
}

/** 목록의 끝. 가까이 밀면 알린다. 받은 뒤에도 끝이 보이면 새로 그려져 또 알린다. */
function ListEnd({ scroller, onReach }: ListEndProps) {
  const end = useRef<HTMLDivElement>(null);
  const reach = useEffectEvent(onReach);
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting === true) {
          reach();
        }
      },
      { root: scroller.current, rootMargin: AHEAD },
    );
    if (end.current !== null) {
      observer.observe(end.current);
    }
    return () => observer.disconnect();
  }, [scroller]);
  return <div className="h-px" ref={end} />;
}
