import { api } from "@epub/backend/convex/_generated/api.js";
import type { Doc } from "@epub/backend/convex/_generated/dataModel.js";
import { BASIC_STYLE, type BookStyle, isSameStyle } from "@epub/epub/book-style";
import { useMutation } from "convex/react";
import { useState } from "react";
import type { ChapterSession, PanelProps } from "../../contracts.js";
import { errorMessage } from "../../lib/messages.js";
import { Button } from "../../ui/button.js";
import { Dialog, DialogClose } from "../../ui/dialog.js";
import { notify } from "../../ui/notices.js";
import { useIsShown } from "../../ui/useIsShown.js";
import { useOpenings } from "../../ui/useOpenings.js";
import type { ImageUrls } from "../writing/imageUrls.js";
import { Settings } from "./settings.js";
import { StylePreview } from "./stylePreview.js";

export interface BookStyleSettingsProps extends PanelProps {
  project: Pick<Doc<"projects">, "_id" | "language" | "style">;
  /** 미리 볼 챕터. */
  session: ChapterSession | null;
  images: ImageUrls;
}

/** 책 스타일을 고르는 큰 창(docs/SCREENS.md §13.3). */
export function BookStyleSettings(props: BookStyleSettingsProps) {
  const openings = useOpenings(props.open);
  return openings > 0 && <StyleWindow {...props} key={openings} />;
}

/** 열 때마다 새로 만든다. 고르다 만 것이 남지 않는다. */
function StyleWindow({ project, session, images, open, onClose }: BookStyleSettingsProps) {
  const saveBook = useMutation(api.projects.save);
  const isShown = useIsShown(open);
  const saved = project.style ?? BASIC_STYLE;
  /** 고르기 전에는 `null` 이고 저장된 것을 따른다. */
  const [draft, setDraft] = useState<BookStyle | null>(null);
  const [step, setStep] = useState<"choosing" | "saving" | { failed: string }>("choosing");
  const style = draft ?? saved;
  const isSaving = step === "saving";

  const save = async () => {
    setStep("saving");
    try {
      await saveBook({ projectId: project._id, style });
      notify("책 스타일을 저장했습니다.");
      if (isShown.current) {
        onClose();
      }
    } catch (error) {
      setStep({ failed: errorMessage(error) });
      if (!isShown.current) {
        notify("책 스타일을 저장하지 못했습니다. 책 스타일을 열어 다시 골라 주세요.");
      }
    }
  };

  return (
    <Dialog
      footer={
        <>
          {typeof step === "object" && (
            <p className="w-full text-danger" role="alert">
              {step.failed}
            </p>
          )}
          <div className="mr-auto max-sm:w-full">
            <Button disabled={isSaving} onClick={() => setDraft(null)} variant="quiet">
              처음 스타일로 되돌리기
            </Button>
          </div>
          <DialogClose>그만두기</DialogClose>
          <Button isPending={isSaving} onClick={() => void save()} variant="primary">
            저장
          </Button>
        </>
      }
      isDirty={!(isSaving || isSameStyle(style, saved))}
      onClose={onClose}
      open={open}
      size="large"
      title="책 스타일"
    >
      <div className="-mb-6 -mx-6 flex flex-col border-line border-t md:h-[calc(100%+1.5rem)] md:flex-row">
        {/* 보낸 뒤에 고친 것은 저장되지 않은 채 창이 닫힌다. */}
        <div className="min-w-0 flex-1 px-6 py-4 md:overflow-y-auto" inert={isSaving}>
          <Settings onChange={setDraft} style={style} />
        </div>
        <div className="h-170 shrink-0 border-line border-t md:h-full md:w-85 md:border-t-0 md:border-l">
          <StylePreview
            images={images}
            language={project.language}
            session={session}
            style={style}
          />
        </div>
      </div>
    </Dialog>
  );
}
