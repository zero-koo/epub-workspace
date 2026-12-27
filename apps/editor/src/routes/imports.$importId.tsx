import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { createFileRoute } from "@tanstack/react-router";
import { ImportReport } from "../features/imports/index.js";

export const Route = createFileRoute("/imports/$importId")({ component: ReportRoute });

function ReportRoute() {
  const { importId } = Route.useParams();
  return <ImportReport importId={importId as Id<"imports">} />;
}
