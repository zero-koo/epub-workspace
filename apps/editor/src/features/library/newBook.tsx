import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useId, useRef, useState } from "react";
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
  /** 창을 닫으면 바뀐다. 만드는 중에 닫았으면 책은 서재에 생기고, 그 책으로 옮겨 가지는 않는다. */
  const visit = useRef(Symbol("visit"));

  const close = () => {
    visit.current = Symbol("visit");
    setTitle("");
    setLanguage(DEFAULT_LANGUAGE);
    setStep("editing");
    onClose();
  };

  /** 챕터를 만들지 못해도 책은 만들어졌다. 챕터가 없는 책을 열면 거기서 다시 만든다(docs/SCREENS.md §9.7). */
  const makeFirstChapter = async (projectId: Id<"projects">) => {
    try {
      return await createChapter({ projectId, title: "1화" });
    } catch {
      return null;
    }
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
    const started = visit.current;
    try {
      const projectId = await createProject({ title: trimmed, language });
      const chapterId = await makeFirstChapter(projectId);
      if (visit.current !== started) {
        return;
      }
      await (chapterId === null
        ? navigate({ to: "/books/$projectId", params: { projectId } })
        : navigate({
            to: "/books/$projectId/chapters/$chapterId",
            params: { projectId, chapterId },
          }));
    } catch (error) {
      if (visit.current === started) {
        setStep({ failed: errorMessage(error) });
      }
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
      isDirty={(title !== "" || language !== DEFAULT_LANGUAGE) && !isMaking}
      onClose={close}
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
