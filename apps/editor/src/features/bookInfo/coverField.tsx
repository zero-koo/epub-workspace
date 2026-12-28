import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useAction } from "convex/react";
import { ImagePlus } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "../../ui/button.js";
import { ProgressBar } from "../../ui/progressBar.js";
import { COVER_TYPES, type CoverUpload } from "./coverUpload.js";

interface CoverFieldProps {
  /** 표지가 없으면 `null` 이다. */
  assetId: Id<"assets"> | null;
  cover: CoverUpload;
}

/** 표지. 누르거나 끌어 놓아 올리고, 올리거나 빼는 즉시 저장한다. */
export function CoverField({ assetId, cover: { step, upload, remove } }: CoverFieldProps) {
  const { url, hasFailed, onBroken, onReload } = useCoverUrl(assetId);
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const isWorking = step.kind === "working";
  const isOver = useFileDrop(isWorking ? null : upload);
  const choose = () => {
    if (!isWorking) {
      inputRef.current?.click();
    }
  };

  return (
    <section
      aria-label="표지"
      className={`flex gap-4 rounded-control outline-dashed outline-2 outline-offset-4 ${isOver ? "outline-focus" : "outline-transparent"}`}
    >
      <button
        aria-disabled={isWorking}
        aria-label={assetId === null ? "표지 올리기" : "표지 바꾸기"}
        className="flex aspect-2/3 w-24 shrink-0 items-center justify-center overflow-hidden rounded-cover border border-control bg-panel text-muted hover:bg-selected"
        onClick={choose}
        ref={buttonRef}
        type="button"
      >
        {url === null ? (
          <ImagePlus aria-hidden={true} size={18} />
        ) : (
          // biome-ignore lint/a11y/noNoninteractiveElementInteractions: 작가의 동작이 아니라 그림이 열렸는지를 듣는다
          <img
            alt="지금 표지"
            className="size-full object-contain"
            height={144}
            onError={onBroken}
            src={url}
            width={96}
          />
        )}
      </button>
      <input
        accept={COVER_TYPES.join(",")}
        aria-hidden={true}
        className="hidden"
        onChange={({ currentTarget }) => {
          const file = currentTarget.files?.[0];
          if (file !== undefined) {
            upload(file);
          }
          // 같은 파일을 다시 골라도 알린다.
          currentTarget.value = "";
        }}
        ref={inputRef}
        tabIndex={-1}
        type="file"
      />
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <p className="font-medium">표지</p>
        <p className="text-muted text-status">
          누르거나 파일을 끌어 놓으세요. PNG, JPEG, WebP, 10 MB까지. 바로 저장됩니다.
        </p>
        {hasFailed ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-danger text-status" role="alert">
              지금 표지를 불러오지 못했습니다. 표지는 책에 그대로 있습니다.
            </p>
            <Button
              onClick={() => {
                onReload();
                buttonRef.current?.focus();
              }}
            >
              표지 다시 불러오기
            </Button>
          </div>
        ) : null}
        {isWorking && (
          <div className="w-full" role="status">
            <p className="mb-1 text-status">{step.label}</p>
            <ProgressBar label={step.label} ratio={step.ratio} />
          </div>
        )}
        {step.kind === "failed" && (
          <p className="text-danger text-status" role="alert">
            {step.message}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {step.kind === "failed" && step.retry !== null && (
            <Button
              onClick={() => {
                step.retry?.();
                buttonRef.current?.focus();
              }}
            >
              다시 시도
            </Button>
          )}
          {assetId !== null && (
            <Button
              disabled={isWorking}
              onClick={() => {
                remove();
                buttonRef.current?.focus();
              }}
            >
              표지 빼기
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

/** 새로 받은 주소도 열리지 않으면 파일이 없는 것이다. 이 안에는 또 받지 않는다. */
const REFRESH_AFTER_MS = 60_000;

/** 표지를 읽는 주소. 15분 뒤에 죽으므로 열리지 않으면 새로 받는다. */
function useCoverUrl(assetId: Id<"assets"> | null) {
  const getUrls = useAction(api.assets.getUrls);
  /** 마지막으로 받은 답. `url` 이 `null` 이면 받지 못했거나 열리지 않는다. */
  const [answer, setAnswer] = useState<{ id: Id<"assets">; url: string | null } | null>(null);
  const receivedAt = useRef(0);
  // 기다리는 사이에 표지가 바뀌었으면 답의 `id` 가 달라 보이지 않는다.
  const current = answer?.id === assetId ? answer : null;

  const load = async (id: Id<"assets">) => {
    try {
      const [url = null] = await getUrls({ assetIds: [id] });
      receivedAt.current = Date.now();
      setAnswer({ id, url });
    } catch {
      setAnswer({ id, url: null });
    }
  };
  const loadFirst = useEffectEvent(load);
  useEffect(() => {
    if (assetId !== null) {
      void loadFirst(assetId);
    }
  }, [assetId]);

  return {
    url: current?.url ?? null,
    hasFailed: current?.url === null,
    onReload: () => {
      setAnswer(null);
      if (assetId !== null) {
        void load(assetId);
      }
    },
    onBroken: () => {
      if (assetId === null) {
        return;
      }
      if (Date.now() - receivedAt.current >= REFRESH_AFTER_MS) {
        void load(assetId);
      } else {
        setAnswer({ id: assetId, url: null });
      }
    },
  };
}

const hasFiles = ({ dataTransfer }: DragEvent): boolean =>
  dataTransfer?.types.includes("Files") ?? false;

/**
 * 서랍이 열려 있는 동안 창 어디에 놓아도 표지로 받는다. 표지 자리에서만 받으면 조금 빗나간 파일을 브라우저가 열어
 * 고치던 화면을 떠난다. 끄는 동안 `true` 다. 받을 수 없을 때는 `onFile` 이 `null` 이고 커서로 알린다.
 */
function useFileDrop(onFile: ((file: File) => void) | null): boolean {
  const [isOver, setIsOver] = useState(false);
  const onDrop = useEffectEvent((event: DragEvent) => {
    const file = event.dataTransfer?.files[0];
    if (hasFiles(event)) {
      event.preventDefault();
      setIsOver(false);
      if (file !== undefined) {
        onFile?.(file);
      }
    }
  });
  const onOver = useEffectEvent((event: DragEvent) => {
    if (hasFiles(event) && event.dataTransfer) {
      event.preventDefault();
      event.dataTransfer.dropEffect = onFile === null ? "none" : "copy";
      setIsOver(onFile !== null);
    }
  });
  useEffect(() => {
    const over = (event: DragEvent) => onOver(event);
    const leave = ({ relatedTarget }: DragEvent) => {
      if (relatedTarget === null) {
        setIsOver(false);
      }
    };
    const drop = (event: DragEvent) => onDrop(event);
    document.addEventListener("dragover", over);
    document.addEventListener("dragleave", leave);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragover", over);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("drop", drop);
    };
  }, []);
  return isOver;
}
