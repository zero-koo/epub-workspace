// @vitest-environment node

import type { ChapterErrorCode } from "@epub/chapter";
import { mutationGeneric, queryGeneric } from "convex/server";
import type { GenericValidator } from "convex/values";
import { describe, expect, expectTypeOf, it } from "vitest";
import { record } from "../convex/editorEvents.js";
import { jobMutation } from "../convex/jobAccess.js";
import { PUBLIC_ERROR_CODES, type PublicErrorCode } from "../convex/lib/publicErrors.js";
import { unloggedArgs } from "../convex/lib/unloggedArgs.js";
import { ownerQuery } from "../convex/owner.js";
import {
  audit,
  auditErrorCodes,
  type BackendFile,
  backendFiles,
  declaredArgs,
  type ErrorCodes,
} from "./audit.js";
import {
  checkedByConvex,
  computedErrorCodes,
  unwrappedFunctions,
  workerErrorCodes,
  wrapperFiles,
} from "./audit-exceptions.js";

const define = { args: {}, handler: () => null };

/** 파일 하나만 감사한다. */
const auditWith = (file: Partial<BackendFile> & { source: string }, allowed: string[] = []) =>
  audit([{ path: "notes.ts", module: {}, ...file }], {
    wrapperFiles: ["jobAccess.ts", "owner.ts"],
    unwrappedFunctions: allowed,
    checkedByConvex: [],
  });

describe("백엔드 감사", () => {
  it("지금 백엔드는 규칙을 모두 지킨다", async () => {
    const files = await backendFiles();

    expect(files.map(({ path }) => path)).toEqual(
      expect.arrayContaining(["owner.ts", "cleanup/trash.ts", "convex.config.ts"]),
    );
    expect(audit(files, { wrapperFiles, unwrappedFunctions, checkedByConvex })).toEqual([]);
  });

  it("래퍼로 선언한 공개 함수는 지나간다", () => {
    const source = `import { ownerQuery } from "./owner.js";
      export const list = ownerQuery({ args: {}, handler: () => null });`;

    expect(auditWith({ source, module: { list: ownerQuery(define) } })).toEqual([]);
  });

  it("작업 래퍼로 선언한 공개 함수도 지나간다", () => {
    const source = `import { jobMutation } from "./jobAccess.js";
      export const write = jobMutation({ args: {}, handler: () => null });`;

    expect(auditWith({ source, module: { write: jobMutation(define) } })).toEqual([]);
  });

  it("하위 폴더의 파일도 래퍼를 알아본다", () => {
    const source = `import { ownerQuery as read } from "../owner.js";
      export const list = read({ args: {}, handler: () => null });`;

    expect(
      auditWith({ path: "books/notes.ts", source, module: { list: ownerQuery(define) } }),
    ).toEqual([]);
  });
});

describe("래퍼 없이 선언한 공개 함수", () => {
  it("맨 빌더로 선언하면 실패한다", () => {
    const source = `import { query } from "./_generated/server.js";
      export const leak = query({ args: {}, handler: () => null });`;

    expect(auditWith({ source, module: { leak: queryGeneric(define) } })).toEqual([
      "notes:leak: 래퍼 없이 선언한 공개 함수",
      "notes.ts: 래퍼 파일 밖에서 공개 함수 빌더를 가져옴",
    ]);
  });

  it("작업 함수 옆에 래퍼를 빠뜨린 함수가 있으면 그것만 실패한다", () => {
    const source = `import { mutation } from "./_generated/server.js";
      import { jobMutation } from "./jobAccess.js";
      export const write = jobMutation({ args: {}, handler: () => null });
      export const leak = mutation({ args: { jobId, token }, handler: () => null });`;
    const module = { write: jobMutation(define), leak: mutationGeneric(define) };

    expect(auditWith({ source, module })).toEqual([
      "notes:leak: 래퍼 없이 선언한 공개 함수",
      "notes.ts: 래퍼 파일 밖에서 공개 함수 빌더를 가져옴",
    ]);
  });

  it("라이브러리가 만든 공개 함수도 실패한다", () => {
    const source = `import { setup } from "some-library";
      export const { signIn } = setup();`;

    expect(auditWith({ source, module: { signIn: mutationGeneric(define) } })).toEqual([
      "notes:signIn: 래퍼 없이 선언한 공개 함수",
    ]);
  });

  it("래퍼와 이름만 같은 함수로 선언하면 실패한다", () => {
    const source = `import { ownerQuery } from "./elsewhere.js";
      export const leak = ownerQuery({ args: {}, handler: () => null });`;

    expect(auditWith({ source, module: { leak: queryGeneric(define) } })).toEqual([
      "notes:leak: 래퍼 없이 선언한 공개 함수",
    ]);
  });

  it("예외에 이름을 적은 함수만 지나간다", () => {
    const source = `import { query } from "./_generated/server.js";
      export const me = query({ args: {}, handler: () => null });
      export const leak = query({ args: {}, handler: () => null });`;
    const module = { me: unloggedArgs(queryGeneric)(define), leak: queryGeneric(define) };

    expect(auditWith({ source, module }, ["notes:me"])).toEqual([
      "notes:leak: 래퍼 없이 선언한 공개 함수",
    ]);
  });

  it("없어진 함수가 예외에 남아 있으면 실패한다", () => {
    expect(auditWith({ source: "" }, ["notes:gone"])).toEqual([
      "notes:gone: 예외에 적혀 있지만 없는 공개 함수",
    ]);
  });

  it.each([
    'import { action } from "./_generated/server.js";',
    'import { httpAction } from "./_generated/server.js";',
    'import { mutation as write } from "../convex/_generated/server";',
    'import * as server from "./_generated/server.js";',
    'export { query } from "./_generated/server.js";',
    'export * from "./_generated/server.js";',
    'const { query } = await import("./_generated/server.js");',
    'import { queryGeneric } from "convex/server";',
  ])("맨 빌더를 가져오면 실패한다: %s", (source) => {
    expect(auditWith({ source })).toEqual(["notes.ts: 래퍼 파일 밖에서 공개 함수 빌더를 가져옴"]);
  });

  it.each([
    'import { internalMutation } from "./_generated/server.js";',
    'import { env, type QueryCtx } from "./_generated/server.js";',
    'import type { query } from "./_generated/server.js";',
    'import { cronJobs } from "convex/server";',
  ])("내부 함수와 타입은 가져와도 된다: %s", (source) => {
    expect(auditWith({ source })).toEqual([]);
  });
});

it("래퍼로 선언했어도 Convex 에 인자 검사를 맡기면 실패한다", () => {
  const source = `import { ownerQuery } from "./owner.js";
    export const list = ownerQuery({ args: {}, handler: () => null });`;

  expect(auditWith({ source, module: { list: queryGeneric(define) } })).toEqual([
    "notes:list: 어긋난 인자가 로그에 남는 공개 함수",
  ]);
});

it("래퍼를 거치지 않아도 되는 함수도 Convex 에 인자 검사를 맡기면 실패한다", () => {
  const source = "export const me = build();";

  expect(auditWith({ source, module: { me: queryGeneric(define) } }, ["notes:me"])).toEqual([
    "notes:me: 어긋난 인자가 로그에 남는 공개 함수",
  ]);
});

describe("신원을 읽는 두 번째 파일", () => {
  it.each([
    "export const whoami = (ctx) => ctx.auth.getUserIdentity();",
    "export const whoami = (ctx) => ctx.auth;",
    'export const whoami = (ctx) => ctx["auth"];',
    "export const whoami = ({ auth }) => auth;",
    "export const whoami = (ctx) => { const { auth: login } = ctx; return login; };",
    'import { getAuthUserId } from "@convex-dev/auth/server";',
  ])("실패한다: %s", (source) => {
    expect(auditWith({ source })).toEqual(["notes.ts: owner.ts 밖에서 신원을 읽음"]);
  });

  it("인증 컴포넌트의 이름은 신원이 아니다", () => {
    const source = "export const { signOut } = setupConvexAuth({ component: components.auth });";

    expect(auditWith({ source })).toEqual([]);
  });
});

describe("Blob 을 부르는 두 번째 파일", () => {
  it.each([
    'import { del } from "@vercel/blob";',
    'import { upload } from "@vercel/blob/client";',
    'export { del } from "@vercel/blob";',
    'export const load = () => import("@vercel/blob");',
    "export const load = () => import(`@vercel/blob`);",
    'const { del } = require("@vercel/blob");',
  ])("실패한다: %s", (source) => {
    expect(auditWith({ source })).toEqual(["notes.ts: blobStore.ts 밖에서 @vercel/blob 을 가져옴"]);
  });

  it("blobStore.ts 는 가져와도 된다", () => {
    const source = 'import { del } from "@vercel/blob";';

    expect(auditWith({ path: "blobStore.ts", source })).toEqual([]);
  });
});

describe("감사 로그에 쓰는 두 번째 파일", () => {
  it.each([
    'export const log = (ctx, row) => ctx.db.insert("auditLog", row);',
    'export const wipe = (ctx, id) => ctx.db.delete("auditLog", id);',
    "export const log = (ctx, row) => ctx.db.insert(`auditLog`, row);",
    'const table = "auditLog"; export const log = (ctx, row) => ctx.db.insert(table, row);',
  ])("실패한다: %s", (source) => {
    expect(auditWith({ source })).toEqual(["notes.ts: audit.ts 밖에서 auditLog 를 다룸"]);
  });

  it("audit.ts 는 써도 된다", () => {
    const source = 'export const log = (ctx, row) => ctx.db.insert("auditLog", row);';

    expect(auditWith({ path: "audit.ts", source })).toEqual([]);
  });
});

describe("감사 로그를 고치거나 지우는 코드", () => {
  it.each([
    'export const wipe = (ctx, id) => ctx.db.delete("auditLog", id);',
    'export const edit = (ctx, id) => ctx.db.patch("auditLog", id, { notes: "" });',
    'export const edit = (ctx, id, row) => ctx.db["replace"]("auditLog", id, row);',
    "export const wipe = ({ db: { delete: remove } }, id) => remove(id);",
  ])("audit.ts 에 있어도 실패한다: %s", (source) => {
    expect(auditWith({ path: "audit.ts", source })).toEqual([
      "audit.ts: 추가만 하는 auditLog 를 고치거나 지움",
    ]);
  });
});

describe("던지는 오류 코드", () => {
  const none: ErrorCodes = { heardByScreen: [], heardByWorker: {}, computed: {} };
  const codesOf = (source: string, codes: Partial<ErrorCodes> = {}) =>
    auditErrorCodes([{ path: "notes.ts", source }], { ...none, ...codes });

  it("지금 백엔드가 던지는 코드는 모두 목록에 있고, 목록에는 던지는 코드만 있다", async () => {
    expect(
      auditErrorCodes(await backendFiles(), {
        heardByScreen: PUBLIC_ERROR_CODES,
        heardByWorker: workerErrorCodes,
        computed: computedErrorCodes,
      }),
    ).toEqual([]);
  });

  it("화면이 보는 타입에는 본문 검사의 코드까지 있고 아무 글자나 되지는 않는다", () => {
    expectTypeOf<ChapterErrorCode>().toExtend<PublicErrorCode>();
    expectTypeOf<"image-not-found">().toExtend<PublicErrorCode>();
    expectTypeOf<"invalid-job-token">().not.toExtend<PublicErrorCode>();
    expectTypeOf<string>().not.toExtend<PublicErrorCode>();
  });

  it.each([
    'throw new ConvexError({ code: "new-code" });',
    "throw new ConvexError({ code: `new-code` });",
    'const failure = () => new ConvexError({ field: "제목", code: "new-code" });',
    'import { ConvexError as Failure } from "convex/values"; throw new Failure({ code: "new-code" });',
    'import * as values from "convex/values"; throw new values.ConvexError({ code: "new-code" });',
  ])("목록에 없는 코드를 던지면 실패한다: %s", (source) => {
    expect(codesOf(source)).toEqual(["notes.ts: 목록에 없는 오류 코드 new-code"]);
    expect(codesOf(source, { heardByScreen: ["new-code"] })).toEqual([]);
    expect(codesOf(source, { heardByWorker: { "notes.ts": ["new-code"] } })).toEqual([]);
    // 작업자의 파일에만 적은 코드를 다른 파일이 던지면 화면이 듣는다.
    expect(codesOf(source, { heardByWorker: { "job.ts": ["new-code"] } })).toContain(
      "notes.ts: 목록에 없는 오류 코드 new-code",
    );
  });

  it.each([
    ['throw new ConvexError({ code: "missing-" + field });', '"missing-" + field'],
    ["/* 한글 */ throw new ConvexError({ code });", "code"],
    ["throw new ConvexError({ code: error.code });", "error.code"],
    ["throw new ConvexError(data);", "data"],
    ['throw new ConvexError({ code: "a", ...data });', '{ code: "a", ...data }'],
    ['throw new ConvexError("원고");', '"원고"'],
  ])("실행해야 아는 코드는 될 수 있는 값을 적어야 한다: %s", (source, place) => {
    const key = `notes.ts: ${place}`;

    expect(codesOf(source)).toEqual([`${key}: 될 수 있는 값을 적지 않은 오류 코드`]);
    expect(codesOf(source, { computed: { [key]: ["new-code"] } })).toEqual([
      "notes.ts: 목록에 없는 오류 코드 new-code",
    ]);
    expect(
      codesOf(source, { computed: { [key]: ["new-code"] }, heardByScreen: ["new-code"] }),
    ).toEqual([]);
  });

  it("더 던지지 않는 코드나 자리가 목록에 남거나 두 목록에 함께 있으면 실패한다", () => {
    expect(codesOf("", { heardByScreen: ["gone"], computed: { "notes.ts: code": [] } })).toEqual([
      "notes.ts: code: 예외에 적혀 있지만 없는 자리",
      "gone: 목록에 있지만 던지지 않는 오류 코드",
    ]);
    const source = 'throw new ConvexError({ code: "both" });';
    expect(
      codesOf(source, { heardByScreen: ["both"], heardByWorker: { "notes.ts": ["both"] } }),
    ).toEqual(["notes.ts: both: 두 목록에 모두 있는 오류 코드"]);
  });
});

it("editorEvents.record 의 인자에는 정해진 이름, 숫자, 참거짓만 들어간다", () => {
  const kindsOf = (type: GenericValidator): string[] => {
    switch (type.kind) {
      case "object":
        return Object.values<GenericValidator>(type.fields).flatMap(kindsOf);
      case "union":
        return type.members.flatMap(kindsOf);
      default:
        return [type.kind];
    }
  };

  expect(new Set(kindsOf(declaredArgs(record)!))).toEqual(
    new Set(["literal", "float64", "boolean"]),
  );
});
