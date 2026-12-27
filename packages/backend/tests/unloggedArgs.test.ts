import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { v } from "convex/values";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { api } from "../convex/_generated/api.js";
import type { Id } from "../convex/_generated/dataModel.js";
import { query } from "../convex/_generated/server.js";
import type { SaveResult } from "../convex/chapters.js";
import { unloggedArgs } from "../convex/lib/unloggedArgs.js";
import { ownerQuery } from "../convex/owner.js";

describe("편집기가 보는 타입", () => {
  it("인자와 답이 그대로 추론된다", () => {
    expectTypeOf<FunctionArgs<typeof api.chapters.save>>().toEqualTypeOf<{
      chapterId: Id<"chapters">;
      doc: string;
      baseVersion: number;
    }>();
    expectTypeOf<FunctionReturnType<typeof api.chapters.save>>().toEqualTypeOf<SaveResult>();
    expectTypeOf<FunctionArgs<typeof api.chapters.saveManual>["memo"]>().toEqualTypeOf<
      string | undefined
    >();
    expectTypeOf<FunctionArgs<typeof api.projects.get>>().toEqualTypeOf<{
      projectId: Id<"projects">;
    }>();
    expectTypeOf<FunctionArgs<typeof api.assets.getUrls>>().toEqualTypeOf<{
      assetIds: Id<"assets">[];
    }>();
    expectTypeOf<keyof FunctionArgs<typeof api.projects.list>>().toBeNever();
  });

  it("handler 도 선언한 인자를 받는다", () => {
    ownerQuery({
      args: { title: v.string() },
      handler: (_ctx, args) => expectTypeOf(args).toEqualTypeOf<{ title: string }>(),
    });
  });
});

it("검사기를 선언하지 않은 함수는 만들 수 없다", () => {
  expect(() => unloggedArgs(query)({ handler: () => null })).toThrow(
    "인자의 검사기를 선언하지 않은 함수",
  );
});

it("요청의 `__proto__` 필드와 둘째 인자도 Convex 처럼 거절한다", () => {
  const { invokeQuery } = unloggedArgs(query)({
    args: { memo: v.optional(v.string()) },
    handler: () => null,
  }) as unknown as { invokeQuery: (args: string) => Promise<string> };

  return Promise.all([
    expect(invokeQuery('[{"memo":"메모"}]')).resolves.toBe("null"),
    ...['[{"__proto__":{"memo":1}}]', "[{},{}]"].map((args) =>
      expect(invokeQuery(args)).rejects.toMatchObject({
        data: '{"code":"invalid-arguments"}',
      }),
    ),
  ]);
});
