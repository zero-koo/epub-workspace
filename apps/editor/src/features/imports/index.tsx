import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { StartImport } from "../../contracts.js";

/** 가져오기 진행 창(docs/SCREENS.md §7). 로그인한 화면이면 어디서나 떠 있다. */
export function ImportProgress() {
  return null;
}

export interface ImportReportProps {
  importId: Id<"imports">;
}

/** 가져오기 보고서(docs/SCREENS.md §8). */
export function ImportReport(_props: ImportReportProps) {
  return null;
}

const startNothing: StartImport = () => undefined;

export const useStartImport = (): StartImport => startNothing;
