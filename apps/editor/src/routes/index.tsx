import { createFileRoute } from "@tanstack/react-router";
import { ComingSoon } from "../comingSoon.js";

export const Route = createFileRoute("/")({
  component: () => <ComingSoon title="서재" />,
});
