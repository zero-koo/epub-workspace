import { expect, it } from "vitest";
import type { SaveStatus } from "../../contracts.js";
import { saveStatusText } from "./saveStatus.js";

const NOW = Date.parse("2026-12-28T05:00:00Z");

it.each<[SaveStatus, { text: string; age?: string }]>([
  [{ kind: "saved", savedAt: null }, { text: "저장됨" }],
  [
    { kind: "saved", savedAt: NOW - 12_000 },
    { text: "저장됨", age: "12초 전" },
  ],
  [{ kind: "saving" }, { text: "저장 중" }],
  [{ kind: "offline" }, { text: "오프라인 · 이 기기에 보관 중" }],
  [{ kind: "retrying" }, { text: "저장하지 못함 · 다시 시도하는 중" }],
  [{ kind: "stale" }, { text: "저장 멈춤 · 다른 곳에서 바뀜" }],
  [{ kind: "rejected", code: "text-too-long" }, { text: "저장할 수 없음 · 챕터가 너무 깁니다" }],
  [{ kind: "rejected", code: "image-not-found", ids: ["a"] }, { text: "저장할 수 없음" }],
])("%o", (status, expected) => {
  expect(saveStatusText(status, NOW)).toEqual(expected);
});
