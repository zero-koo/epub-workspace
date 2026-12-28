// @vitest-environment jsdom
import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { afterEach, expect, it } from "vitest";
import { useLiveQuery } from "./liveQuery.js";
import { close, FakeConvex, press, show, text } from "./testing.js";

function Titles() {
  const { value, error, retry } = useLiveQuery(api.chapters.list, {
    projectId: "book" as Id<"projects">,
  });
  return (
    <button onClick={retry} type="button">
      {value?.map(({ title }) => title).join()} {error === null ? "정상" : "실패"}
    </button>
  );
}

afterEach(close);

it("받은 값은 나중에 실패해도 남고, 다시 물으면 새 값이 온다", async () => {
  const convex = new FakeConvex({ "chapters:list": [{ title: "1화" }] });
  await show(convex, <Titles />);
  expect(text()).toBe("1화 정상");
  await convex.reply({ "chapters:list": new Error("서버의 글") });
  expect(text()).toBe("1화 실패");
  convex.server["chapters:list"] = [{ title: "2화" }];
  await press("1화 실패");
  expect(text()).toBe("2화 정상");
});
