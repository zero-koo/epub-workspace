import type { BookSession, PanelProps } from "../../contracts.js";

export interface ExportingProps extends PanelProps {
  book: BookSession;
}

/** 내보내기(docs/SCREENS.md §13.2). */
export function Exporting(_props: ExportingProps) {
  return null;
}
