// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Dialog } from "./dialog.js";

const QUESTION = "저장하지 않은 내용이 있습니다.";

let root: Root;

const show = async (open: boolean) =>
  await Promise.resolve(
    act(async () =>
      root.render(
        <Dialog isDirty={true} onClose={() => undefined} open={open} title="책 정보">
          <input />
        </Dialog>,
      ),
    ),
  );
const text = () => document.body.textContent;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom 에 없다.
  Element.prototype.checkVisibility = () => true;
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("버릴지 묻는 동안 부모가 창을 닫으면, 다시 열 때 묻지 않는다", async () => {
  await show(true);
  await Promise.resolve(
    act(async () => document.querySelector<HTMLElement>("[aria-label=닫기]")?.click()),
  );
  expect(text()).toContain(QUESTION);
  await show(false);
  await show(true);
  expect(text()).toContain("책 정보");
  expect(text()).not.toContain(QUESTION);
});
