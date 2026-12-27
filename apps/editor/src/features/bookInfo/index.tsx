import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useMutation } from "convex/react";
import { useRef, useState } from "react";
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
  const cover = useCoverUpload(projectId);
  const [form, setForm] = useState<BookForm | null>(null);
  const [step, setStep] = useState<"editing" | "saving" | { failed: string }>("editing");
  const bodyRef = useRef<HTMLDivElement>(null);
  const isSaving = step === "saving";
  /** 닫으면 바뀐다. 저장하는 중에 닫았으면 뒤에 연 창을 닫지 않는다. */
  const visit = useRef(Symbol("visit"));

  // 닫을 때 비우면 서랍이 사라지는 동안 빈 칸이 보인다.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(null);
      setStep("editing");
    }
  }

  const close = () => {
    visit.current = Symbol("visit");
    onClose();
  };

  const save = async ({ draft }: BookForm) => {
    if (Object.keys(errorsOf(draft)).length > 0) {
      flushSync(() => setForm((kept) => kept && { ...kept, checked: ALL_FIELDS }));
      bodyRef.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
      return;
    }
    setStep("saving");
    const started = visit.current;
    try {
      await saveBook({ projectId, ...fieldsOf(draft) });
      notify("책 정보를 저장했습니다.");
      if (visit.current === started) {
        close();
      }
    } catch (error) {
      if (visit.current === started) {
        setStep({ failed: errorMessage(error) });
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
      isDirty={form !== null && isEdited(form)}
      onClose={close}
      open={open}
      title="책 정보"
    >
      <div ref={bodyRef}>
        <BookLoader
          cover={cover}
          form={form}
          isEdited={form !== null && isEdited(form)}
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
