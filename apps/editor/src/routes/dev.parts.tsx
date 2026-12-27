import { createFileRoute, notFound } from "@tanstack/react-router";
import { ComingSoon } from "../comingSoon.js";

/** 부품 모음. 개발할 때만 열린다. */
export const Route = createFileRoute("/dev/parts")({
  staticData: { isPublic: import.meta.env.DEV },
  beforeLoad: () => {
    if (!import.meta.env.DEV) {
      throw notFound();
    }
  },
  component: () => <ComingSoon title="부품 모음" />,
});
