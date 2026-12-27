import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useParams } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import type { BookSession, ChapterSession } from "../../contracts.js";
import { formatCount } from "../../lib/format.js";
import { Banner } from "../../ui/banner.js";
import { Button } from "../../ui/button.js";
import { useKeptQuery } from "../writing/keptQuery.js";
import { ConflictBanner } from "./conflictBanner.js";
import { type Scope, useOfferCount, useOffers, useRecording, useRecovering } from "./hooks.js";
import { keyOf, type Offer } from "./offers.js";
import { OffersDialog } from "./offersDialog.js";
import { RestoreBanner } from "./restoreBanner.js";

// biome-ignore lint/performance/noBarrelFile: 계정 메뉴가 부르는 이 기능의 입구다
export { forgetLocalDrafts, hasLocalDrafts } from "./device.js";

export interface RecoveryProps {
  book: BookSession;
}

/** 주소의 책과 챕터. */
const useScope = (): Scope => useParams({ strict: false }) as Scope;

/** 원고 위의 저장 충돌 배너와 복구 제안(docs/SCREENS.md §9.5, §9.6). */
export function Recovery({ book }: RecoveryProps) {
  const recovering = useRecovering();
  const { projectId, current } = book;
  const { chapterId } = useScope();
  const chapters = useKeptQuery(api.chapters.list, { projectId });
  const savedTitle = chapters?.find(({ _id }) => _id === current?.chapterId)?.title ?? null;
  useRecording(recovering, book, savedTitle);

  if (current?.status.kind === "stale") {
    return (
      <ConflictBanner
        key={current.chapterId}
        projectId={projectId}
        server={recovering.server}
        session={current}
        title={current.titleDraft ?? savedTitle ?? ""}
      />
    );
  }
  return <OfferedHere chapterId={chapterId} recovering={recovering} session={current} />;
}

interface OfferedProps {
  recovering: ReturnType<typeof useRecovering>;
  chapterId: Id<"chapters"> | undefined;
  session: ChapterSession | null;
}

const isGone = ({ situation }: Offer): boolean =>
  situation === "no-chapter" || situation === "no-book";

/** 주소의 챕터에 남은 기록을 묻는다. 답할 때까지 원고는 읽기만 한다. */
function OfferedHere({ recovering, chapterId, session }: OfferedProps) {
  const { offers, settle } = useOffers(recovering, { chapterId });
  // 본문을 아직 받지 못했으면 되살릴 자리가 없다.
  const asked = session === null ? offers.filter(isGone) : offers;
  const [latest, ...others] = asked;
  const latestKey = latest === undefined ? null : keyOf(latest);
  useOfferCount(useMemo(() => (latest === undefined ? [] : [latest]), [latest]));

  const { pause, resume, flush } = session ?? {};
  useEffect(() => {
    if (latestKey === null || pause === undefined) {
      return;
    }
    pause();
    // 멈추기 전에 고친 것은 보낸다.
    void flush?.();
    return resume;
  }, [latestKey, pause, resume, flush]);

  return latest === undefined ? null : (
    <RestoreBanner
      latest={latest}
      onSettled={(offer) => {
        settle(offer);
        if (others.length === 0) {
          // 누른 버튼이 사라진다. 읽기만 하는 원고에는 초점을 둘 수 없다.
          resume?.();
          session?.editor.commands.focus();
        }
      }}
      others={others}
      recovering={recovering}
      session={session}
    />
  );
}

/** 「찾을 수 없습니다」 화면에 보이는, 그 챕터에 남은 기록. */
export function LeftDrafts() {
  const { chapterId } = useScope();
  const recovering = useRecovering();
  return chapterId === undefined ? null : (
    <OfferedHere chapterId={chapterId} recovering={recovering} session={null} />
  );
}

/** 서재 격자 위의 「저장하지 못한 글이 2개 있습니다」(docs/SCREENS.md §9.6). */
export function UnsavedNotice() {
  const recovering = useRecovering();
  const { offers, settle } = useOffers(recovering, {});
  const [isOpen, setIsOpen] = useState(false);
  useOfferCount(offers);
  return (
    <>
      {offers.length > 0 && (
        <Banner
          actions={<Button onClick={() => setIsOpen(true)}>보기</Button>}
          title={`저장하지 못한 글이 ${formatCount(offers.length)}개 있습니다`}
          tone="warning"
        />
      )}
      <OffersDialog
        offers={offers}
        onClose={() => setIsOpen(false)}
        onSettled={settle}
        open={isOpen}
        recovering={recovering}
        session={null}
      />
    </>
  );
}
