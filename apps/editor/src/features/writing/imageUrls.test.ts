import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createImageUrls } from "./imageUrls.js";

const load = vi.fn<(ids: string[]) => Promise<string[]>>();
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  load.mockReset();
  load.mockImplementation((ids) => Promise.resolve(ids.map((id) => `https://blob/${id}`)));
});
afterEach(() => {
  vi.useRealTimers();
});

it("한꺼번에 찾은 이미지를 100개씩 모아 한 번만 받는다", async () => {
  const urls = createImageUrls(load);
  const ids = Array.from({ length: 150 }, (_, index) => `i${index}`);
  for (const id of [...ids, ...ids]) {
    urls.want(id);
  }
  await settle();
  expect(load.mock.calls.map(([asked]) => asked.length)).toEqual([100, 50]);
  expect(urls.current().get("i149")).toBe("https://blob/i149");
});

it("하나가 지워져 묶음이 거절되면 나머지를 따로 받는다", async () => {
  load.mockImplementation((ids) =>
    ids.includes("gone")
      ? Promise.reject(new Error("없다"))
      : Promise.resolve(ids.map((id) => `https://blob/${id}`)),
  );
  const urls = createImageUrls(load);
  for (const id of ["a", "gone", "b"]) {
    urls.want(id);
  }
  await settle();
  expect([...urls.current().keys()]).toEqual(["a", "b"]);
});

it("열리지 않는 주소는 새로 받되, 1분 안에는 또 받지 않는다", async () => {
  const urls = createImageUrls(load);
  urls.want("a");
  await settle();
  urls.broken("a");
  await settle();
  expect(load).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  urls.broken("a");
  await settle();
  expect(load).toHaveBeenCalledTimes(2);
});

it("끊겨서 못 받은 주소를 다시 이어지면 받는다", async () => {
  load.mockRejectedValueOnce(new Error("끊김"));
  const urls = createImageUrls(load);
  urls.want("a");
  await settle();
  expect(urls.current().size).toBe(0);
  urls.retry();
  await settle();
  expect(urls.current().get("a")).toBe("https://blob/a");
  urls.retry();
  await settle();
  expect(load).toHaveBeenCalledTimes(2);
});
