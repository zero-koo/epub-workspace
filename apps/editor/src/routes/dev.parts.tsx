import { createFileRoute, notFound } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

/** `parts` 는 브라우저 테스트가 빌드하는 모드다(e2e/support/partsPage.ts). */
const HAS_PARTS = import.meta.env.DEV || import.meta.env.MODE === "parts";

// 조건을 `HAS_PARTS` 로 줄이면 번들러가 `import()` 를 지우지 못해 운영 빌드에 부품 모음이 들어간다.
const Gallery =
  import.meta.env.DEV || import.meta.env.MODE === "parts"
    ? lazy(async () => ({ default: (await import("../ui/gallery/gallery.js")).Gallery }))
    : () => null;
const FrameDemo =
  import.meta.env.DEV || import.meta.env.MODE === "parts"
    ? lazy(async () => ({ default: (await import("../features/writing/frameDemo.js")).FrameDemo }))
    : () => null;

/** 부품 모음. 개발할 때만 열린다. `?view=writing` 은 집필 화면의 틀이다. */
export const Route = createFileRoute("/dev/parts")({
  staticData: { isPublic: HAS_PARTS, hasOwnSkipLinks: true },
  validateSearch: ({ view }): { view?: "writing" } => (view === "writing" ? { view } : {}),
  beforeLoad: () => {
    if (!HAS_PARTS) {
      throw notFound();
    }
  },
  component: PartsRoute,
});

function PartsRoute() {
  const { view } = Route.useSearch();
  return <Suspense>{view === "writing" ? <FrameDemo /> : <Gallery />}</Suspense>;
}
