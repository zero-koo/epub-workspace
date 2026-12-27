import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { createFileRoute } from "@tanstack/react-router";
import { BookError, OpenBook } from "../features/writing/openBook.js";

export const Route = createFileRoute("/books/$projectId/")({
  component: OpenBookRoute,
  errorComponent: BookError,
});

function OpenBookRoute() {
  const { projectId } = Route.useParams();
  return <OpenBook key={projectId} projectId={projectId as Id<"projects">} />;
}
