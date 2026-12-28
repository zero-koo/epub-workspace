import type { Editor } from "@tiptap/core";
import { codeMessage } from "../../lib/messages.js";
import { Banner } from "../../ui/banner.js";
import { Button } from "../../ui/button.js";
import type { Rejection } from "./autosaver.js";
import { dropImages } from "./dropImages.js";

interface RejectedBannerProps {
  rejection: Rejection;
  editor: Editor;
}

/** 서버가 본문을 거절했다(docs/SCREENS.md §16.1). 서버가 받을 때까지 남는다. */
export function RejectedBanner({ rejection, editor }: RejectedBannerProps) {
  const ids = "ids" in rejection ? rejection.ids : null;
  const drop = () => {
    dropImages(editor, ids ?? []);
    editor.commands.focus();
  };
  return (
    <Banner
      actions={ids !== null && <Button onClick={drop}>그 이미지 빼기</Button>}
      title="저장할 수 없습니다."
      tone="danger"
    >
      {codeMessage(rejection.code, ids === null ? {} : { imageCount: ids.length })}
    </Banner>
  );
}
