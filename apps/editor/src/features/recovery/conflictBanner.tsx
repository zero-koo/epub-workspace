import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useNavigate } from "@tanstack/react-router";
import type { ChapterSession } from "../../contracts.js";
import { Banner } from "../../ui/banner.js";
import { Button } from "../../ui/button.js";
import { notify } from "../../ui/notices.js";
import { AnswerFailed } from "./answerFailed.js";
import { keepMine, moveMine } from "./answers.js";
import type { RecoveryServer } from "./server.js";
import { useAnswer } from "./useAnswer.js";

export interface ConflictBannerProps {
  server: RecoveryServer;
  session: ChapterSession;
  projectId: Id<"projects">;
  /** 화면에 보이는 챕터 제목. */
  title: string;
}

/** 다른 곳에서 먼저 저장했다(docs/SCREENS.md §9.5). */
export function ConflictBanner({ server, session, projectId, title }: ConflictBannerProps) {
  const { answer, look, failureOf } = useAnswer();
  const about = session.chapterId;
  const navigate = useNavigate();

  const keep = async () => {
    await keepMine(server, session);
    // 누른 버튼이 사라진다.
    session.editor.commands.focus();
  };
  const move = async () => {
    const { chapterId, isOriginalGone } = await moveMine(server, session, { projectId, title });
    const open = async () =>
      await navigate({
        to: "/books/$projectId/chapters/$chapterId",
        params: { projectId, chapterId },
      });
    if (isOriginalGone) {
      notify("내 글을 새 챕터로 두었습니다.");
      await open();
      return;
    }
    notify("내 글을 새 챕터로 두고 다른 곳의 글을 불러왔습니다.", {
      label: "새 챕터 열기",
      run: () => void open(),
    });
    session.editor.commands.focus();
  };

  return (
    <Banner
      actions={
        <>
          <Button
            {...look({ about, choice: "keep" })}
            onClick={() => void answer({ about, choice: "keep" }, keep)}
          >
            내 글로 저장
          </Button>
          <Button
            {...look({ about, choice: "move" })}
            onClick={() => void answer({ about, choice: "move" }, move)}
          >
            내 글은 새 챕터로 두고 불러오기
          </Button>
        </>
      }
      title="이 챕터가 다른 탭이나 기기에서 먼저 저장되었습니다."
      tone="warning"
    >
      <p>지금 화면의 글은 아직 저장되지 않았습니다.</p>
      <AnswerFailed message={failureOf(about)} />
    </Banner>
  );
}
