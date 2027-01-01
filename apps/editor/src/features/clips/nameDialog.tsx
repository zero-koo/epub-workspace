import { type ReactNode, useId, useState } from "react";
import { countCharacters } from "../../lib/format.js";
import { codeMessage, errorMessage } from "../../lib/messages.js";
import { isComposing } from "../../lib/shortcuts.js";
import { Button } from "../../ui/button.js";
import { Dialog, DialogClose } from "../../ui/dialog.js";
import { TextField } from "../../ui/field.js";

/** docs/REQUIREMENTS.md §7.2. 서버도 다시 본다. */
const MAX_NAME = 50;

export interface NameDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  submitLabel: string;
  /** 지금 이름. 새로 만들 때는 비어 있다. */
  name: string;
  /** 이름 말고 알릴 것. */
  children?: ReactNode;
  /** 던지면 창에 오류의 문구를 남긴다. */
  onSubmit: (name: string) => Promise<void>;
}

/** 상용구의 이름을 적는 창. */
export function NameDialog({
  open,
  onClose,
  title,
  submitLabel,
  name: savedName,
  children,
  onSubmit,
}: NameDialogProps) {
  const formId = useId();
  /** 아직 고치지 않았으면 `null` 이다. */
  const [edited, setEdited] = useState<string | null>(null);
  const [isWorking, setIsWorking] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const name = edited ?? savedName;
  const isTooLong = countCharacters(name.trim()) > MAX_NAME;
  const canSubmit = name.trim() !== "" && !isTooLong && !isWorking;

  const close = () => {
    setEdited(null);
    setFailure(null);
    onClose();
  };
  const submit = async () => {
    setIsWorking(true);
    setFailure(null);
    try {
      await onSubmit(name.trim());
      close();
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
            disabled={!(canSubmit || isWorking)}
            form={formId}
            isPending={isWorking}
            type="submit"
            variant="primary"
          >
            {submitLabel}
          </Button>
        </>
      }
      isDirty={name !== savedName}
      onClose={close}
      open={open}
      title={title}
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          if (canSubmit) {
            void submit();
          }
        }}
      >
        <TextField
          autoComplete="off"
          error={isTooLong ? codeMessage("field-too-long", { field: "clip.name" }) : undefined}
          label="이름"
          limit={MAX_NAME}
          onChange={setEdited}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.key === "Enter" && isComposing(event)) {
              event.preventDefault();
            }
          }}
          value={name}
        />
        {children}
        {failure !== null && (
          <p className="text-danger" role="alert">
            {failure}
          </p>
        )}
      </form>
    </Dialog>
  );
}
