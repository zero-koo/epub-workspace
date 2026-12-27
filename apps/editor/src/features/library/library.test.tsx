// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { books, button, close, FakeConvex, press, settle, show } from "./fakeConvex.js";
import { Library } from "./index.js";

const startImport = vi.hoisted(() => vi.fn());
vi.mock("../imports/index.js", () => ({ useStartImport: () => startImport }));
vi.mock("../account/index.js", () => ({ AccountMenu: () => null }));
vi.mock("../recovery/index.js", () => ({ UnsavedNotice: () => <p>남은 글 알림</p> }));

const NOT_EPUB = "EPUB 파일이 아니거나 파일이 깨졌습니다.";
const FULL = "책은 20권까지 둘 수 있습니다. 쓰지 않는 책을 휴지통으로 옮겨 주세요.";

let convex: FakeConvex;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  startImport.mockClear();
  convex = new FakeConvex();
  await show(Library, convex);
});

afterEach(async () => {
  await close();
  vi.useRealTimers();
});

const text = () => document.body.textContent;
const file = (name: string, content = "x") => new File([content], name);

/** jsdom 에는 `DataTransfer` 가 없다. */
function dragEvent(type: string, files: File[]): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  return Object.assign(event, { dataTransfer: { types: ["Files"], files }, relatedTarget: null });
}
async function drop(...files: File[]): Promise<Event> {
  const event = dragEvent("drop", files);
  await settle(() => document.dispatchEvent(event));
  return event;
}

it("불러오는 중에는 200ms 뒤에 빈 칸 여섯 개를 보인다", async () => {
  const cells = () => document.querySelectorAll("[aria-busy=true] .aspect-2\\/3").length;
  expect(cells()).toBe(0);
  await settle(() => vi.advanceTimersByTime(200));
  expect(cells()).toBe(6);
});

it("못 불러오면 알리고, 다시 시도하면 새로 받는다", async () => {
  await convex.reply({ error: new Error("비밀") });
  expect(document.querySelector("[role=alert]")?.textContent).toBe("서재를 불러오지 못했습니다.");
  expect(text()).not.toContain("비밀");

  convex.answer = { data: books(1) };
  await press("다시 시도");
  expect(document.querySelector("[role=alert]")).toBeNull();
  expect(text()).toContain("책 0");
});

it("저장하지 못한 글의 알림이 격자 위에 있다", async () => {
  await convex.reply({ data: books(1) });
  const notice = [...document.querySelectorAll("p")].find((p) => p.textContent === "남은 글 알림");
  const grid = document.querySelector("main ul")!;
  expect(notice?.compareDocumentPosition(grid)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

it("EPUB 을 화면에 놓으면 받은 파일로 가져오기를 시작한다", async () => {
  await convex.reply({ data: [] });
  const book = file("봄밤.EPUB");
  await settle(() => document.dispatchEvent(dragEvent("dragover", [book])));
  expect(text()).toContain("여기에 놓으면 새 책으로 가져옵니다");

  const event = await drop(book);
  expect(startImport.mock.calls).toEqual([[[book]]]);
  // 막지 않으면 브라우저가 파일을 연다.
  expect(event.defaultPrevented).toBe(true);
  expect(text()).not.toContain("여기에 놓으면");
});

it("고른 파일로도 시작한다", async () => {
  await convex.reply({ data: [] });
  const book = file("봄밤.epub");
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [book] });
  await settle(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  expect(startImport.mock.calls).toEqual([[[book]]]);
});

it("EPUB 이 아닌 파일은 까닭과 이름을 보이고 시작하지 않는다", async () => {
  await convex.reply({ data: [] });
  await drop(file("표지.png"));
  expect(startImport).not.toHaveBeenCalled();
  expect(document.querySelector("[role=alert]")?.textContent).toBe(`${NOT_EPUB}표지.png`);
});

it("책이 20권이면 새 책과 가져오기를 누르거나 파일을 놓을 때 알린다", async () => {
  await convex.reply({ data: books(20) });
  expect(document.querySelectorAll("main li")).toHaveLength(20);
  expect(text()).not.toContain(FULL);
  await press("새 책");
  expect(text()).toContain(FULL);
  expect(document.querySelector("[role=dialog]")).toBeNull();

  await convex.reply({ data: books(19) });
  await press("새 책");
  expect(text()).not.toContain(FULL);
  expect(document.querySelector("[role=dialog]")).not.toBeNull();
  await press("그만두기");
  await settle(() => vi.runAllTimers());

  await convex.reply({ data: books(20) });
  await drop(file("봄밤.epub"));
  expect(text()).toContain(FULL);
  expect(startImport).not.toHaveBeenCalled();
  expect(button("가져오기").hasAttribute("disabled")).toBe(false);
});
