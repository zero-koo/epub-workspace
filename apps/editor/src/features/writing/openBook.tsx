import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { type ErrorComponentProps, Navigate } from "@tanstack/react-router";
import { errorCode } from "../../lib/messages.js";
import { lastChapterOf } from "../../lib/settings.js";
import { Failure, NotFound } from "../../ui/states.js";
import { Writing } from "./index.js";
import { useKeptQuery } from "./keptQuery.js";

/** 책을 열면 이 기기에서 마지막으로 연 챕터로, 없으면 첫 챕터로 넘긴다(docs/SCREENS.md §1). */
export function OpenBook({ projectId }: { projectId: Id<"projects"> }) {
  const chapters = useKeptQuery(api.chapters.list, { projectId });
  if (chapters === undefined) {
    return null;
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
      to="/books/$projectId/chapters/$chapterId"
    />
  );
}

/** 책의 주소에서 난 오류. 없는 책과 못 불러온 책을 나눈다. */
export function BookError({ error, reset }: ErrorComponentProps) {
  return errorCode(error) === "not-found" ? (
    <NotFound />
  ) : (
    <main>
      <Failure message="책을 열지 못했습니다. 글은 서버에 그대로 있습니다." onRetry={reset} />
    </main>
  );
}
