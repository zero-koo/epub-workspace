// @vitest-environment jsdom
import { CatchBoundary } from "@tanstack/react-router";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Failed } from "./fallbacks.js";

let isBroken = true;

function Screen() {
  if (isBroken) {
    throw new Error("비밀 원고");
  }
  return "열린 화면";
}

it("실패한 화면은 원래 오류를 보이지 않고, 「다시 시도」로 다시 그린다", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockReturnValue();
  vi.spyOn(console, "warn").mockReturnValue();
  const container = document.createElement("div");
  const root = createRoot(container);

  act(() =>
    root.render(
      <CatchBoundary errorComponent={Failed} getResetKey={() => "같은 주소"}>
        <Screen />
      </CatchBoundary>,
    ),
  );
  expect(container.textContent).toContain("저장한 글은 그대로 있습니다.");
  expect(container.textContent).not.toContain("비밀 원고");

  isBroken = false;
  act(() => container.querySelector("button")?.click());
  expect(container.textContent).toBe("열린 화면");
  act(() => root.unmount());
});
