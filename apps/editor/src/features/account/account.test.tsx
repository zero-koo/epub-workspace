// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthContext } from "../../auth/provider.js";
import { button, close, press, show } from "../library/fakeConvex.js";
import { AccountMenu } from "./index.js";

const did = vi.hoisted(() => ({ steps: [] as string[], hasDrafts: vi.fn(), forget: vi.fn() }));
// 모듈을 부를 때 Convex 클라이언트를 만든다. 붙지는 않는다.
vi.hoisted(() => vi.stubEnv("VITE_CONVEX_URL", "http://127.0.0.1:1"));
vi.mock("../recovery/index.js", () => ({
  hasLocalDrafts: did.hasDrafts,
  forgetLocalDrafts: did.forget,
}));

const QUESTION = "저장하지 못한 글이 이 기기에 있습니다.";

const signOut = vi.fn(async () => {
  did.steps.push("signOut");
  await Promise.resolve();
});
const Screen = () => (
  <AuthContext value={{ phase: "signed-in", signOut }}>
    <AccountMenu />
  </AuthContext>
);

beforeEach(async () => {
  did.steps.length = 0;
  did.forget.mockReset().mockImplementation(() => {
    did.steps.push("forget");
    return Promise.resolve();
  });
  did.hasDrafts.mockReset().mockResolvedValue(false);
  await show(Screen);
  await press("계정");
});

afterEach(close);

const asks = () => document.querySelector("[role=alertdialog]")?.textContent ?? "";

it("남은 글이 없으면 묻지 않고, 이 기기의 글을 지운 뒤 로그아웃한다", async () => {
  await press("로그아웃");
  expect(asks()).toBe("");
  expect(did.steps).toEqual(["forget", "signOut"]);
});

it("남은 글이 있으면 묻고, 「머무르기」는 아무것도 지우지 않는다", async () => {
  did.hasDrafts.mockResolvedValue(true);
  await press("로그아웃");
  expect(asks()).toContain(QUESTION);
  expect(asks()).toContain("로그아웃하면 지워집니다.");
  await press("머무르기");
  expect(did.steps).toEqual([]);
});

it("「지우고 로그아웃」은 지운 뒤에 로그아웃한다", async () => {
  did.hasDrafts.mockResolvedValue(true);
  await press("로그아웃");
  await press("지우고 로그아웃");
  expect(did.steps).toEqual(["forget", "signOut"]);
});

it("지우지 못하면 로그아웃하지 않고 창에 알린다", async () => {
  did.hasDrafts.mockResolvedValue(true);
  did.forget.mockRejectedValue(new Error("IndexedDB"));
  await press("로그아웃");
  await press("지우고 로그아웃");
  expect(did.steps).toEqual([]);
  expect(asks()).toContain("문제가 생겼습니다.");
  expect(button("머무르기")).toBeDefined();
});

it("남은 글이 있는지 알 수 없으면 묻는다", async () => {
  did.hasDrafts.mockRejectedValue(new Error("IndexedDB"));
  await press("로그아웃");
  expect(asks()).toContain(QUESTION);
  expect(did.steps).toEqual([]);
});

it("묻지 않고 로그아웃하다 실패하면 알리고, 다시 시도할 수 있다", async () => {
  did.forget.mockRejectedValueOnce(new Error("비밀"));
  await press("로그아웃");
  expect(asks()).toContain("로그아웃하지 못했습니다.");
  expect(asks()).not.toContain(QUESTION);
  expect(did.steps).toEqual([]);
  await press("다시 시도");
  expect(did.steps).toEqual(["forget", "signOut"]);
});
