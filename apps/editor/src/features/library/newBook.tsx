import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useId, useState } from "react";
import type { PanelProps } from "../../contracts.js";
import { formatLanguage } from "../../lib/format.js";
import { errorMessage } from "../../lib/messages.js";
import { Button } from "../../ui/button.js";
import { Dialog, DialogClose } from "../../ui/dialog.js";
import { SelectField, TextField } from "../../ui/field.js";

const DEFAULT_LANGUAGE = "ko";
/** 여기에 없는 언어는 만든 뒤 책 정보에서 적는다. */
const LANGUAGES = [DEFAULT_LANGUAGE, "en", "ja", "zh-Hans", "zh-Hant"].map((value) => ({
  value,
  label: formatLanguage(value),
}));
const TITLE_LIMIT = 500;

/** 제목과 언어를 묻고 책과 「1화」를 만들어 연다(docs/SCREENS.md §5). */
export function NewBook({ open, onClose }: PanelProps) {
  const createProject = useMutation(api.projects.create);
  const createChapter = useMutation(api.chapters.create);
  const navigate = useNavigate();
  const formId = useId();
  const [title, setTitle] = useState("");
  const [language, setLanguage] = useState(DEFAULT_LANGUAGE);
  const [step, setStep] = useState<"editing" | "untitled" | "making" | { failed: string }>(
    "editing",
  );
  const isMaking = step === "making";

  const close = () => {
    setTitle("");
    setLanguage(DEFAULT_LANGUAGE);
    setStep("editing");
    onClose();
  };

  const openFirstChapter = async (projectId: Id<"projects">) => {
    let chapterId: Id<"chapters">;
    try {
      chapterId = await createChapter({ projectId, title: "1화" });
    } catch {
      // 책은 만들어졌다. 챕터가 없는 책을 열면 거기서 다시 만들 수 있다(docs/SCREENS.md §9.7).
      await navigate({ to: "/books/$projectId", params: { projectId } });
      return;
    }
    await navigate({
      to: "/books/$projectId/chapters/$chapterId",
      params: { projectId, chapterId },
    });
  };

  const make = async () => {
    if (isMaking) {
      return;
    }
    const trimmed = title.trim();
    if (trimmed === "") {
      setStep("untitled");
      return;
    }
    setStep("making");
    try {
      await openFirstChapter(await createProject({ title: trimmed, language }));
    } catch (error) {
      setStep({ failed: errorMessage(error) });
    }
  };

  return (
    <Dialog
      footer={
        <>
          <DialogClose>그만두기</DialogClose>
          <Button form={formId} isPending={isMaking} type="submit" variant="primary">
            만들기
          </Button>
        </>
      }
      // 만드는 동안에는 닫히지 않는다. 닫아도 책은 만들어지고 그 책으로 옮겨 간다.
      isDirty={title !== "" && !isMaking}
      onClose={() => {
        if (!isMaking) {
          close();
        }
      }}
      open={open}
      title="새 책"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate={true}
        onSubmit={(event) => {
          event.preventDefault();
          void make();
        }}
      >
        <TextField
          autoComplete="off"
          error={step === "untitled" ? "제목을 적어 주세요." : undefined}
          label="제목"
          limit={TITLE_LIMIT}
          onChange={(value) => {
            setTitle(value);
            if (step === "untitled") {
              setStep("editing");
            }
          }}
          value={title}
        />
        <SelectField label="언어" onChange={setLanguage} options={LANGUAGES} value={language} />
        {typeof step === "object" && (
          <p className="text-danger" role="alert">
            {step.failed}
          </p>
        )}
      </form>
    </Dialog>
  );
}
