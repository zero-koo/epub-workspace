import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useState } from "react";
import { errorMessage } from "../../lib/messages.js";
import { Button } from "../../ui/button.js";
import { Empty } from "../../ui/states.js";

/** 챕터가 하나도 없는 책(docs/SCREENS.md §9.7). */
export function NoChapters({ projectId }: { projectId: Id<"projects"> }) {
  const create = useMutation(api.chapters.create);
  const navigate = useNavigate();
  const [step, setStep] = useState<"ready" | "making" | { failed: string }>("ready");

  const make = async () => {
    setStep("making");
    try {
      const chapterId = await create({ projectId, title: "1화" });
      await navigate({
        to: "/books/$projectId/chapters/$chapterId",
        params: { projectId, chapterId },
      });
    } catch (error) {
      setStep({ failed: errorMessage(error) });
    }
  };

  return (
    <>
      <Empty title="챕터가 없습니다.">
        <Button isPending={step === "making"} onClick={() => void make()} variant="primary">
          새 챕터
        </Button>
      </Empty>
      {typeof step === "object" && (
        <p className="text-center text-danger" role="alert">
          {step.failed}
        </p>
      )}
    </>
  );
}
