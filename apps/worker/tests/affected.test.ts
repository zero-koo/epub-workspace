import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { afterEach, beforeEach, expect, it } from "vitest";
import { isAffected, lockedFor, workerDirs } from "../scripts/lib/affected.js";

const REPO = resolve(import.meta.dirname, "../../..");

const LOCKFILE = `lockfileVersion: '9.0'

importers:

  apps/worker:
    dependencies:
      '@epub/epub':
        specifier: workspace:*
        version: link:../../packages/epub
      yauzl:
        specifier: 3.4.0
        version: 3.4.0

  packages/backend:
    dependencies:
      convex:
        specifier: 1.0.0
        version: 1.0.0

  packages/epub: {}

  packages/xml: {}

packages:

  convex@1.0.0:
    resolution: {integrity: sha512-convex}

  pend@1.2.0:
    resolution: {integrity: sha512-pend}

  yauzl@3.4.0:
    resolution: {integrity: sha512-yauzl}

snapshots:

  convex@1.0.0: {}

  pend@1.2.0: {}

  yauzl@3.4.0:
    dependencies:
      pend: 1.2.0
`;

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
  writeFileSync(join(root, "pnpm-lock.yaml"), LOCKFILE);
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
  expect(isAffected(root, deployed)).toBe(false);
});

it.each([
  ["작업자", "apps/worker/src/index.ts"],
  ["바로 기대는 패키지", "packages/epub/src/index.ts"],
  ["건너서 기대는 패키지", "packages/xml/src/index.ts"],
  ["공통 타입 설정", "tsconfig.base.json"],
])("%s 가 바뀌면 배포한다", (_, file) => {
  commit(file, "docs/ARCHITECTURE.md");
  expect(isAffected(root, deployed)).toBe(true);
});

it("배포에 실패한 커밋의 변경은 다음 커밋이 상관없어도 배포한다", () => {
  commit("apps/worker/src/index.ts");
  commit("docs/ARCHITECTURE.md");
  expect(isAffected(root, deployed)).toBe(true);
});

it("앞 배포를 모르거나 찾을 수 없으면 배포한다", () => {
  expect(isAffected(root, undefined)).toBe(true);
  expect(isAffected(root, "")).toBe(true);
  expect(isAffected(root, "0".repeat(40))).toBe(true);
});

it("얕은 복제본에 앞 배포의 커밋이 없으면 받아 와서 견준다", () => {
  commit("docs/ARCHITECTURE.md");
  commit("docs/REQUIREMENTS.md");
  const clone = join(root, "clone");
  git(root, "clone", "--depth=1", `file://${root}`, clone);
  expect(isAffected(clone, deployed)).toBe(false);
});

it("같은 커밋을 다시 배포하면 건너뛰지 않는다", () => {
  expect(isAffected(root, deployed)).toBe(true);
});

it.each([
  ["다른 앱의 의존성", "convex@1.0.0", "convex@2.0.0", false],
  ["바로 쓰는 패키지", "yauzl@3.4.0", "yauzl@3.4.1", true],
  ["건너서 쓰는 패키지", "pend@1.2.0", "pend@1.2.1", true],
  ["건너서 쓰는 패키지의 해시", "sha512-pend", "sha512-other", true],
])("잠금 파일에서 %s 가 바뀐 것을 가린다", (_, from, to, expected) => {
  const [name, version] = from.split("@");
  const [, next] = to.split("@");
  const changed = LOCKFILE.replaceAll(from, to).replaceAll(
    `${name}: ${version}`,
    `${name}: ${next}`,
  );
  expect(changed).not.toBe(LOCKFILE);
  writeFileSync(join(root, "pnpm-lock.yaml"), changed);
  commit("docs/ARCHITECTURE.md");
  expect(isAffected(root, deployed)).toBe(expected);
});

it("이 레포에서 작업자가 바로 또는 건너서 기대는 것에 백엔드와 @vercel/blob 이 없다", () => {
  const dirs = workerDirs(REPO);
  expect(dirs).toContain("apps/worker");
  expect(dirs).not.toContain("packages/backend");
  const keysFor = (names: string[]) => [
    ...(lockedFor(readFileSync(join(REPO, "pnpm-lock.yaml"), "utf8"), names)?.keys() ?? []),
  ];
  expect(keysFor(["packages/backend"])).toContainEqual(expect.stringMatching(/^@vercel\/blob@/u));
  const keys = keysFor(dirs);
  expect(keys).toContainEqual(expect.stringMatching(/^@vercel\/oidc@/u));
  expect(keys).not.toContainEqual(expect.stringMatching(/^@vercel\/blob@/u));
});

it("의존성을 설치하지 않은 곳에서도 돈다. 건너뛸 때는 0, 배포할 때는 1 로 끝난다", () => {
  cpSync(join(REPO, "apps/worker/scripts"), join(root, "apps/worker/scripts"), { recursive: true });
  commit("apps/worker/src/index.ts");
  const since = git(root, "rev-parse", "HEAD");
  commit("docs/ARCHITECTURE.md");
  const run = (previous: string) =>
    spawnSync(process.execPath, ["apps/worker/scripts/skip-deploy.ts"], {
      cwd: root,
      env: { PATH: "/usr/bin:/bin", VERCEL_GIT_PREVIOUS_SHA: previous },
    }).status;
  expect(run(since)).toBe(0);
  expect(run(deployed)).toBe(1);
  expect(run("")).toBe(1);
});
