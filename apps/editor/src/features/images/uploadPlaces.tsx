import type { Editor } from "@tiptap/core";
import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Button } from "../../ui/button.js";
import { ProgressBar } from "../../ui/progressBar.js";
import type { Upload } from "./uploads.js";

/** 원고에 올리는 이미지마다, 들어갈 자리에 진행 막대나 실패한 까닭을 그린다(docs/SCREENS.md §9.2). */
export function UploadPlaces({ editor }: { editor: Editor }) {
  const { uploads, places } = editor.storage.imageEditing;
  const current = useSyncExternalStore(uploads.subscribe, uploads.current);
  return current.map((upload) => {
    const host = places?.hostOf(upload.id);
    return (
      host !== undefined &&
      createPortal(
        <UploadPlace
          onRemove={() => {
            places?.remove(upload.id);
            editor.commands.focus();
          }}
          onRetry={() => {
            uploads.retry([upload.id]);
            // 누른 버튼이 사라진다.
            editor.commands.focus();
          }}
          upload={upload}
        />,
        host,
        upload.id,
      )
    );
  });
}

interface UploadPlaceProps {
  upload: Upload;
  onRetry: () => void;
  onRemove: () => void;
}

function UploadPlace({ upload: { state, fileName }, onRetry, onRemove }: UploadPlaceProps) {
  if (state.kind !== "failed") {
    return (
      <div className="flex flex-col gap-2 rounded-control border border-line bg-panel p-4">
        <p className="text-muted">이미지 올리는 중</p>
        <ProgressBar
          label={`${fileName} 올리는 중`}
          ratio={state.kind === "sending" ? state.ratio : null}
        />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-control border border-danger bg-danger-bg p-4">
      <div className="wrap-anywhere" role="alert">
        <p className="font-semibold text-danger">이미지를 넣지 못했습니다.</p>
        <p className="text-muted">{fileName}</p>
        <p>{state.message}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {state.canRetry ? <Button onClick={onRetry}>다시 시도</Button> : null}
        <Button onClick={onRemove}>빼기</Button>
      </div>
    </div>
  );
}
