import "./images.css";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Editor } from "@tiptap/core";
import { useConvex } from "convex/react";
import { useEffect, useLayoutEffect } from "react";
import type { PanelProps } from "../../contracts.js";
import { ImageDrawer } from "./drawer.js";
import { ImageMenu } from "./imageMenu.js";
import { insertImage } from "./placement.js";
import { convexImageServer } from "./server.js";
import { shelfOf } from "./shelf.js";
import { UploadPlaces } from "./uploadPlaces.js";

export interface ImagesProps extends PanelProps {
  /** 열려 있는 챕터가 없으면 `null` 이다. */
  editor: Editor | null;
  projectId: Id<"projects">;
}

/** 원고의 이미지와 이미지 서랍(docs/SCREENS.md §9.2, §14). */
export function Images({ editor, projectId, open, onClose }: ImagesProps) {
  const convex = useConvex();
  useKeepDroppedFiles();
  useLayoutEffect(() => {
    editor?.storage.imageEditing.connect(convexImageServer(convex, projectId));
  }, [editor, convex, projectId]);

  return (
    <>
      <ImageDrawer
        onClose={onClose}
        onInsert={
          editor?.isEditable
            ? (assetId) => {
                insertImage(editor, assetId);
                onClose();
                editor.commands.focus();
              }
            : null
        }
        open={open}
        projectId={projectId}
        shelf={shelfOf(convex, projectId)}
      />
      {editor !== null && (
        <>
          <UploadPlaces editor={editor} />
          <ImageMenu editor={editor} />
        </>
      )}
    </>
  );
}

/** 원고 밖에 파일을 놓으면 브라우저가 편집기를 떠나 그 파일을 연다. */
function useKeepDroppedFiles(): void {
  useEffect(() => {
    const refuse = (event: DragEvent) => {
      if (!event.defaultPrevented && event.dataTransfer?.types.includes("Files")) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "none";
      }
    };
    globalThis.addEventListener("dragover", refuse);
    globalThis.addEventListener("drop", refuse);
    return () => {
      globalThis.removeEventListener("dragover", refuse);
      globalThis.removeEventListener("drop", refuse);
    };
  }, []);
}
