// @vitest-environment jsdom
/** 서버 없이 볼 수 있는 상태(docs/SCREENS.md §9.10). 원고와 서버에 이어지는 것은 `e2e/clips.spec.ts` 가 본다. */

import type { Editor } from "@tiptap/core";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { close, control, FakeConvex, press, settle, show, text } from "../../lib/testing.js";
import { open as openManuscript, saved } from "../formatting/testEditor.js";
import type { StoredClip } from "./clip.js";
import { Clips } from "./index.js";

const LIST = "clips:list";
const paragraph = (value: string) => ({
  type: "paragraph",
  content: [{ type: "text", text: value }],
});
const clip = (name: string, value: string, docSchemaVersion = 2) =>
  ({
    ...{ _id: name, name, docSchemaVersion },
    doc: JSON.stringify({ type: "doc", content: [paragraph(value)] }),
  }) as unknown as StoredClip;

afterEach(close);

function Toggled() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen(!open)} type="button">
        여닫기
      </button>
      <Clips editor={null} onClose={() => undefined} open={open} />
    </>
  );
}

const showPanel = async (answer: unknown, editor: Editor | null) => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  await show(
    new FakeConvex({ [LIST]: answer }),
    <Clips editor={editor} onClose={() => undefined} open={true} />,
  );
};

it("새 버전에서 저장한 상용구만 쓸 수 없고 나머지는 넣을 수 있다", async () => {
  const editor = openManuscript({ type: "paragraph" });
  await showPanel([clip("새것", "모르는 글", 999), clip("판권", "지은이")], editor);
  expect(text()).toContain("새 버전의 편집기에서 저장했습니다.");
  expect(text()).not.toContain("모르는 글");
  const [newer, usable] = document.querySelectorAll<HTMLButtonElement>("li > button");
  expect(newer?.disabled).toBe(true);
  await settle(() => usable?.click());
  expect(saved(editor)).toEqual([paragraph("지은이")]);
});

it("원고를 고칠 수 없으면 넣지 않고 까닭을 알린다", async () => {
  const editor = openManuscript(paragraph("글"));
  await showPanel([clip("판권", "지은이")], editor);
  editor.setEditable(false, false);
  await press("검은 별");
  await settle(() => document.querySelector<HTMLButtonElement>("li > button")?.click());
  expect(saved(editor)).toEqual([paragraph("글")]);
  expect(document.querySelector("[role=alert]")?.textContent).toContain(
    "지금은 원고를 고칠 수 없습니다.",
  );
  editor.setEditable(true, false);
  await press("검은 별");
  expect(editor.state.doc.textContent).toContain("★");
  expect(document.querySelector("[role=alert]")).toBeNull();
});

it("창을 닫았다 열면 지난 까닭이 남지 않는다", async () => {
  await show(new FakeConvex({ [LIST]: [] }), <Toggled />);
  await press("고른 글을 상용구로 저장");
  expect(document.querySelector("[role=alert]")).not.toBeNull();
  await press("여닫기");
  await press("여닫기");
  expect(text()).toContain("특수문자");
  expect(document.querySelector("[role=alert]")).toBeNull();
});

it("본문이 열리지 않았으면 넣는 버튼을 끄고 알린다", async () => {
  await showPanel([clip("판권", "지은이")], null);
  expect(control("button", "검은 별")).toHaveProperty("disabled", true);
  expect(document.querySelector("li > button")).toHaveProperty("disabled", true);
  expect(text()).toContain("본문이 열리면 넣을 수 있습니다");
});

it("목록을 받지 못해도 특수문자는 쓸 수 있고 다시 시도할 수 있다", async () => {
  const editor = openManuscript({ type: "paragraph" });
  await showPanel(new Error("실패"), editor);
  expect(text()).toContain("상용구를 불러오지 못했습니다.");
  expect(control("button", "다시 시도")).toBeDefined();
  await press("여는 낫표");
  expect(saved(editor)).toEqual([paragraph("「")]);
});
