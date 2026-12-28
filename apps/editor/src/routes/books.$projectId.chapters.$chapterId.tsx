import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { createFileRoute } from "@tanstack/react-router";
import { Writing } from "../features/writing/index.js";
import { BookError } from "../features/writing/openBook.js";

export const Route = createFileRoute("/books/$projectId/chapters/$chapterId")({
  // 라우터는 `?at=3.1` 을 숫자로 준다. 글자로 되돌려도 같은 것만 숫자로 읽으므로 잃는 것이 없다.
  validateSearch: ({ at }): { at?: string } =>
    typeof at === "string" || typeof at === "number" ? { at: String(at) } : {},
  component: WritingRoute,
  errorComponent: BookError,
});

function WritingRoute() {
  const { projectId, chapterId } = Route.useParams();
  const { at } = Route.useSearch();
  return (
    <Writing
      at={at}
      chapterId={chapterId as Id<"chapters">}
      key={projectId}
      projectId={projectId as Id<"projects">}
    />
  );
}
