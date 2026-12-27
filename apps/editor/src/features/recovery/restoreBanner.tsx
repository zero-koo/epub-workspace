import { useState } from "react";
import type { ChapterSession } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { Banner } from "../../ui/banner.js";
import { Button } from "../../ui/button.js";
import type { Recovering } from "./hooks.js";
import { OfferActions } from "./offerActions.js";
import { keyOf, type Offer } from "./offers.js";
import { OffersDialog } from "./offersDialog.js";
import { offerText } from "./offerText.js";

export interface RestoreBannerProps {
  recovering: Recovering;
  /** 가장 최근 것을 묻고 나머지는 수로 알린다. */
  latest: Offer;
  others: Offer[];
  session: ChapterSession | null;
  onSettled: (offer: Offer) => void;
}

/** 이 챕터에 저장하지 못한 글이 있다(docs/SCREENS.md §9.6). */
export function RestoreBanner({
  recovering,
  latest,
  others,
  session,
  onSettled,
}: RestoreBannerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { title, more } = offerText(latest, Date.now());
  return (
    <>
      <Banner
        actions={
          <OfferActions
            key={keyOf(latest)}
            offer={latest}
            onSettled={onSettled}
            recovering={recovering}
            session={session}
          />
        }
        title={title}
        tone="warning"
      >
        {more !== undefined && <p>{more}</p>}
      </Banner>
      {others.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-muted">
          <p>이 밖에 {formatCount(others.length)}개 더 있습니다</p>
          <Button onClick={() => setIsOpen(true)}>보기</Button>
        </div>
      )}
      <OffersDialog
        hasExcerpts={true}
        offers={[latest, ...others]}
        onClose={() => setIsOpen(false)}
        onSettled={onSettled}
        open={isOpen}
        recovering={recovering}
        session={session}
      />
    </>
  );
}
