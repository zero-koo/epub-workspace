// @vitest-environment jsdom
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { expect, it, vi } from "vitest";
import { leavingAuthor, startLeaving } from "../../auth/leaving.js";
import { finishLeaving } from "./finishLeaving.js";

const forget = vi.hoisted(() => {
  vi.stubEnv("VITE_CONVEX_URL", "http://127.0.0.1:1");
  return vi.fn(async () => undefined);
});
vi.mock("./draftStore.js", () => ({ idbDraftStore: () => ({ forget }) }));

it("다른 탭의 로그인 갱신이 걸려 있어도 표시를 없앤다. 남으면 다시 로그인해 쓴 원고를 지운다", async () => {
  vi.stubGlobal("navigator", { locks: { request: () => new Promise(() => undefined) } });
  startLeaving("u1" as Id<"users">);
  finishLeaving();
  await vi.waitFor(() => expect(leavingAuthor()).toBeNull());
  expect(forget).toHaveBeenCalledWith("u1");
});
