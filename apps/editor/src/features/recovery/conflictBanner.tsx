import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { ChapterSession } from "../../contracts.js";
import { Banner } from "../../ui/banner.js";
import { Button } from "../../ui/button.js";
import { notify } from "../../ui/notices.js";
import { answerFailure, keepMine, type MovedText, moveMine } from "./answers.js";
import type { RecoveryServer } from "./server.js";

export interface ConflictBannerProps {
  server: RecoveryServer;
  session: ChapterSession;
  projectId: Id<"projects">;
  /** 화면에 보이는 챕터 제목. */
  title: string;
}

type Step = { kind: "asking"; failure?: string } | { kind: "working"; on: "keep" | "move" };

/** 다른 곳에서 먼저 저장했다(docs/SCREENS.md §9.5). */
export function ConflictBanner({ server, session, projectId, title }: ConflictBannerProps) {
  const [step, setStep] = useState<Step>({ kind: "asking" });
  const moved = useRef<MovedText | null>(null);
  const navigate = useNavigate();
  const working = step.kind === "working" ? step.on : null;

  const answer = async (on: "keep" | "move", run: () => Promise<void>) => {
    setStep({ kind: "working", on });
    try {
      await run();
      // 누른 버튼이 사라진다.
      session.editor.commands.focus();
      setStep({ kind: "asking" });
    } catch (error) {
      setStep({ kind: "asking", failure: answerFailure(error) });
    }
  };
  const move = async () => {
    const chapterId = await moveMine(server, session, {
      ...{ projectId, title, moved: moved.current },
      onMoved: (made) => {
        moved.current = made;
      },
    });
    moved.current = null;
    notify("내 글을 새 챕터로 두고 다른 곳의 글을 불러왔습니다.", {
      label: "새 챕터 열기",
      run: () =>
        void navigate({
          to: "/books/$projectId/chapters/$chapterId",
          params: { projectId, chapterId },
        }),
    });
  };

  return (
    <Banner
      actions={
        <>
          <Button
            disabled={working === "move"}
            isPending={working === "keep"}
            onClick={() => void answer("keep", async () => await keepMine(server, session))}
          >
            내 글로 저장
          </Button>
          <Button
            disabled={working === "keep"}
            isPending={working === "move"}
            onClick={() => void answer("move", move)}
          >
            내 글은 새 챕터로 두고 불러오기
          </Button>
        </>
      }
      title="이 챕터가 다른 탭이나 기기에서 먼저 저장되었습니다."
      tone="warning"
    >
      <p>지금 화면의 글은 아직 저장되지 않았습니다.</p>
      {step.kind === "asking" && step.failure !== undefined && (
        <p className="mt-1 text-danger" role="alert">
          {step.failure}
        </p>
      )}
    </Banner>
  );
}
