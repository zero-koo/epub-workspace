// @vitest-environment jsdom
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ConvexReactClient } from "convex/react";
import { beforeEach, expect, it, vi } from "vitest";

const ME = "u1" as Id<"users">;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

async function openedDevice() {
  const device = await import("./device.js");
  device.openDevice({} as ConvexReactClient);
  return device;
}

it("화면을 열자마자 로그아웃해도, 누구인지 알 때까지 기다렸다가 남은 글이 없다고 답한다", async () => {
  const { hasLocalDrafts, rememberAuthor } = await openedDevice();
  const asked = hasLocalDrafts();
  rememberAuthor(ME);
  await expect(asked).resolves.toBe(false);
});

it("끝내 누구인지 모르면 남은 글이 있는지 답하지 않는다", async () => {
  const { hasLocalDrafts } = await openedDevice();
  const asked = expect(hasLocalDrafts()).rejects.toThrow("아직 작가를 모른다");
  await vi.advanceTimersByTimeAsync(3000);
  await asked;
});
