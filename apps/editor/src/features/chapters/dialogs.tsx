import { useId, useState } from "react";
import { countCharacters } from "../../lib/format.js";
import { codeMessage } from "../../lib/messages.js";
import { titleAsObject } from "../../lib/particle.js";
import { isComposing } from "../../lib/shortcuts.js";
import { Button } from "../../ui/button.js";
import { ConfirmDialog, Dialog, DialogClose } from "../../ui/dialog.js";
import { TextField } from "../../ui/field.js";
import { type Chapter, titleOf } from "./chapter.js";

/** docs/REQUIREMENTS.md §7.2. 서버도 다시 본다. */
const MAX_TITLE = 300;

interface ListDialogProps {
  open: boolean;
  onClose: () => void;
}

export interface RenameDialogProps extends ListDialogProps {
  /** 지금 이름. 닫히는 동안에도 남아 있다. */
  name: string;
  label: string;
  onRename: (title: string) => void;
}

export function RenameDialog({ name, label, open, onClose, onRename }: RenameDialogProps) {
  const formId = useId();
  /** 아직 고치지 않았으면 `null` 이다. */
  const [edited, setEdited] = useState<string | null>(null);
  const title = edited ?? name;
  const isTooLong = countCharacters(title) > MAX_TITLE;
  const close = () => {
    setEdited(null);
    onClose();
  };
  return (
    <Dialog
      footer={
        <>
          <DialogClose>그만두기</DialogClose>
          <Button disabled={isTooLong} form={formId} type="submit" variant="primary">
            이름 바꾸기
          </Button>
        </>
      }
      isDirty={title !== name}
      onClose={close}
      open={open}
      title="이름 바꾸기"
    >
      <form
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (!isTooLong) {
            onRename(title);
            close();
          }
        }}
      >
        <TextField
          error={isTooLong ? codeMessage("field-too-long", { field: "title" }) : undefined}
          label={label}
          limit={MAX_TITLE}
          onChange={setEdited}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.key === "Enter" && isComposing(event)) {
              event.preventDefault();
            }
          }}
          value={title}
        />
      </form>
    </Dialog>
  );
}

export interface RemoveDialogProps extends ListDialogProps {
  /** 닫히는 동안에도 남아 있다. */
  chapter: Chapter;
  onRemove: () => Promise<void>;
}

export function RemoveDialog({ chapter, open, onClose, onRemove }: RemoveDialogProps) {
  return (
    <ConfirmDialog
      confirmLabel="챕터 지우기"
      description="본문과 버전 기록이 함께 지워지고 되살릴 수 없습니다."
      onClose={onClose}
      onConfirm={onRemove}
      open={open}
      title={`${titleAsObject(titleOf(chapter))} 지울까요?`}
    />
  );
}
