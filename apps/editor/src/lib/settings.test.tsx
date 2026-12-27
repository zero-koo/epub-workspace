// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { lastChapterOf, PREVIEW, rememberChapter, useSetting } from "./settings.js";

let root: Root;
let container: HTMLElement;

function Toggle() {
  const [preview, setPreview] = useSetting(PREVIEW);
  return (
    <button onClick={() => setPreview(preview === "on" ? "off" : "on")} type="button">
      {preview}
    </button>
  );
}

const open = () =>
  act(() =>
    root.render(
      <>
        <Toggle />
        <Toggle />
      </>,
    ),
  );
const press = () => act(() => container.querySelector("button")?.click());

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
});

it("바꾸면 같은 설정을 쓰는 자리가 함께 바뀌고 이 기기에 남는다", () => {
  open();
  expect(container.textContent).toBe("offoff");
  press();

  expect(container.textContent).toBe("onon");
  expect(localStorage.getItem("preview")).toBe("on");
});

it("모르는 값이 남아 있으면 기본값이다", () => {
  localStorage.setItem("preview", "sideways");
  open();

  expect(container.textContent).toBe("offoff");
});

it("저장소를 쓸 수 없어도 이 탭에서는 바뀐다", () => {
  const refuse = () => {
    throw new DOMException("막힘", "QuotaExceededError");
  };
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
  open();
  press();
  rememberChapter("book", "chapter");

  expect(container.textContent).toBe("onon");
  expect(lastChapterOf("book")).toBe("chapter");
  expect(lastChapterOf("other")).toBeNull();
});
