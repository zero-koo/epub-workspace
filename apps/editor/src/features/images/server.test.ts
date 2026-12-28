import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ConvexReactClient } from "convex/react";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { convexImageServer } from "./server.js";

const action = vi.fn();
const server = convexImageServer(
  { action } as unknown as ConvexReactClient,
  "p1" as Id<"projects">,
);
const FILE = ["f1" as Id<"files">];

beforeEach(() => {
  vi.useFakeTimers();
  action.mockReset();
});
afterEach(() => vi.useRealTimers());

it("쓰기 한도에 걸리면 쉬었다가 다시 부른다", async () => {
  // 배포된 서버는 까닭을 숨긴 이 글만 준다.
  action.mockRejectedValueOnce(new Error("Server Error"));
  action.mockResolvedValueOnce([]);
  const reserving = server.requestUploads([]);
  await vi.advanceTimersByTimeAsync(3000);
  expect(await reserving).toEqual([]);

  action.mockRejectedValueOnce(new Error("Server Error")).mockResolvedValue([{ assetId: "a1" }]);
  const registering = server.register(FILE);
  await vi.advanceTimersByTimeAsync(3000);
  expect(await registering).toEqual([{ assetId: "a1" }]);
});

it("서버가 까닭을 말하면 다시 부르지 않는다", async () => {
  action.mockRejectedValue(new ConvexError({ code: "not-found" }));
  await expect(server.register(FILE)).rejects.toThrow(ConvexError);
  expect(action).toHaveBeenCalledTimes(1);
});
