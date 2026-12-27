import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { createFileRoute } from "@tanstack/react-router";
import { Writing } from "../features/writing/index.js";
import { BookError } from "../features/writing/openBook.js";

export const Route = createFileRoute("/books/$projectId/chapters/$chapterId")({
  staticData: { hasOwnSkipLinks: true },
  validateSearch: ({ at }): { at?: string } => (typeof at === "string" ? { at } : {}),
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
