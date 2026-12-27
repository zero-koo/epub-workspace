import { useEffect, useEffectEvent, useState } from "react";
import { WINDOW_SELECTOR } from "../../ui/returnFocus.js";

const hasFiles = ({ dataTransfer }: DragEvent): boolean =>
  dataTransfer?.types.includes("Files") ?? false;

/** 화면 어디에나 파일을 놓을 수 있다. 끄는 동안 테두리와 안내를 보인다(docs/SCREENS.md §5). */
export function DropZone({ onFiles }: { onFiles: (files: File[]) => void }) {
  const [isOver, setIsOver] = useState(false);

  const onDrop = useEffectEvent((event: DragEvent) => {
    setIsOver(false);
    if (hasFiles(event) && document.querySelector(WINDOW_SELECTOR) === null) {
      onFiles([...(event.dataTransfer?.files ?? [])]);
    }
  });

  useEffect(() => {
    const over = (event: DragEvent) => {
      if (hasFiles(event)) {
        // 막지 않으면 브라우저가 놓은 파일을 열어 서재를 떠난다.
        event.preventDefault();
        setIsOver(document.querySelector(WINDOW_SELECTOR) === null);
      }
    };
    const leave = ({ relatedTarget }: DragEvent) => {
      if (relatedTarget === null) {
        setIsOver(false);
      }
    };
    const drop = (event: DragEvent) => {
      if (hasFiles(event)) {
        event.preventDefault();
      }
      onDrop(event);
    };
    document.addEventListener("dragover", over);
    document.addEventListener("dragleave", leave);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragover", over);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("drop", drop);
    };
  }, []);

  return isOver ? (
    <div className="pointer-events-none fixed inset-2 z-30 flex items-center justify-center rounded-panel border-2 border-focus border-dashed bg-bg/85">
      <p className="px-4 text-center font-semibold">여기에 놓으면 새 책으로 가져옵니다</p>
    </div>
  ) : null;
}
