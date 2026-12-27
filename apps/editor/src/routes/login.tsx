import { createFileRoute } from "@tanstack/react-router";
import { ComingSoon } from "../comingSoon.js";

export const Route = createFileRoute("/login")({
  component: () => <ComingSoon title="로그인" />,
});
