import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useMutation } from "convex/react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { PanelProps } from "../../contracts.js";
import { errorMessage } from "../../lib/messages.js";
import { Button } from "../../ui/button.js";
import { DialogClose, Drawer } from "../../ui/dialog.js";
import { notify } from "../../ui/notices.js";
import { ALL_FIELDS, type BookForm, errorsOf, fieldsOf, isEdited, startForm } from "./bookForm.js";
import { BookLoader } from "./bookLoader.js";
import { useCoverUpload } from "./coverUpload.js";

export interface BookInfoProps extends PanelProps {
  projectId: Id<"projects">;
}

/** 책 정보 서랍(docs/SCREENS.md §13.1). */
export function BookInfo(props: BookInfoProps) {
  // 서재는 부품 하나로 여러 책을 연다.
  return <BookInfoDrawer key={props.projectId} {...props} />;
}

function BookInfoDrawer({ open, onClose, projectId }: BookInfoProps) {
  const saveBook = useMutation(api.projects.save);
  const isShown = useIsShown(open);
  const cover = useCoverUpload(projectId, isShown);
  const [form, setForm] = useState<BookForm | null>(null);
  const [step, setStep] = useState<"editing" | "saving" | { failed: string }>("editing");
  const bodyRef = useRef<HTMLDivElement>(null);
  const isSaving = step === "saving";
  /** 보낸 뒤에는 버릴 수 없다. 닫아도 저장이 이어지고, 실패하면 적은 글이 남는다. */
  const isDirty = form !== null && !isSaving && isEdited(form);

  // 닫을 때 비우면 서랍이 사라지는 동안 빈 칸이 보인다.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && step === "editing") {
      setForm(null);
    }
  }

  const close = () => {
    if (!isSaving) {
      setStep("editing");
    }
    cover.dismiss();
    onClose();
  };

  const save = async ({ draft }: BookForm) => {
    if (Object.keys(errorsOf(draft)).length > 0) {
      flushSync(() => setForm((kept) => kept && { ...kept, checked: ALL_FIELDS }));
      bodyRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
      return;
    }
    setStep("saving");
    try {
      await saveBook({ projectId, ...fieldsOf(draft) });
      setStep("editing");
      notify("책 정보를 저장했습니다.");
      if (isShown.current) {
        onClose();
      }
    } catch (error) {
      setStep({ failed: errorMessage(error) });
      if (!isShown.current) {
        notify("책 정보를 저장하지 못했습니다. 책 정보를 열어 다시 저장해 주세요.");
      }
    }
  };

  return (
    <Drawer
      footer={
        <>
          {typeof step === "object" && (
            <p className="w-full text-danger" role="alert">
              {step.failed}
            </p>
          )}
          <DialogClose>그만두기</DialogClose>
          <Button
            disabled={form === null}
            isPending={isSaving}
            onClick={() => form && void save(form)}
            variant="primary"
          >
            저장
          </Button>
        </>
      }
      isDirty={isDirty}
      onClose={close}
      open={open}
      title="책 정보"
    >
      <div ref={bodyRef}>
        <BookLoader
          cover={cover}
          form={form}
          isDirty={isDirty}
          isSaving={isSaving}
          onForm={setForm}
          onLeave={close}
          onStart={(base) => setForm(startForm(base))}
          projectId={projectId}
        />
      </div>
    </Drawer>
  );
}

/** 기다린 뒤에 서랍이 아직 열려 있는지 본다. 부모도 서랍을 닫고, 그 자리에 다른 창을 연다. */
function useIsShown(open: boolean): RefObject<boolean> {
  const isShown = useRef(open);
  useLayoutEffect(() => {
    isShown.current = open;
    return () => {
      isShown.current = false;
    };
  }, [open]);
  return isShown;
}
