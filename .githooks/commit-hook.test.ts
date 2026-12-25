/** 훅을 깐 레포에 실제로 커밋해 본다(ADR-0024). */

import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { afterEach, beforeEach, expect, it } from "vitest";

const NEEDED = [".githooks", ".gitignore", "biome", "biome.json", "package.json"];
/** 이 컴퓨터의 git 설정과 훅 템플릿, 이 테스트를 부른 git 의 환경이 섞이지 않게 한다. */
const ENV = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name !== "CI" && !name.startsWith("GIT_")),
  ),
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_SYSTEM: devNull,
};
const OWN_CHECK = '#!/bin/sh\n! git diff --cached | grep -q "MY SECRET"\n';

let repo: string;

const USER = ["-c", "user.name=t", "-c", "user.email=t@example.com"];

function run(command: string, args: string[], env: Record<string, string> = {}) {
  const { status, stdout, stderr } = spawnSync(command, args, {
    cwd: repo,
    env: { ...ENV, ...env },
    encoding: "utf8",
  });
  return { isDone: status === 0, stdout, said: stdout + stderr };
}
const git = (...args: string[]) => run("git", [...USER, ...args]);
const install = () => run(process.execPath, [".githooks/install.mjs"]);
function linkModules(folder: string) {
  mkdirSync(join(folder, "node_modules"));
  for (const name of readdirSync("node_modules")) {
    const from = resolve("node_modules", name);
    const to = join(folder, "node_modules", name);
    if (name.startsWith(".")) {
      symlinkSync(from, to);
    } else {
      cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    }
  }
}
const put = (path: string, text: string) => writeFileSync(join(repo, path), text);
const inWorkTree = (path: string) => readFileSync(join(repo, path), "utf8");
const committed = (path: string) => git("show", `HEAD:${path}`).stdout;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "commit-hook-"));
  for (const path of NEEDED) {
    cpSync(path, join(repo, path), { recursive: true });
  }
  linkModules(repo);
  git("init", "-q");
  writeFileSync(join(repo, ".git/hooks/pre-commit"), OWN_CHECK, { mode: 0o755 });
  install();
  put("list.ts", "export const one = 1;\n\nexport const two = 2;\n\nexport const three = 3;\n");
  git("add", ".");
  git("commit", "-q", "--no-verify", "-m", "처음");
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

it("커밋에 담긴 파일을 포맷하고 import 를 정렬한다", () => {
  put(
    ".githooks/a.ts",
    'import { join } from "node:path"\nimport { cpus } from "node:os"\nexport const all = [join("a"),   cpus()]\n',
  );
  git("add", ".githooks/a.ts");
  expect(git("commit", "-m", "고침").isDone).toBe(true);
  expect(committed(".githooks/a.ts")).toBe(
    'import { cpus } from "node:os";\nimport { join } from "node:path";\nexport const all = [join("a"), cpus()];\n',
  );
  expect(git("status", "--porcelain").stdout).toBe("");
});

it("import 의 확장자는 스크립트에만 .js 로 붙인다", () => {
  put("look.css", "a {\n  color: inherit;\n}\n");
  put("a.ts", 'import "./look.css";\nimport { one } from "./list";\n\nexport const two = one;\n');
  git("add", ".");
  expect(git("commit", "-m", "고침").isDone).toBe(true);
  expect(committed("a.ts")).toBe(
    'import "./look.css";\nimport { one } from "./list.js";\n\nexport const two = one;\n',
  );
});

it("고칠 수 없는 문제가 있으면 막고, 아무것도 바꾸지 않는다", () => {
  const text = "export const same = (value: any) =>   value;\n";
  put("a.ts", text);
  git("add", "a.ts");
  const { isDone, said } = git("commit", "-m", "막힘");
  expect(isDone).toBe(false);
  expect(said).toContain("noExplicitAny");
  expect(inWorkTree("a.ts")).toBe(text);
  expect(git("show", ":a.ts").stdout).toBe(text);
});

it("정보 등급의 규칙도 막는다", () => {
  put("a b.ts", "export const one = 1;\n");
  git("add", "a b.ts");
  const { isDone, said } = git("commit", "-m", "막힘");
  expect(isDone).toBe(false);
  expect(said).toContain("useFilenamingConvention");
});

it("패키지의 타입을 읽어야 아는 문제도 막는다", () => {
  put(
    "a.ts",
    'import { startVitest } from "vitest/node";\n\nexport function go() {\n  startVitest("test");\n}\n',
  );
  git("add", "a.ts");
  expect(git("commit", "-m", "막힘").said).toContain("noFloatingPromises");
});

it("다른 워크스페이스 패키지의 타입은 작업 폴더가 아니라 커밋될 것을 읽는다", () => {
  for (const name of ["app", "lib"]) {
    mkdirSync(join(repo, "packages", name), { recursive: true });
    put(
      `packages/${name}/package.json`,
      `{ "name": "@t/${name}", "type": "module", "exports": { ".": "./index.ts" }, "dependencies": { "@t/lib": "*" } }\n`,
    );
  }
  mkdirSync(join(repo, "packages/app/node_modules/@t"), { recursive: true });
  symlinkSync("../../../lib", join(repo, "packages/app/node_modules/@t/lib"));
  symlinkSync("../../../gone", join(repo, "packages/app/node_modules/@t/gone"));
  put("packages/lib/index.ts", "export const save = () => Promise.resolve(1);\n");
  put(
    "packages/app/index.ts",
    'import { save } from "@t/lib";\n\nexport function go() {\n  save();\n}\n',
  );
  git("add", ".");
  put("packages/lib/index.ts", "export const save = () => 1;\n");
  const { isDone, said } = git("commit", "-m", "막힘");
  expect(isDone).toBe(false);
  expect(said).toContain("noFloatingPromises");
});

it("워크트리에서도 그 워크트리의 커밋만 고친다", () => {
  const tree = join(repo, "tree");
  git("worktree", "add", "-q", "tree");
  linkModules(tree);
  const inTree = (...args: string[]) => run("git", ["-C", tree, ...USER, ...args]);
  const theirs = 'export const   mine = "아직 스테이지하지 않음";\n';
  put("list.ts", theirs);

  put("tree/a.ts", "export const   one = 1;\n");
  inTree("add", "a.ts");
  expect(inTree("commit", "-m", "고침").isDone).toBe(true);
  expect(inTree("show", "HEAD:a.ts").stdout).toBe("export const one = 1;\n");
  expect(inTree("status", "--porcelain").stdout).toBe("");

  put("tree/a.ts", "export const one: any = 1;\n");
  expect(inTree("commit", "-am", "막힘").said).toContain("noExplicitAny");
  expect(inWorkTree("list.ts")).toBe(theirs);
});

it("워크트리에서 깔아도 함께 쓰는 훅 하나에 깐다", () => {
  git("worktree", "add", "-q", "tree");
  put(".git/hooks/pre-commit", OWN_CHECK);
  run(process.execPath, ["tree/.githooks/install.mjs"]);
  expect(inWorkTree(".git/hooks/pre-commit")).toContain("# epub-workspace");
});

it.each([
  ["CI", { CI: "true" }, false],
  [".git 이 없는 곳", {}, true],
])("%s 에서는 깔지 않는다", (_, env, isBare) => {
  put(".git/hooks/pre-commit", OWN_CHECK);
  if (isBare) {
    // 다른 레포 안에 풀어 놓은 것. 바깥 레포의 훅을 건드리면 안 된다.
    cpSync(join(repo, ".githooks"), join(repo, "unpacked/.githooks"), { recursive: true });
  }
  const { isDone } = run(
    process.execPath,
    [isBare ? "unpacked/.githooks/install.mjs" : ".githooks/install.mjs"],
    env,
  );
  expect(isDone).toBe(true);
  expect(inWorkTree(".git/hooks/pre-commit")).toBe(OWN_CHECK);
});

it("일부만 스테이지한 파일의 나머지 변경은 커밋에 섞이지 않고 남는다", () => {
  put("list.ts", inWorkTree("list.ts").replace("one = 1", "one   =   10"));
  git("add", "list.ts");
  put("list.ts", inWorkTree("list.ts").replace("three = 3", "three = 33"));
  expect(git("commit", "-m", "일부").isDone).toBe(true);
  expect(committed("list.ts")).toBe(
    "export const one = 10;\n\nexport const two = 2;\n\nexport const three = 3;\n",
  );
  expect(inWorkTree("list.ts")).toBe(
    "export const one = 10;\n\nexport const two = 2;\n\nexport const three = 33;\n",
  );
});

it("스테이지한 줄을 또 고쳤으면 작업 폴더의 파일을 그대로 둔다", () => {
  put("list.ts", inWorkTree("list.ts").replace("two = 2", "two   = 20"));
  git("add", "list.ts");
  const mine = inWorkTree("list.ts").replace("two   = 20", "two   = 222");
  put("list.ts", mine);
  expect(git("commit", "-m", "겹침").isDone).toBe(true);
  expect(committed("list.ts")).toContain("two = 20;");
  expect(inWorkTree("list.ts")).toBe(mine);
});

it("파일을 골라 커밋해도 고친 것이 인덱스에 남는다", () => {
  put("list.ts", inWorkTree("list.ts").replace("two = 2", "two   = 20"));
  expect(git("commit", "-m", "하나만", "--", "list.ts").isDone).toBe(true);
  expect(committed("list.ts")).toContain("two = 20;");
  expect(git("status", "--porcelain").stdout).toBe("");
});

it("이미 있던 훅은 그대로 돌고, 다시 설치해도 줄이 늘지 않는다", () => {
  const hook = inWorkTree(".git/hooks/pre-commit");
  install();
  expect(inWorkTree(".git/hooks/pre-commit")).toBe(hook);
  put("a.ts", 'export const text = "MY SECRET";\n');
  git("add", "a.ts");
  expect(git("commit", "-m", "비밀").isDone).toBe(false);
});

it("훅이 없는 브랜치에서도 이미 있던 훅만 돌고 커밋된다", () => {
  git("rm", "-rq", ".githooks");
  git("commit", "-q", "--no-verify", "-m", "옛 브랜치");
  appendFileSync(join(repo, "list.ts"), "export const   four = 4;\n");
  expect(git("commit", "-am", "옛 방식").isDone).toBe(true);
  expect(committed("list.ts")).toContain("const   four");
  put("list.ts", "// MY SECRET\n");
  expect(git("commit", "-am", "비밀").isDone).toBe(false);
});

/** `text` 가 있던 훅일 때의 설치. 알린 말을 준다. */
function installOver(text: string): string {
  put(".git/hooks/pre-commit", text);
  return install().said;
}

it("core.hooksPath 를 정해 두었으면 건드리지 않고 알린다", () => {
  git("config", "core.hooksPath", "elsewhere");
  expect(installOver(OWN_CHECK)).toContain("elsewhere");
  expect(inWorkTree(".git/hooks/pre-commit")).toBe(OWN_CHECK);
});

it("실행 권한이 없어 꺼 둔 훅은 켜지 않고 알린다", () => {
  chmodSync(join(repo, ".git/hooks/pre-commit"), 0o644);
  expect(installOver(OWN_CHECK)).toContain("실행 권한이 없습니다");
  expect(inWorkTree(".git/hooks/pre-commit")).toBe(OWN_CHECK);
});

it("셸 스크립트가 아닌 훅은 건드리지 않고 알린다", () => {
  const theirs = "#!/usr/bin/env python3\n";
  expect(installOver(theirs)).toContain("셸 스크립트가 아닙니다");
  expect(inWorkTree(".git/hooks/pre-commit")).toBe(theirs);
});

it("다음 훅을 이어 부르는 훅은 그대로 두고, 부르는 자리에 깐다", () => {
  const theirs = '#!/bin/sh\n[ ! -x "$0.chained" ] || exec "$0.chained" "$@"\n';
  installOver(theirs);
  expect(inWorkTree(".git/hooks/pre-commit")).toBe(theirs);
  put("list.ts", inWorkTree("list.ts").replace("two = 2", "two   = 20"));
  expect(git("commit", "-am", "이어 부름").isDone).toBe(true);
  expect(committed("list.ts")).toContain("two = 20;");
});
