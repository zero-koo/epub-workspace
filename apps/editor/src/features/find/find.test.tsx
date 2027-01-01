// @vitest-environment jsdom
/** 서버 없이 볼 수 있는 상태(docs/SCREENS.md §3.1). 원고와 이어지는 것은 `e2e/find.spec.ts` 가 본다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import { ConvexError } from "convex/values";
import { act, StrictMode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BookSession, ChapterSession } from "../../contracts.js";
import { Stats } from "../stats/index.js";
import { createBookBodies } from "../writing/bookBodies.js";
import { createImageUrls } from "../writing/imageUrls.js";
import { createManuscriptEditor } from "../writing/manuscriptEditor.js";
import { Find } from "./index.js";

const server = vi.hoisted(() => ({ latest: undefined as unknown }));
vi.mock("convex/react", () => ({
  useConvex: () => ({}),
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
  useQueries: (queries: object) =>
    Object.fromEntries(Object.keys(queries).map((key) => [key, server.latest])),
}));

const bodies = createBookBodies(() => Promise.resolve({ bodies: [], next: 0, isDone: true }));
const projectId = "book" as Id<"projects">;
const chapters = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ _id: `${index}`, title: `${index + 1}화` }));

let root: Root;
const settle = async (step: () => void) => await Promise.resolve(act(async () => step()));
/** 찾는 말의 칸. 앞에는 찾을 곳을 고르는 단추가 있다. */
const field = () => document.querySelector<HTMLInputElement>("[aria-label='찾는 말']")!;
const titles = () => [...document.querySelectorAll("li a")].map(({ textContent }) => textContent);
const more = () =>
  [...document.querySelectorAll("button")].find(({ textContent }) =>
    textContent.startsWith("더 보기"),
  );
const body = () => document.body.textContent ?? "";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("scrollTo", vi.fn());
  HTMLElement.prototype.checkVisibility = () => true;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  document.body.innerHTML = "<button>연 버튼</button><div></div>";
  root = createRoot(document.querySelector("div")!);
});
afterEach(async () => {
  await settle(() => root.unmount());
  vi.useRealTimers();
});

const onClose = vi.fn();

let show: () => void;
let setEditor: (editor: Editor | null) => void;

/** 열려 있는 챕터는 `0` 이다. */
function bookWith(editor: Editor | null): BookSession {
  const current = editor && ({ chapterId: "0", editor } as unknown as ChapterSession);
  return { projectId, current, statuses: new Map() } as unknown as BookSession;
}

async function open(panel: "find" | "stats", first: Editor | null = null): Promise<void> {
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => {
        const [editor, set] = useState(first);
        const [isOpen, setOpen] = useState(false);
        setEditor = set;
        show = () => setOpen(true);
        return panel === "find" ? (
          <Find
            bodies={bodies}
            book={bookWith(editor)}
            onClose={onClose}
            onOpen={show}
            open={isOpen}
          />
        ) : (
          <Stats bodies={bodies} book={bookWith(editor)} onClose={onClose} open={isOpen} />
        );
      },
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await settle(() =>
    root.render(
      // 개발 서버도 이렇게 그린다.
      <StrictMode>
        <RouterProvider router={router as never} />
      </StrictMode>,
    ),
  );
  await settle(() => show());
}

async function type(text: string): Promise<void> {
  const input = field();
  await settle(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("찾는 말을 적기 전에는 어디에서 찾는지만 알린다", async () => {
  server.latest = chapters(3);
  await open("find");
  expect(document.activeElement).toBe(field());
  expect(body()).toContain("지금 챕터의 본문과 모든 챕터의 제목에서 찾습니다");
  expect(body()).not.toContain("찾는 말이 없습니다.");
  await type("  ");
  expect(body()).not.toContain("찾는 말이 없습니다.");
});

it("맞는 제목이 없으면 제목의 묶음을 두지 않는다", async () => {
  server.latest = chapters(3);
  await open("find");
  await type("외전");
  expect(body()).not.toContain("챕터 제목");
});

it("맞는 제목이 많으면 다섯 개부터 보이고 모두 몇 개인지 알린다", async () => {
  server.latest = chapters(1000);
  await open("find");
  await type("화");
  expect(titles()).toHaveLength(5);
  expect(more()?.textContent).toBe("더 보기 · 995개 남음");
  await settle(() => more()?.click());
  expect(titles()).toHaveLength(50);
  await type("1000화".normalize("NFD"));
  expect(titles()).toEqual(["1000화"]);
  expect(more()).toBeUndefined();
});

it("로그인이 풀려도 찾던 제목이 남는다", async () => {
  server.latest = chapters(3);
  await open("find");
  await type("2");
  server.latest = new ConvexError({ code: "unauthenticated" });
  await type("2화");
  expect(titles()).toEqual(["2화"]);
});

it("본문이 열리지 않았으면 찾기가 그렇다고 알린다", async () => {
  server.latest = chapters(1);
  await open("find");
  await type("화");
  expect(body()).toContain("본문이 열리면 찾습니다.");
});

it("챕터를 옮겨 본문이 닫히면 앞 챕터에서 찾은 것을 남기지 않는다", async () => {
  server.latest = chapters(1);
  const editor = createManuscriptEditor(
    {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "화요일의 화" }] }],
    },
    createImageUrls(() => Promise.resolve([])),
  );
  await open("find", editor);
  await type("화");
  expect(body()).toContain("1 / 2");
  editor.destroy();
  await settle(() => setEditor(null));
  expect(body()).toContain("본문이 열리면 찾습니다.");
  expect(body()).not.toContain("1 / 2");
});

it("앞에 글자를 쳐 자리가 밀려도 목록을 다시 그리지 않고, 누르면 밀린 자리로 간다", async () => {
  server.latest = chapters(1);
  const paragraph = (text: string) =>
    ({ type: "paragraph", content: [{ type: "text", text }] }) as const;
  const editor = createManuscriptEditor(
    { type: "doc", content: [paragraph("첫 줄"), paragraph("봄 그리고 봄")] },
    createImageUrls(() => Promise.resolve([])),
  );
  await open("find", editor);
  await type("봄");
  const rows = [...document.querySelectorAll<HTMLButtonElement>("li button")];
  expect(rows).toHaveLength(2);
  const changes = new MutationObserver(() => undefined);
  changes.observe(rows[0]!.closest("ul")!, { subtree: true, childList: true, attributes: true });

  await settle(() => editor.commands.insertContentAt(1, "글"));

  expect(changes.takeRecords()).toEqual([]);
  await settle(() => rows[1]?.click());
  const { from } = editor.state.selection;
  expect(from).toBe(editor.state.doc.content.size - 1);
  expect(rows[1]?.getAttribute("aria-current")).toBe("true");
  editor.destroy();
});

it("본문이 열리지 않았으면 통계가 그렇다고 알린다", async () => {
  await open("stats");
  expect(body()).toContain("본문이 열리면 셉니다.");
});

it("Esc 로 닫으면 연 버튼으로 돌아가고, 한글을 조합하는 중에는 닫지 않는다", async () => {
  server.latest = chapters(1);
  const opener = document.querySelector("button")!;
  opener.focus();
  await open("find");
  const press = async (init: KeyboardEventInit) =>
    await settle(() =>
      field().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, ...init }),
      ),
    );
  await press({ isComposing: true });
  expect(onClose).not.toHaveBeenCalled();
  await press({});
  expect(onClose).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(opener);
});
