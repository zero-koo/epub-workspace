import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { BookBodies as Page } from "@epub/backend/convex/bookText.js";
import { expect, it, vi } from "vitest";
import { createBookBodies } from "./bookBodies.js";

const id = (name: string) => name as Id<"chapters">;
const body = (chapter: string, version: number) => ({
  ...{ chapterId: id(chapter), version },
  ...{ doc: `${chapter}의 ${version}번째 글`, docSchemaVersion: 1 },
});

it("끝까지 나눠 읽고, 다시 부르면 읽은 뒤에 바뀐 것만 묻는다", async () => {
  const pages: Record<number, Page> = {
    0: { bodies: [body("가", 1)], next: 10, isDone: false },
    10: { bodies: [body("나", 1)], next: 20, isDone: true },
    20: { bodies: [body("가", 2)], next: 30, isDone: true },
  };
  const read = vi.fn(async (after: number) => await Promise.resolve(pages[after] as Page));
  const store = createBookBodies(read);
  const seen: [number, boolean][] = [];
  store.subscribe(() => seen.push([store.current().bodies.size, store.current().isComplete]));

  await store.refresh();
  expect(seen).toEqual([
    [1, false],
    [2, true],
  ]);
  const unchanged = store.current().bodies.get(id("나"));
  await store.refresh();
  expect(read.mock.calls).toEqual([[0], [10], [20]]);
  expect(store.current().bodies.get(id("가"))?.version).toBe(2);
  expect(store.current().bodies.get(id("나"))).toBe(unchanged);
});

it("읽는 중에 여러 번 불러도 한 번만 더 읽고, 부른 뒤의 글까지 받는다", async () => {
  const answers: ((page: Page) => void)[] = [];
  const read = vi.fn(
    async () =>
      await new Promise<Page>((resolve) => {
        answers.push(resolve);
      }),
  );
  const store = createBookBodies(read);
  const first = store.refresh();
  const others = Promise.all([store.refresh(), store.refresh()]);
  expect(read).toHaveBeenCalledTimes(1);
  answers[0]?.({ bodies: [body("가", 1)], next: 1, isDone: true });
  await first;
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  answers[1]?.({ bodies: [body("가", 2)], next: 2, isDone: true });
  await others;
  expect(read).toHaveBeenCalledTimes(2);
  expect(store.current().bodies.get(id("가"))?.version).toBe(2);
});

it("방금 저장한 글을 늦게 온 옛 글로 덮지 않는다", async () => {
  const store = createBookBodies(
    async () => await Promise.resolve({ bodies: [body("가", 3)], next: 1, isDone: true }),
  );
  store.set(id("가"), body("가", 4));
  await store.refresh();
  expect(store.current().bodies.get(id("가"))?.version).toBe(4);
});

it("읽다가 실패하면 알리고, 다시 부르면 읽던 데서 잇는다", async () => {
  const read = vi
    .fn<(after: number) => Promise<Page>>()
    .mockResolvedValueOnce({ bodies: [body("가", 1)], next: 5, isDone: false })
    .mockRejectedValueOnce(new Error("Server Error"))
    .mockResolvedValueOnce({ bodies: [], next: 6, isDone: true });
  const store = createBookBodies(read);
  await store.refresh();
  expect(store.current()).toMatchObject({ hasFailed: true, isComplete: false });
  await store.refresh();
  expect(store.current()).toMatchObject({ hasFailed: false, isComplete: true });
  expect(read.mock.calls).toEqual([[0], [5], [5]]);
});
