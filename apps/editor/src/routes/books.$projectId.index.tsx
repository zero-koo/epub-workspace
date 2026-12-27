import { createFileRoute } from "@tanstack/react-router";
import { ComingSoon } from "../comingSoon.js";

export const Route = createFileRoute("/books/$projectId/")({
  component: () => <ComingSoon title="책 열기" />,
});
