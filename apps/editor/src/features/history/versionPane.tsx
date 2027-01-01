import { formatCount, formatMoment } from "../../lib/format.js";
import { SwitchField } from "../../ui/field.js";
import type { ImageUrls } from "../writing/imageUrls.js";
import { OldText } from "./oldText.js";
import type { ShownText } from "./shownText.js";
import { sourceLabel, type Version } from "./versions.js";

export interface VersionPaneProps {
  version: Version;
  isCurrent: boolean;
  /** 견줄 다른 기록이 없다. */
  isOnly: boolean;
  isComparing: boolean;
  onCompare: (isComparing: boolean) => void;
  shown: ShownText;
  images: ImageUrls;
  language: string | undefined;
  onRetry: () => void;
}

/** 고른 기록의 시각과 글, 지금 글과 견주는 스위치. */
export function VersionPane({
  version,
  isCurrent,
  isOnly,
  isComparing,
  onCompare,
  shown,
  images,
  language,
  onRetry,
}: VersionPaneProps) {
  return (
    <div className="flex h-96 shrink-0 flex-col rounded-control border border-line bg-bg md:h-auto md:min-w-0 md:flex-1 md:shrink">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 pt-4 pb-2">
        <p className="text-muted text-status">
          {isCurrent ? "현재 · " : ""}
          {formatMoment(version.savedAt, Date.now())} · {sourceLabel(version)}
        </p>
        {!isOnly && (
          <SwitchField isOn={isComparing} label="지금 글과 달라진 곳 보기" onChange={onCompare} />
        )}
      </div>
      <section
        aria-label="고른 기록의 글"
        className="min-h-0 flex-1 overflow-y-auto"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: 긴 글을 키보드로 밀려면 초점을 받아야 한다
        tabIndex={0}
      >
        <div className="mx-auto flex max-w-140 flex-col gap-6 px-6 pt-2 pb-6">
          {/* 목록에서 두 줄로 줄인 메모를 여기서 모두 보인다. */}
          {version.memo !== undefined && (
            <p className="wrap-anywhere whitespace-pre-line text-status">{version.memo}</p>
          )}
          <OldText images={images} language={language} onRetry={onRetry} text={shown} />
        </div>
      </section>
      {isComparing ? <Legend isCurrent={isCurrent} text={shown} /> : null}
    </div>
  );
}

/** 표시의 뜻과 다른 곳의 수. */
function Legend({ text, isCurrent }: { text: ShownText; isCurrent: boolean }) {
  const changes = text.kind === "ready" ? text.changes : null;
  return (
    <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 border-line border-t px-6 py-3 text-muted text-status">
      {changes !== null && changes.places > 0 && (
        <>
          <span>
            <span className="change-removed">빨간 줄</span> 그때 있던 글
          </span>
          <span>
            <span className="change-added">초록</span> 지금 새로 생긴 글
          </span>
          {changes.hasRestyled ? (
            <span>
              <span className="change-restyled">점선</span> 서식이 바뀐 글
            </span>
          ) : null}
        </>
      )}
      <p role="status">{isCurrent ? CURRENT_MESSAGE : changes && countText(changes.places)}</p>
    </div>
  );
}

const CURRENT_MESSAGE = "지금 글입니다. 앞의 기록을 고르면 달라진 곳이 보입니다.";
const countText = (places: number): string =>
  places === 0 ? "지금 글과 다른 곳이 없습니다." : `${formatCount(places)}곳`;
