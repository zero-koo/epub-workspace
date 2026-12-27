import { createFileRoute } from "@tanstack/react-router";
import { ComingSoon } from "../comingSoon.js";

export const Route = createFileRoute("/trash")({
  component: () => <ComingSoon title="휴지통" />,
});
