import { useRef } from "react";
import type { ChapterSession } from "../../contracts.js";
import { Dialog } from "../../ui/dialog.js";
import { shownTitle } from "./draft.js";
import type { Recovering } from "./hooks.js";
import { OfferActions } from "./offerActions.js";
import { keyOf, type Offer } from "./offers.js";
import { excerptOf, offerText } from "./offerText.js";
import type { Answering } from "./useAnswer.js";

export interface OffersDialogProps {
  recovering: Recovering;
  answering: Answering;
  offers: Offer[];
  session: ChapterSession | null;
  open: boolean;
  onClose: () => void;
  onSettled: (offer: Offer) => void;
  /** 글의 앞부분을 보인다. 같은 챕터의 기록끼리는 제목이 같다. */
  hasExcerpts?: boolean;
}

/** 저장하지 못한 글을 줄마다 보이는 작은 창(docs/SCREENS.md §9.6). */
export function OffersDialog({
  recovering,
  answering,
  offers,
  session,
  open,
  onClose,
  onSettled,
  hasExcerpts = false,
}: OffersDialogProps) {
  const list = useRef<HTMLUListElement>(null);
  const now = Date.now();
  const settle = (offer: Offer) => {
    onSettled(offer);
    if (offers.length <= 1 || session !== null) {
      onClose();
    } else {
      // 누른 버튼이 줄과 함께 사라진다.
      list.current?.focus();
    }
  };
  return (
    <Dialog onClose={onClose} open={open} title="저장하지 못한 글">
      <ul className="flex flex-col divide-y divide-line outline-none" ref={list} tabIndex={-1}>
        {offers.map((offer) => {
          const { draft } = offer;
          const { title, more } = offerText(offer, now);
          return (
            <li className="flex flex-col gap-2 py-4 first:pt-0" key={keyOf(offer)}>
              <div className="flex flex-col gap-1 wrap-anywhere">
                <h3 className="font-semibold">{shownTitle(draft.title)}</h3>
                <p className="text-muted">{shownTitle(draft.bookTitle)}</p>
                {hasExcerpts ? <p lang={draft.language}>{excerptOf(draft)}</p> : null}
                <p>{title}</p>
                {more !== undefined && <p>{more}</p>}
              </div>
              <OfferActions
                answering={answering}
                offer={offer}
                onSettled={settle}
                recovering={recovering}
                session={session}
              />
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
