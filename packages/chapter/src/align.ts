import type { Align } from "./document.js";

const ALIGNS: ReadonlySet<unknown> = new Set<Align>(["left", "center", "right", "justify"]);

export const isAlign = (value: unknown): value is Align => ALIGNS.has(value);

/** CSS 의 `text-align` 이 뜻하는 정렬. 처음 값(`start`)이면 정하지 않은 것이라 `null`, 모르는 값이면 `undefined` 다. */
export function alignFrom(value: string): Align | null | undefined {
  const written = value.trim().toLowerCase();
  if (written === "start" || written === "initial") {
    return null;
  }
  const align = written === "end" ? "right" : written;
  return isAlign(align) ? align : undefined;
}

/** 내보낸 XHTML 에 적는 클래스. 모양은 `@epub/epub/default-style` 이 정한다. */
export const ALIGN_CLASSES: Readonly<Record<Align, string>> = {
  left: "align-left",
  center: "align-center",
  right: "align-right",
  justify: "align-justify",
};
