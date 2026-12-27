import { createFileRoute } from "@tanstack/react-router";
import { ComingSoon } from "../comingSoon.js";

export const Route = createFileRoute("/books/$projectId/chapters/$chapterId")({
  validateSearch: ({ at }): { at?: string } => (typeof at === "string" ? { at } : {}),
  component: () => <ComingSoon title="집필" />,
});
