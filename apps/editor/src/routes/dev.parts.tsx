import { createFileRoute, notFound } from "@tanstack/react-router";
import { lazy, Suspense } from "react";

// 운영 빌드에서는 조건이 거짓으로 굳어 `import()` 가 사라지고, 부품 모음의 파일도 만들어지지 않는다.
const Gallery = import.meta.env.DEV
  ? lazy(async () => ({ default: (await import("../ui/gallery/gallery.js")).Gallery }))
  : () => null;
const FrameDemo = import.meta.env.DEV
  ? lazy(async () => ({ default: (await import("../features/writing/frameDemo.js")).FrameDemo }))
  : () => null;

/** 부품 모음. 개발할 때만 열린다. `?view=writing` 은 집필 화면의 틀이다. */
export const Route = createFileRoute("/dev/parts")({
  staticData: { isPublic: import.meta.env.DEV },
  validateSearch: ({ view }): { view?: "writing" } => (view === "writing" ? { view } : {}),
  beforeLoad: () => {
    if (!import.meta.env.DEV) {
      throw notFound();
    }
  },
  component: PartsRoute,
});

function PartsRoute() {
  const { view } = Route.useSearch();
  return <Suspense>{view === "writing" ? <FrameDemo /> : <Gallery />}</Suspense>;
}
