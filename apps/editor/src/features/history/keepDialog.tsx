import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useConvex } from "convex/react";
import { useState } from "react";
import type { PanelProps } from "../../contracts.js";
import { countCharacters } from "../../lib/format.js";
import { codeMessage, errorMessage } from "../../lib/messages.js";
import { Button } from "../../ui/button.js";
import { Dialog, DialogClose } from "../../ui/dialog.js";
import { TextArea } from "../../ui/field.js";
import { keepVersion, UNSAVED_MESSAGES } from "./actions.js";
import type { Hold } from "./hold.js";

/** docs/REQUIREMENTS.md §7.1. 서버도 막는다. */
const MEMO_LIMIT = 500;

export interface KeepDialogProps extends PanelProps {
  chapterId: Id<"chapters">;
  /** `null` 이면 저장하지 못한 글을 보내는 중이다. */
  hold: Hold | null;
  /** 작가가 보고 있는 글의 버전. */
  seen: number;
  /** 끝난 뒤에 창을 닫는다. */
  onKept: () => Promise<void> | void;
}

/** 메모를 붙여 지금 글을 기록으로 남긴다. */
export function KeepDialog({ chapterId, hold, seen, open, onClose, onKept }: KeepDialogProps) {
  const convex = useConvex();
  const [memo, setMemo] = useState("");
  const [isWorking, setIsWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** 다른 곳에서 먼저 저장한 버전. 알린 뒤에 다시 누르면 그 글을 남긴다. */
  const [overtakenBy, setOvertakenBy] = useState<number | null>(null);
  const isTooLong = countCharacters(memo) > MEMO_LIMIT;

  const keep = async () => {
    if (hold === null) {
      return;
    }
    setIsWorking(true);
    setFailure(null);
    try {
      const target = { convex, hold, chapterId, seen: overtakenBy ?? seen };
      const result = await keepVersion(target, memo.trim());
      switch (result.kind) {
        case "kept":
          await onKept();
          break;
        case "stale":
          setOvertakenBy(result.version);
          setFailure("다른 곳에서 바뀌었습니다. 다시 누르면 바뀐 글을 기록으로 남깁니다.");
          break;
        case "unsaved":
          setFailure(UNSAVED_MESSAGES[result.reason]);
          break;
      }
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setIsWorking(false);
    }
  };

  return (
    <Dialog
      footer={
        <>
          <DialogClose>그만두기</DialogClose>
          <Button
            disabled={isTooLong}
            isPending={isWorking || hold === null}
            onClick={() => void keep()}
            variant="primary"
          >
            기록 남기기
          </Button>
        </>
      }
      isDirty={memo !== ""}
      onClose={onClose}
      open={open}
      title="기록 남기기"
    >
      <div className="flex flex-col gap-3">
        <TextArea
          error={isTooLong ? codeMessage("memo-too-long") : undefined}
          hint="지금 글을 기록으로 남깁니다. 메모는 비워 두어도 됩니다. 직접 남긴 기록은 저절로 지워지지 않습니다."
          label="메모"
          limit={MEMO_LIMIT}
          onChange={setMemo}
          value={memo}
        />
        {failure !== null && (
          <p className="text-danger" role="alert">
            {failure}
          </p>
        )}
      </div>
    </Dialog>
  );
}
