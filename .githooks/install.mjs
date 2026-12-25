/**
 * 커밋 훅을 깐다. `pnpm install` 이 부른다(package.json 의 prepare).
 *
 * 훅 파일은 워크트리마다가 아니라 .git 에 하나다. 그래서 거기에는 "이 브랜치에 .githooks/pre-commit 이 있으면
 * 돌린다" 는 한 줄만 넣는다. 이미 있는 훅(비밀 값 검사 등)은 내용을 그대로 두고 그 앞에 넣는다(ADR-0024).
 * 설치를 막을 일이 아니므로 실패해도 알리기만 한다.
 */

import { execFileSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";

const LINE = "[ ! -f .githooks/pre-commit ] || sh .githooks/pre-commit || exit 1 # epub-workspace";
const SHELL = /^#!.*\b(?:ba|da|z)?sh\b/u;

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);

function isExecutable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function hooksPath() {
  try {
    return git("config", "--get", "core.hooksPath");
  } catch {
    return "";
  }
}

function install() {
  const root = resolve(import.meta.dirname, "..");
  // Vercel 처럼 .git 없이 받은 곳. 다른 레포 안에 풀어 놓은 것이면 그 레포의 훅을 건드리지 않는다.
  if (process.env.CI || !existsSync(join(root, ".git"))) {
    return;
  }
  process.chdir(root);
  const elsewhere = hooksPath();
  if (elsewhere !== "") {
    console.warn(
      `커밋 훅을 깔지 않았습니다. core.hooksPath 가 ${elsewhere} 입니다. 그곳의 pre-commit 에 이 줄을 넣으세요:\n${LINE}`,
    );
    return;
  }

  const dir = resolve(git("rev-parse", "--git-common-dir"), "hooks");
  let hook = join(dir, "pre-commit");
  let old = read(hook);
  if (old?.includes(LINE)) {
    return;
  }
  // 고치면 되돌려 놓는 도구가 만든 훅이다. 그런 훅은 다음 것을 이 이름으로 이어 부른다.
  if (old?.includes('"$0.chained"')) {
    hook = `${hook}.chained`;
    old = read(hook);
    if (old?.includes(LINE)) {
      return;
    }
  }
  // git 은 실행 권한이 없는 훅을 돌리지 않는다. 깔면서 권한을 주면 꺼 둔 훅이 다시 돈다.
  if (old !== null && !isExecutable(hook)) {
    console.warn(
      `커밋 훅을 깔지 않았습니다. 이미 있는 ${hook} 에 실행 권한이 없습니다. 쓰지 않는 훅이면 지우고 pnpm run prepare 를 돌리세요.`,
    );
    return;
  }
  if (old !== null && (lstatSync(hook).isSymbolicLink() || !SHELL.test(old))) {
    console.warn(
      `커밋 훅을 깔지 않았습니다. 이미 있는 ${hook} 이 셸 스크립트가 아닙니다. 그 훅에서 이 줄을 부르세요:\n${LINE}`,
    );
    return;
  }

  mkdirSync(dir, { recursive: true });
  const [shebang, ...rest] = (old ?? "#!/bin/sh\n").split("\n");
  const next = `${hook}.${process.pid}`;
  if (old !== null) {
    copyFileSync(hook, `${hook}.before-epub-workspace`);
  }
  writeFileSync(next, [shebang, LINE, ...rest].join("\n"));
  chmodSync(next, 0o755);
  // 여러 워크트리가 한꺼번에 깔아도 반쯤 적힌 훅은 없다.
  renameSync(next, hook);
  console.log(`커밋 훅을 깔았습니다: ${hook}`);
}

try {
  install();
} catch (error) {
  console.warn("커밋 훅을 깔지 못했습니다:", error);
}
