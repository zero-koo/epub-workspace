// @vitest-environment jsdom
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { BASIC_STYLE, type BookStyle, PAPER_BOOK_STYLE } from "@epub/epub/book-style";
import { ConvexError } from "convex/values";
import { type Dispatch, type SetStateAction, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { close, control, FakeConvex, press, settle, show, text } from "../../lib/testing.js";
import { Notices } from "../../ui/notices.js";
import type { ImageUrls } from "../writing/imageUrls.js";
import { BookStyleSettings } from "./index.js";

const projectId = "p1" as Id<"projects">;
const images: ImageUrls = {
  current: () => new Map(),
  subscribe: () => () => undefined,
  broken: () => undefined,
} as unknown as ImageUrls;

let setSaved: Dispatch<SetStateAction<BookStyle | undefined>>;

function Screen({ style }: { style?: BookStyle }) {
  const [open, setOpen] = useState(true);
  const [saved, save] = useState(style);
  setSaved = save;
  return (
    <>
      <button onClick={() => setOpen(true)} type="button">
        열기
      </button>
      <button onClick={() => setOpen(false)} type="button">
        챕터 옮기기
      </button>
      <BookStyleSettings
        images={images}
        onClose={() => setOpen(false)}
        open={open}
        project={{ _id: projectId, language: "ko", ...(saved && { style: saved }) }}
        session={null}
      />
      <Notices />
    </>
  );
}

/** 알림도 `role="dialog"` 라 창만 센다. */
const windows = () => document.querySelectorAll("[data-window]").length;
const pressed = () =>
  [...document.querySelectorAll('[aria-pressed="true"]')].map(({ textContent }) => textContent);

afterEach(async () => {
  await close();
  vi.unstubAllGlobals();
});

it("저장한 스타일이 없는 책은 「기본」이 켜진 채로 열고, 고른 것만 저장한다", async () => {
  const convex = new FakeConvex();
  await show(convex, <Screen />);
  expect(pressed()).toEqual(["기본첫 줄 들여쓰기"]);

  await press("종이책양쪽 정렬");
  expect(pressed()).toEqual(["종이책양쪽 정렬"]);
  expect(convex.calls).toEqual([]);
  await press("저장");

  expect(convex.calls).toEqual([
    { name: "projects:save", args: { projectId, style: PAPER_BOOK_STYLE } },
  ]);
  expect(windows()).toBe(0);
  expect(text()).toContain("책 스타일을 저장했습니다.");
});

it("「처음 스타일로 되돌리기」는 창을 닫지 않고 저장된 것으로 돌린다", async () => {
  await show(new FakeConvex(), <Screen style={PAPER_BOOK_STYLE} />);
  await press("기본첫 줄 들여쓰기");
  await press("처음 스타일로 되돌리기");
  expect(pressed()).toEqual(["종이책양쪽 정렬"]);
  await press("그만두기");
  expect(windows()).toBe(0);
});

it("고르기 전에는 다른 곳에서 바꾼 스타일을 따르고, 고른 뒤에는 고른 것을 지킨다", async () => {
  await show(new FakeConvex(), <Screen />);
  await settle(() => setSaved(PAPER_BOOK_STYLE));
  expect(pressed()).toEqual(["종이책양쪽 정렬"]);
  await press("기본첫 줄 들여쓰기");
  await settle(() => setSaved({ ...BASIC_STYLE, sceneBreak: "blank" }));
  expect(pressed()).toEqual(["기본첫 줄 들여쓰기"]);
});

it("저장하지 못하면 창과 고른 것을 그대로 두고 까닭을 적는다", async () => {
  const convex = new FakeConvex();
  convex.handlers["projects:save"] = () =>
    Promise.reject(new ConvexError({ code: "invalid-arguments" }));
  await show(convex, <Screen />);
  await press("종이책양쪽 정렬");
  await press("저장");
  expect(document.querySelector('[role="alert"]')?.textContent).not.toBe("");
  expect(pressed()).toEqual(["종이책양쪽 정렬"]);
  expect((control("button", "저장") as HTMLButtonElement).disabled).toBe(false);
});

it("저장하는 동안 창이 닫혔는데 저장하지 못하면 알린다", async () => {
  const convex = new FakeConvex();
  const { promise, reject } = Promise.withResolvers<never>();
  convex.handlers["projects:save"] = () => promise;
  await show(convex, <Screen />);
  await press("종이책양쪽 정렬");
  await press("저장");
  await press("챕터 옮기기");
  await settle(() => reject(new ConvexError({ code: "invalid-arguments" })));
  expect(text()).toContain("책 스타일을 저장하지 못했습니다.");
});
