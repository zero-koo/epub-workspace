import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { BodyImage } from "@epub/backend/convex/assets.js";
import { CatchBoundary, type ErrorComponentProps } from "@tanstack/react-router";
import { useConvexAuth, useConvexConnectionState, usePaginatedQuery } from "convex/react";
import { ImagePlus } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { PanelProps } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { Button } from "../../ui/button.js";
import { Drawer } from "../../ui/dialog.js";
import { ProgressBar } from "../../ui/progressBar.js";
import { Empty, Failure, Loading, Skeleton } from "../../ui/states.js";
import type { ImageUrls } from "../writing/imageUrls.js";
import type { Shelf } from "./shelf.js";
import { IMAGE_TYPES } from "./uploadRules.js";
import type { Upload } from "./uploads.js";

const PAGE = 50;
const DAY = 24 * 60 * 60 * 1000;
/** 서버의 정리 작업이 고아 이미지를 지우는 때(docs/ARCHITECTURE.md §5.7). */
const KEPT_DAYS = 30;
const GRID = "grid grid-cols-3 gap-2";

export interface ImageDrawerProps extends PanelProps {
  projectId: Id<"projects">;
  shelf: Shelf;
  /** 넣을 원고가 없으면 `null` 이다. */
  onInsert: ((assetId: Id<"assets">) => void) | null;
}

/** 이미지 서랍(docs/SCREENS.md §14). */
export function ImageDrawer({ open, onClose, projectId, shelf, onInsert }: ImageDrawerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { isAuthenticated } = useConvexAuth();
  const notLoaded = useCallback(
    ({ reset }: ErrorComponentProps) => (
      <Failure
        message="이미지를 불러오지 못했습니다. 글은 그대로 있습니다."
        onRetry={() => {
          reset();
          // 누른 버튼이 사라진다.
          buttonRef.current?.focus();
        }}
      />
    ),
    [],
  );
  return (
    <Drawer
      footer={
        <Button onClick={() => inputRef.current?.click()} ref={buttonRef} variant="primary">
          <ImagePlus aria-hidden={true} size={16} />
          올리기
        </Button>
      }
      onClose={onClose}
      open={open}
      title="이미지"
    >
      <input
        accept={IMAGE_TYPES.join(",")}
        aria-hidden={true}
        className="hidden"
        multiple={true}
        onChange={({ currentTarget }) => {
          shelf.uploads.add([...(currentTarget.files ?? [])]);
          // 같은 파일을 다시 골라도 알린다.
          currentTarget.value = "";
        }}
        ref={inputRef}
        tabIndex={-1}
        type="file"
      />
      <div className="flex flex-col gap-4">
        <UploadList focusRef={buttonRef} uploads={shelf.uploads} />
        {/* 여기서 받지 않으면 로그인이 풀렸을 때 옆의 창까지 함께 사라진다. */}
        <CatchBoundary errorComponent={notLoaded} getResetKey={() => String(isAuthenticated)}>
          <ImageGrid onInsert={onInsert} projectId={projectId} urls={shelf.urls} />
        </CatchBoundary>
      </div>
    </Drawer>
  );
}

interface UploadListProps {
  uploads: Shelf["uploads"];
  /** 누른 버튼이 사라지면 초점이 갈 곳. */
  focusRef: { readonly current: HTMLElement | null };
}

function UploadList({ uploads, focusRef }: UploadListProps) {
  const current = useSyncExternalStore(uploads.subscribe, uploads.current);
  const failed = current.filter(({ state }) => state.kind === "failed");
  const retriable = failed.filter(({ state }) => state.kind === "failed" && state.canRetry);
  if (current.length === 0) {
    return null;
  }
  const after = (run: (ids: string[]) => void, chosen: readonly Upload[]) => () => {
    run(chosen.map(({ id }) => id));
    focusRef.current?.focus();
  };
  return (
    <section aria-label="올리는 이미지" className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {current.map((upload) => (
          <li className="flex flex-col gap-1 wrap-anywhere" key={upload.id}>
            <span>{upload.fileName}</span>
            <Progress upload={upload} />
          </li>
        ))}
      </ul>
      {failed.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {retriable.length > 0 && (
            <Button onClick={after(uploads.retry, retriable)}>다시 시도</Button>
          )}
          <Button onClick={after(uploads.remove, failed)}>목록에서 지우기</Button>
        </div>
      )}
    </section>
  );
}

function Progress({ upload: { state, fileName } }: { upload: Upload }) {
  return state.kind === "failed" ? (
    <span className="text-danger text-status" role="alert">
      {state.message}
    </span>
  ) : (
    <ProgressBar
      label={`${fileName} 올리는 중`}
      ratio={state.kind === "sending" ? state.ratio : null}
    />
  );
}

interface ImageGridProps extends Pick<ImageDrawerProps, "onInsert" | "projectId"> {
  urls: ImageUrls;
}

function ImageGrid({ projectId, urls, onInsert }: ImageGridProps) {
  const [now] = useState(() => Date.now());
  const {
    results: images,
    status,
    loadMore,
  } = usePaginatedQuery(api.assets.list, { projectId }, { initialNumItems: PAGE });
  const { isWebSocketConnected } = useConvexConnectionState();
  useEffect(() => {
    if (isWebSocketConnected) {
      urls.retry();
    }
  }, [urls, isWebSocketConnected]);

  const listRef = useRef<HTMLUListElement>(null);
  const askedFrom = useRef<number | null>(null);
  // 마지막까지 받으면 누른 「더 보기」가 사라진다. 새로 온 첫 이미지로 간다.
  useEffect(() => {
    if (askedFrom.current !== null && images.length > askedFrom.current) {
      listRef.current?.children[askedFrom.current]?.querySelector("button")?.focus();
      askedFrom.current = null;
    }
  }, [images.length]);

  if (status === "LoadingFirstPage") {
    return (
      <Loading label="이미지를 불러오는 중">
        <div className={GRID}>
          {SKELETONS.map((id) => (
            <Skeleton className="aspect-square" key={id} />
          ))}
        </div>
      </Loading>
    );
  }
  if (images.length === 0) {
    return (
      <Empty
        hint="PNG, JPEG, WebP, GIF, SVG를 한 번에 50장까지 올릴 수 있습니다."
        title="올린 이미지가 없습니다."
      />
    );
  }
  return (
    <>
      <p className="text-muted">
        {onInsert === null
          ? "지금은 이미지를 넣을 수 있는 원고가 없습니다."
          : "누르면 원고의 커서 자리에 들어갑니다."}
      </p>
      <ul className={GRID} ref={listRef}>
        {images.map((image, index) => (
          <li key={image.assetId}>
            <Tile image={image} now={now} number={index + 1} onInsert={onInsert} urls={urls} />
          </li>
        ))}
      </ul>
      {status !== "Exhausted" && (
        <div className="flex justify-center">
          <Button
            isPending={status === "LoadingMore"}
            onClick={() => {
              askedFrom.current = images.length;
              loadMore(PAGE);
            }}
          >
            더 보기
          </Button>
        </div>
      )}
    </>
  );
}

/** 받기 전에 자리를 잡는 크기. 보이는 크기는 칸이 정한다. */
const THUMBNAIL = 120;
const SKELETONS = ["a", "b", "c", "d", "e", "f"];

interface TileProps extends Pick<ImageGridProps, "onInsert" | "urls"> {
  image: BodyImage;
  number: number;
  now: number;
}

function Tile({ image: { assetId, orphanedAt }, number, now, onInsert, urls }: TileProps) {
  const known = useSyncExternalStore(urls.subscribe, urls.current);
  useEffect(() => urls.want(assetId), [urls, assetId]);
  return (
    <button
      className="flex w-full flex-col gap-1 rounded-control text-left disabled:opacity-50"
      disabled={onInsert === null}
      onClick={() => onInsert?.(assetId)}
      type="button"
    >
      <span className="sr-only">{formatCount(number)}번째 이미지 넣기</span>
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: 주소가 죽은 것을 아는 이벤트이고 작가가 누르는 것이 아니다 */}
      <img
        alt=""
        className="aspect-square w-full rounded-control border border-control bg-bg object-contain"
        decoding="async"
        height={THUMBNAIL}
        loading="lazy"
        onError={() => urls.broken(assetId)}
        src={known.get(assetId)}
        width={THUMBNAIL}
      />
      {orphanedAt !== undefined && (
        <span className="text-muted text-status">{leftText(orphanedAt, now)}</span>
      )}
    </button>
  );
}

/** 「12일 뒤 지워짐」. 정리 작업은 하루 한 번 돌아 때가 지나도 잠깐 남아 있다. 서랍을 연 뒤에 빠진 것도 있다. */
export function leftText(orphanedAt: number, now: number): string {
  const days = Math.min(Math.ceil((orphanedAt - now) / DAY), 0) + KEPT_DAYS;
  return days > 0 ? `${days}일 뒤 지워짐` : "곧 지워짐";
}
