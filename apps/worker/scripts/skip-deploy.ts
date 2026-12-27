// biome-ignore-all lint/correctness/noNodejsModules: Vercel 이 빌드 전에 돌린다
/**
 * Vercel 의 `ignoreCommand`. 0 으로 끝나면 배포를 건너뛰고, 1 이면 빌드한다. 판단할 수 없으면 빌드한다.
 * 의존성을 설치하기 전에 돌므로 Node 에 든 것만 쓴다.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";

const ROOT_FILES = ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json"];

interface Manifest {
  dependencies?: Record<string, string>;
  name: string;
}

/** `name` 과 그것이 기대는 워크스페이스 패키지의 폴더. */
export function workspaceClosure(root: string, name: string): string[] {
  const packages = new Map<string, { dir: string; dependencies: string[] }>();
  for (const group of ["apps", "packages"]) {
    for (const entry of readdirSync(join(root, group))) {
      const dir = `${group}/${entry}`;
      const file = join(root, dir, "package.json");
      if (existsSync(file)) {
        const manifest = JSON.parse(readFileSync(file, "utf8")) as Manifest;
        packages.set(manifest.name, {
          dir,
          dependencies: Object.keys(manifest.dependencies ?? {}),
        });
      }
    }
  }
  const reached = new Set([name]);
  const dirs: string[] = [];
  for (const next of reached) {
    const found = packages.get(next);
    if (found) {
      dirs.push(found.dir);
      for (const dependency of found.dependencies) {
        reached.add(dependency);
      }
    }
  }
  return dirs;
}

/** `since` 는 마지막으로 성공한 배포의 커밋이다. */
export function isUnaffected(root: string, since: string | undefined): boolean {
  if (!since) {
    return false;
  }
  const git = (...args: string[]) => spawnSync("git", args, { cwd: root, stdio: "ignore" }).status;
  // Vercel 은 최근 커밋 몇 개만 받는다.
  if (git("cat-file", "-e", `${since}^{commit}`) !== 0) {
    git("fetch", "--depth=1", "origin", since);
  }
  const paths = [...ROOT_FILES, ...workspaceClosure(root, "@epub/worker")];
  return git("diff", "--quiet", since, "HEAD", "--", ...paths) === 0;
}

if (import.meta.main) {
  // biome-ignore lint/style/noProcessEnv: Vercel 은 앞 배포의 커밋을 환경 변수로만 준다
  const since = process.env.VERCEL_GIT_PREVIOUS_SHA;
  process.exitCode = isUnaffected(resolve(import.meta.dirname, "../../.."), since) ? 0 : 1;
}
