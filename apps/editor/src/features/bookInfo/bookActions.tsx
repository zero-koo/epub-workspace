import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { useState } from "react";
import { errorMessage } from "../../lib/messages.js";
import { titleAsObject } from "../../lib/particle.js";
import { Button, ButtonLink } from "../../ui/button.js";
import { ConfirmDialog } from "../../ui/dialog.js";
import { notify } from "../../ui/notices.js";
import { restoreFailure } from "../trash/restore.js";
import { saveBook } from "../writing/session.js";

interface BookActionsProps {
  projectId: Id<"projects">;
  title: string;
  /** 새로 쓴 책이면 `null` 이다. */
  importId: Id<"imports"> | null;
  isDirty: boolean;
  onLeave: () => void;
}

/** 서랍을 떠나는 일. 저장하지 않은 입력이 있으면 먼저 묻는다. */
export function BookActions({ projectId, title, importId, isDirty, onLeave }: BookActionsProps) {
  const move = useMutation(api.trash.move);
  const restore = useMutation(api.trash.restore);
  const navigate = useNavigate();
  const [step, setStep] = useState<"ready" | "moving" | { failed: string }>("ready");
  const [asking, setAsking] = useState<"report" | "trash" | null>(null);

  const bringBack = async () => {
    try {
      await restore({ projectId });
    } catch (error) {
      // 「되돌리기」를 누를 때는 서랍이 없다. 까닭을 남길 자리가 알림뿐이다.
      notify(restoreFailure(error), {
        label: "휴지통 보기",
        run: () => void navigate({ to: "/trash" }),
      });
    }
  };
  const moveToTrash = async () => {
    setStep("moving");
    try {
      await saveBook(projectId);
      await move({ projectId });
    } catch (error) {
      setStep({ failed: errorMessage(error) });
      return;
    }
    onLeave();
    notify(`${titleAsObject(title)} 휴지통으로 옮겼습니다.`, {
      label: "되돌리기",
      run: () => void bringBack(),
    });
    await navigate({ to: "/" });
  };
  const openReport = async () => {
    if (importId !== null) {
      onLeave();
      await navigate({ to: "/imports/$importId", params: { importId } });
    }
  };

  return (
    <div className="flex flex-col items-start gap-3 border-line border-t pt-4">
      {importId !== null && (
        <>
          <p className="text-muted">
            이 책은 원래 책의 목차를 씁니다. 챕터를 옮기거나 지우면 목차도 따라 바뀝니다.
          </p>
          <ButtonLink
            onClick={(event) => {
              if (isDirty) {
                event.preventDefault();
                setAsking("report");
              }
            }}
            params={{ importId }}
            to="/imports/$importId"
          >
            가져오기 보고서
          </ButtonLink>
        </>
      )}
      <Button
        isPending={step === "moving"}
        onClick={() => {
          if (isDirty) {
            setAsking("trash");
          } else {
            void moveToTrash();
          }
        }}
      >
        휴지통으로 옮기기
      </Button>
      {typeof step === "object" && (
        <p className="text-danger" role="alert">
          {step.failed}
        </p>
      )}
      <ConfirmDialog
        cancelLabel="계속 고치기"
        confirmLabel="버리기"
        onClose={() => setAsking(null)}
        onConfirm={() => void (asking === "trash" ? moveToTrash() : openReport())}
        open={asking !== null}
        title="저장하지 않은 내용이 있습니다."
      />
    </div>
  );
}
