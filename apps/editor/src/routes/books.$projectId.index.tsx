import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { createFileRoute } from "@tanstack/react-router";
import { BookError, OpenBook } from "../features/writing/openBook.js";

export const Route = createFileRoute("/books/$projectId/")({
  staticData: { hasOwnSkipLinks: true },
  component: OpenBookRoute,
  errorComponent: BookError,
});

function OpenBookRoute() {
  const { projectId } = Route.useParams();
  return <OpenBook projectId={projectId as Id<"projects">} />;
}
