// @vitest-environment node
/** 가짜 `pnpm` 으로 Vercel 빌드를 돌려, 어떤 환경에서 무엇이 배포되는지 본다. */

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const SCRIPT = resolve(import.meta.dirname, "../scripts/vercel-build.sh");
const HIDDEN = "hidden-part";
const PROD_KEY = `prod:happy-animal-123|${HIDDEN}`;
const DEPLOY = "exec convex deploy --cmd pnpm -w run build";
const BUILD = "-w run build";

/** 스크립트가 출력 폴더에 쓰므로 레포가 아니라 이 폴더에서 돌린다. */
let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "vercel-build-"));
  cpSync(SCRIPT, join(root, "packages/backend/scripts/vercel-build.sh"));
  mkdirSync(join(root, "apps/editor"), { recursive: true });
  writeFileSync(join(root, "pnpm"), '#!/bin/sh\necho "$*" >> "$CALLS"\nexit $PNPM_STATUS\n');
  chmodSync(join(root, "pnpm"), 0o755);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function build(env: Record<string, string>) {
  const calls = join(root, "calls");
  const { status, stdout, stderr } = spawnSync("sh", ["packages/backend/scripts/vercel-build.sh"], {
    cwd: root,
    env: { PATH: `${root}:/usr/bin:/bin`, CALLS: calls, PNPM_STATUS: "0", ...env },
    encoding: "utf8",
  });
  return {
    isDone: status === 0,
    said: stdout + stderr,
    hasOutput: existsSync(join(root, "apps/editor/.output/robots.txt")),
    ran: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [],
  };
}

it("Production 은 앱 빌드를 거쳐 운영에 배포한다", () => {
  const { isDone, said, ran } = build({ VERCEL_ENV: "production", CONVEX_DEPLOY_KEY: PROD_KEY });
  expect(isDone).toBe(true);
  expect(said).not.toContain(HIDDEN);
  expect(ran).toEqual([DEPLOY]);
});

it.each(["production", "preview"])("%s 에서 pnpm 이 실패하면 빌드도 실패한다", (name) => {
  const { isDone, hasOutput } = build({
    VERCEL_ENV: name,
    CONVEX_DEPLOY_KEY: PROD_KEY,
    PNPM_STATUS: "1",
  });
  expect(isDone).toBe(false);
  expect(hasOutput).toBe(false);
});

it.each(["production", "preview"])("%s 는 앱이 없어도 출력 폴더를 비워 두지 않는다", (name) => {
  const { hasOutput } = build({ VERCEL_ENV: name, CONVEX_DEPLOY_KEY: PROD_KEY });
  expect(hasOutput).toBe(true);
});

it("앱이 생기면 출력 폴더에 손대지 않는다", () => {
  writeFileSync(join(root, "apps/editor/package.json"), "{}");
  const { isDone, hasOutput } = build({ VERCEL_ENV: "preview" });
  expect(isDone).toBe(true);
  expect(hasOutput).toBe(false);
});

it.each([
  ["키가 없으면", {}],
  ["키가 비어 있으면", { CONVEX_DEPLOY_KEY: "" }],
  ["개발용 키면", { CONVEX_DEPLOY_KEY: `dev:happy-animal-123|${HIDDEN}` }],
  ["미리보기용 키면", { CONVEX_DEPLOY_KEY: `preview:team:project|${HIDDEN}` }],
])("Production 에서 %s 아무것도 돌리지 않고 이유를 알리며 실패한다", (_, env) => {
  const { isDone, said, ran } = build({ VERCEL_ENV: "production", ...env });
  expect(isDone).toBe(false);
  expect(said).toContain("CONVEX_DEPLOY_KEY");
  expect(said).not.toContain(HIDDEN);
  expect(ran).toEqual([]);
});

it.each([
  ["preview", {}],
  ["preview", { CONVEX_DEPLOY_KEY: PROD_KEY }],
  ["development", {}],
])("%s 는 배포하지 않는 이유를 알리고 앱만 빌드한다 (%o)", (name, env) => {
  const { isDone, said, ran } = build({ VERCEL_ENV: name, ...env });
  expect(isDone).toBe(true);
  expect(said).toContain(name);
  expect(said).not.toContain(HIDDEN);
  expect(ran).toEqual([BUILD]);
});

it("운영 빌드인지 알 수 없으면 실패한다", () => {
  const { isDone, said, ran } = build({ CONVEX_DEPLOY_KEY: PROD_KEY });
  expect(isDone).toBe(false);
  expect(said).toContain("VERCEL_ENV");
  expect(said).not.toContain(HIDDEN);
  expect(ran).toEqual([]);
});
