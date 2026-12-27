import { createFileRoute } from "@tanstack/react-router";
import { ComingSoon } from "../comingSoon.js";

export const Route = createFileRoute("/imports/$importId")({
  component: () => <ComingSoon title="가져오기 보고서" />,
});
