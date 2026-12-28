import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type ErrorComponentProps, Navigate } from "@tanstack/react-router";
import { useState } from "react";
import { useLiveQuery, valueOrThrow } from "../../lib/liveQuery.js";
import { errorCode } from "../../lib/messages.js";
import { lastChapterOf } from "../../lib/settings.js";
import { Failure, Loading, NotFound, Skeleton } from "../../ui/states.js";
import { LeftDrafts } from "../recovery/index.js";
import { Writing } from "./index.js";

/** 책을 열면 이 기기에서 마지막으로 연 챕터로, 없으면 첫 챕터로 넘긴다(docs/SCREENS.md §1). */
export function OpenBook({ projectId }: { projectId: Id<"projects"> }) {
  const chapters = valueOrThrow(useLiveQuery(api.chapters.list, { projectId }));
  const [wasEmpty, setWasEmpty] = useState(false);
  if (chapters?.length === 0 && !wasEmpty) {
    setWasEmpty(true);
  }
  if (chapters === undefined) {
    return (
      <main className="p-6">
        <Loading label="책을 여는 중">
          <div className="flex flex-col gap-4">
            <Skeleton className="h-8 w-60" />
            <Skeleton className="h-4 w-full max-w-140" />
            <Skeleton className="h-4 w-full max-w-140" />
          </div>
        </Loading>
      </main>
    );
  }
  const lastId = lastChapterOf(projectId);
  const chapter = chapters.find(({ _id }) => _id === lastId) ?? chapters[0];
  if (chapter === undefined) {
    return <Writing chapterId={null} projectId={projectId} />;
  }
  return (
    <Navigate
      params={{ projectId, chapterId: chapter._id }}
      replace={true}
      // 빈 책에 챕터가 생겼으면 방금 만든 것이다.
      state={{ focusTitle: wasEmpty }}
      to="/books/$projectId/chapters/$chapterId"
    />
  );
}

/** 책의 주소에서 난 오류. 없는 책과 못 불러온 책을 나눈다. */
export function BookError({ error, reset }: ErrorComponentProps) {
  const code = errorCode(error);
  // 모양이 틀린 주소는 `invalid-arguments` 로 온다.
  return code === "not-found" || code === "invalid-arguments" ? (
    <NotFound>
      <LeftDrafts />
    </NotFound>
  ) : (
    <main>
      <Failure message="책을 열지 못했습니다. 글은 서버에 그대로 있습니다." onRetry={reset} />
    </main>
  );
}
