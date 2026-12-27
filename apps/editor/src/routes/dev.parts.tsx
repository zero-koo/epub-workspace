import { createFileRoute, notFound } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// 운영 빌드에서는 거짓으로 굳어 아래의 `import()` 가 사라지고, 부품 모음의 파일도 만들어지지 않는다.
// `parts` 는 브라우저 테스트가 빌드하는 모드다(e2e/support/partsPage.ts).
const HAS_PARTS = import.meta.env.DEV || import.meta.env.MODE === "parts";

const Gallery = HAS_PARTS
  ? lazy(async () => ({ default: (await import("../ui/gallery/gallery.js")).Gallery }))
  : () => null;
const FrameDemo = HAS_PARTS
  ? lazy(async () => ({ default: (await import("../features/writing/frameDemo.js")).FrameDemo }))
  : () => null;

/** 부품 모음. 개발할 때만 열린다. `?view=writing` 은 집필 화면의 틀이다. */
export const Route = createFileRoute("/dev/parts")({
  staticData: { isPublic: import.meta.env.DEV },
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
