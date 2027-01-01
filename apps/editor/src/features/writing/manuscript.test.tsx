// @vitest-environment jsdom
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Manuscript, type ManuscriptProps } from "./manuscript.js";

let root: Root;
const onRetry = vi.fn();

const settle = async (step: () => void) => await Promise.resolve(act(async () => step()));
const show = async (view: ManuscriptProps["view"]) =>
  await settle(() =>
    root.render(
      <Manuscript
        chapterId={"c1" as Id<"chapters">}
        language="ko"
        onRetry={onRetry}
        projectId={"b1" as Id<"projects">}
        title="1화"
        view={view}
      />,
    ),
  );
const buttons = () => [...document.querySelectorAll("button")];

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.querySelector("div")!);
});
afterEach(async () => {
  await settle(() => root.unmount());
});

it("본문을 못 불러오면 글이 서버에 있다고 알리고 다시 할 수 있다", async () => {
  await show({ kind: "failed" });
  expect(document.body.textContent).toContain(
    "챕터를 불러오지 못했습니다. 글은 서버에 그대로 있습니다.",
  );
  const [retry] = buttons();
  expect(retry?.textContent).toBe("다시 시도");
  await settle(() => retry?.click());
  expect(onRetry).toHaveBeenCalledOnce();
});

it("새 버전에서 쓴 글은 읽기도 막고 새로고침을 권한다", async () => {
  await show({ kind: "newer" });
  expect(document.body.textContent).toContain(
    "새 버전의 편집기에서 쓴 글입니다. 새로고침해 주세요.",
  );
  expect(buttons().map(({ textContent }) => textContent)).toEqual(["새로고침"]);
  expect(document.querySelector("input, [contenteditable]")).toBeNull();
});
