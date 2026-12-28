import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { ChapterSession } from "../../contracts.js";
import { Button, ButtonLink } from "../../ui/button.js";
import { notify } from "../../ui/notices.js";
import { AnswerFailed } from "./answerFailed.js";
import {
  latestOf,
  type RestoredElsewhere,
  restoreAsBook,
  restoreAsChapter,
  restoreHere,
} from "./answers.js";
import type { Recovering } from "./hooks.js";
import { keyOf, type Offer } from "./offers.js";
import type { Answering } from "./useAnswer.js";

export interface OfferActionsProps {
  recovering: Recovering;
  offer: Offer;
  answering: Answering;
  /** 그 챕터가 열려 있으면 그 자리에 되살린다. 아니면 챕터를 열게 한다. */
  session: ChapterSession | null;
  /** 답이 끝났다. */
  onSettled: (offer: Offer) => void;
}

type Action = "here" | "chapter" | "book" | "discard";

const tellOmitted = (count: number): void => {
  if (count > 0) {
    notify(`이미지 ${count}장은 되살리지 못했습니다.`);
  }
};

/** 제안에 답하는 버튼들(docs/SCREENS.md §9.6 의 표). */
export function OfferActions({
  recovering,
  offer,
  answering,
  session,
  onSettled,
}: OfferActionsProps) {
  const { store, tabs, recorder } = recovering;
  const { draft, situation } = offer;
  const { answer, look, failureOf } = answering;
  const about = keyOf(offer);
  const navigate = useNavigate();

  const button = (choice: Action, label: string, run: () => Promise<void>): ReactNode => (
    <Button
      {...look({ about, choice })}
      onClick={() =>
        void answer({ about, choice }, async () => {
          await run();
          if (draft.tabId === tabs.id) {
            recorder.release(draft.chapterId);
          }
          onSettled(offer);
        })
      }
    >
      {label}
    </Button>
  );

  const open = async ({
    projectId,
    chapterId,
  }: Pick<RestoredElsewhere, "chapterId" | "projectId">) =>
    await navigate({
      to: "/books/$projectId/chapters/$chapterId",
      params: { projectId, chapterId },
    });
  const asChapter = async () => {
    const restored = await restoreAsChapter(recovering, offer);
    tellOmitted(restored.omittedImages);
    if (situation === "ahead") {
      notify("쓰던 글을 새 챕터로 되살렸습니다.", {
        label: "새 챕터 열기",
        run: () => void open(restored),
      });
    } else {
      await open(restored);
    }
  };
  const asBook = async () => {
    const restored = await restoreAsBook(recovering, offer);
    tellOmitted(restored.omittedImages);
    await open(restored);
  };
  const discard = async () => {
    const left = await latestOf(store, draft);
    await store.remove(draft);
    notify("쓰던 글을 버렸습니다.", {
      label: "되돌리기",
      run: () => {
        store.put(left).then(
          () => store.tell({ kind: "answered" }),
          // 배너가 이미 사라져 까닭을 남길 자리가 여기뿐이다.
          () => notify("쓰던 글을 되돌리지 못했습니다. 이 기기에 보관할 수 없습니다."),
        );
      },
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {(situation === "unchanged" || situation === "ahead") &&
          (session === null ? (
            <ButtonLink
              params={{ projectId: draft.projectId, chapterId: draft.chapterId }}
              to="/books/$projectId/chapters/$chapterId"
            >
              열기
            </ButtonLink>
          ) : (
            button("here", "되살리기", async () => {
              tellOmitted((await restoreHere(recovering, session, draft)).omittedImages);
            })
          ))}
        {(situation === "no-chapter" || (situation === "ahead" && session !== null)) &&
          button("chapter", "새 챕터로 되살리기", asChapter)}
        {situation === "no-book" && button("book", "새 책으로 되살리기", asBook)}
        {situation === "no-book" && <ButtonLink to="/trash">휴지통 보기</ButtonLink>}
        {(session !== null || situation === "no-chapter" || situation === "no-book") &&
          button("discard", "버리기", discard)}
      </div>
      <AnswerFailed message={failureOf(about)} />
    </div>
  );
}
