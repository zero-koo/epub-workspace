import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { afterEach, beforeEach, expect, it } from "vitest";
import { isUnaffected, workspaceClosure } from "../scripts/skip-deploy.js";

const REPO = resolve(import.meta.dirname, "../../..");

let root: string;
let deployed: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();

function commit(...files: string[]) {
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), `changed ${Math.random()}`);
  }
  git(root, "add", "-A");
  git(root, "commit", "--no-verify", "-m", "change");
}

const manifest = (dir: string, name: string, dependencies: Record<string, string> = {}) => {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, "package.json"), JSON.stringify({ name, dependencies }));
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "skip-deploy-"));
  git(root, "init", "-b", "main");
  manifest("apps/worker", "@epub/worker", { "@epub/epub": "workspace:*", yauzl: "3.4.0" });
  manifest("packages/epub", "@epub/epub", { "@epub/xml": "workspace:*" });
  manifest("packages/xml", "@epub/xml");
  manifest("packages/backend", "@epub/backend", { "@epub/xml": "workspace:*" });
  // 아직 비어 있는 앱의 폴더
  mkdirSync(join(root, "apps/editor"));
  commit("README.md");
  deployed = git(root, "rev-parse", "HEAD");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

it.each([
  ["문서", "docs/ARCHITECTURE.md"],
  ["백엔드", "packages/backend/convex/jobs.ts"],
  ["편집기", "apps/editor/src/main.ts"],
  ["CI", ".github/workflows/ci.yml"],
])("%s 만 바뀌면 건너뛴다", (_, file) => {
  commit(file);
  expect(isUnaffected(root, deployed)).toBe(true);
});

it.each([
  ["작업자", "apps/worker/src/index.ts"],
  ["바로 기대는 패키지", "packages/epub/src/index.ts"],
  ["건너서 기대는 패키지", "packages/xml/src/index.ts"],
  ["잠금 파일", "pnpm-lock.yaml"],
])("%s 가 바뀌면 배포한다", (_, file) => {
  commit(file, "docs/ARCHITECTURE.md");
  expect(isUnaffected(root, deployed)).toBe(false);
});

it("배포에 실패한 커밋의 변경은 다음 커밋이 상관없어도 배포한다", () => {
  commit("apps/worker/src/index.ts");
  commit("docs/ARCHITECTURE.md");
  expect(isUnaffected(root, deployed)).toBe(false);
});

it("앞 배포를 모르거나 찾을 수 없으면 배포한다", () => {
  expect(isUnaffected(root, undefined)).toBe(false);
  expect(isUnaffected(root, "")).toBe(false);
  expect(isUnaffected(root, "0".repeat(40))).toBe(false);
});

it("얕은 복제본에 앞 배포의 커밋이 없으면 받아 와서 견준다", () => {
  commit("docs/ARCHITECTURE.md");
  commit("docs/REQUIREMENTS.md");
  const clone = join(root, "clone");
  git(root, "clone", "--depth=1", `file://${root}`, clone);
  expect(isUnaffected(clone, deployed)).toBe(true);
});

it("이 레포에서 작업자가 기대는 것에 백엔드가 없다", () => {
  const closure = workspaceClosure(REPO, "@epub/worker");
  expect(closure).toContain("apps/worker");
  expect(closure).not.toContain("packages/backend");
});

it("의존성을 설치하지 않은 곳에서도 돌고, 앞 배포가 없으면 1 로 끝난다", () => {
  const script = "apps/worker/scripts/skip-deploy.ts";
  cpSync(join(REPO, script), join(root, script), { recursive: true });
  const run = (since: string) => () =>
    execFileSync(process.execPath, [script], {
      cwd: root,
      env: { PATH: "/usr/bin:/bin", VERCEL_GIT_PREVIOUS_SHA: since },
      stdio: "ignore",
    });
  expect(run("")).toThrow(expect.objectContaining({ status: 1 }));
  expect(run(git(root, "rev-parse", "HEAD"))).not.toThrow();
});
