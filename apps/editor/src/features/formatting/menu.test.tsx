// @vitest-environment jsdom
import type { Editor } from "@tiptap/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Formatting } from "./index.js";
import { open, saved, select } from "./testEditor.js";

let root: Root;

const settle = async (step: () => void) => await Promise.resolve(act(async () => step()));
const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
async function show(...content: object[]): Promise<Editor> {
  const editor = open(...content);
  document.body.append(editor.view.dom);
  await settle(() => root.render(<Formatting editor={editor} />));
  editor.view.dom.focus();
  return editor;
}
const later = async () => await settle(() => vi.advanceTimersByTime(1000));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    },
  );
  // jsdom 은 글의 자리를 재지 않는다.
  Range.prototype.getClientRects = () => [new DOMRect()] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.querySelector("div")!);
});
afterEach(async () => {
  await settle(() => root.unmount());
  vi.useRealTimers();
});

/** 칸을 열고 적는다. */
async function askLink(editor: Editor, address: string): Promise<HTMLInputElement> {
  await settle(() => {
    editor.view.someProp("handleKeyDown", (handle) =>
      handle(editor.view, new KeyboardEvent("keydown", { key: "k", ctrlKey: true })),
    );
  });
  const input = document.querySelector("input")!;
  await settle(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, address);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

it("다른 탭에 다녀와도 주소를 묻는 칸과 적던 글이 남는다", async () => {
  const editor = await show(paragraph("무림"));
  select(editor, "무림");
  const input = await askLink(editor, "exam");
  expect(document.activeElement).toBe(input);
  // 창이 초점을 잃으면 칸은 `activeElement` 로 남은 채 이 이벤트를 받는다.
  await settle(() => {
    input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
  await later();
  expect(document.querySelector("input")?.value).toBe("exam");

  await settle(() => input.blur());
  await later();
  expect(document.querySelector("input")).toBeNull();
});

it("원고를 고칠 수 없는 동안 낸 주소는 넣지 않고 칸에 남긴다", async () => {
  const editor = await show(paragraph("무림"));
  select(editor, "무림");
  await askLink(editor, "example.com");
  editor.setEditable(false, false);
  await settle(() => document.querySelector("form")?.requestSubmit());
  expect(saved(editor)).toEqual([paragraph("무림")]);
  expect(document.querySelector("input")?.value).toBe("example.com");
});

it("캡션이 있는 이미지를 고르면 글의 메뉴는 뜨지 않고 Alt+F10 을 이미지에 맡긴다", async () => {
  const editor = await show({
    type: "image",
    attrs: { src: "asset", alt: "" },
    content: [{ type: "text", text: "설명" }],
  });
  const openMenu = vi.fn(() => true);
  editor.storage.imageEditing.openMenu = openMenu;
  await settle(() => editor.commands.setNodeSelection(0));
  await later();
  await settle(() => {
    editor.view.someProp("handleKeyDown", (handle) =>
      handle(editor.view, new KeyboardEvent("keydown", { key: "F10", altKey: true })),
    );
  });
  expect(openMenu).toHaveBeenCalledOnce();
  expect(document.querySelector("[role=toolbar]")).toBeNull();
});

it("「+」에서 Esc 로 원고에 돌아온다", async () => {
  const editor = await show({ type: "paragraph" });
  const button = document.querySelector<HTMLElement>('[aria-label="넣기"]');
  button?.focus();
  expect(document.activeElement).toBe(button);
  await settle(() => {
    button?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await later();
  expect(document.activeElement).toBe(editor.view.dom);
});
