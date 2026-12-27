// biome-ignore-all lint/correctness/noNodejsModules: Vercel 이 빌드 전에 돌린다
/**
 * 마지막으로 성공한 배포 뒤에 작업자가 달라졌는지 본다. 판단할 수 없으면 달라졌다고 한다.
 * 의존성을 설치하기 전에 돌므로 Node 에 든 것만 쓴다.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const WORKER = "@epub/worker";
const LOCKFILE = "pnpm-lock.yaml";

const SECTION = /^(?=\S)/mu;
const ENTRY = /^ {2}(?=\S)/mu;
const ENTRY_KEY = /^'?(?<key>[^'\n]+?)'?:/u;
const IMPORTED = /^ {6}'?(?<name>[^'\s]+?)'?:\n {8}specifier: .*\n {8}version: (?<version>.+)$/gmu;
const REQUIRED = /^ {6}'?(?<name>[^'\s]+?)'?: '?(?<version>[^'\n]+?)'?$/gmu;

interface Manifest {
  dependencies?: Record<string, string>;
  name: string;
}

/** 작업자와 그것이 기대는 워크스페이스 패키지의 폴더. */
export function workerDirs(root: string): string[] {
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
  const reached = new Set([WORKER]);
  const dirs: string[] = [];
  for (const name of reached) {
    const found = packages.get(name);
    if (found) {
      dirs.push(found.dir);
      for (const dependency of found.dependencies) {
        reached.add(dependency);
      }
    }
  }
  return dirs;
}

function entriesOf(lockfile: string, section: string): Map<string, string> {
  const text = lockfile.split(SECTION).find((part) => part.startsWith(`${section}:`)) ?? "";
  return new Map(
    text
      .split(ENTRY)
      .slice(1)
      .map((entry) => [ENTRY_KEY.exec(entry)?.groups?.key ?? "", entry.trimEnd()]),
  );
}

const requirementsIn = (entry: string, pattern: RegExp) =>
  [...entry.matchAll(pattern)].map(({ groups }) => ({
    name: groups?.name ?? "",
    version: groups?.version ?? "",
  }));

/** 잠금 파일에서 `dirs` 가 바로 또는 건너서 쓰는 패키지와 그 내용. 하나라도 찾지 못하면 `null` 이다. */
export function lockedFor(lockfile: string, dirs: string[]): Map<string, string> | null {
  const importers = entriesOf(lockfile, "importers");
  const snapshots = entriesOf(lockfile, "snapshots");
  const packages = entriesOf(lockfile, "packages");
  const locked = new Map<string, string>();
  const required = dirs.flatMap((dir) => {
    const importer = importers.get(dir) ?? "";
    locked.set(dir, importer);
    return requirementsIn(importer, IMPORTED);
  });
  for (const { name, version } of required) {
    // 다른 이름으로 설치한 패키지는 버전 자리에 원래 이름이 함께 있다.
    const key = [`${name}@${version}`, version].find((candidate) => snapshots.has(candidate));
    if (key === undefined && !version.startsWith("link:")) {
      return null;
    }
    if (key !== undefined && !locked.has(key)) {
      const snapshot = snapshots.get(key) ?? "";
      const [bare = key] = key.split("(");
      locked.set(key, `${snapshot}\n${packages.get(bare) ?? ""}`);
      required.push(...requirementsIn(snapshot, REQUIRED));
    }
  }
  return dirs.every((dir) => importers.has(dir)) ? locked : null;
}

/** `since` 는 마지막으로 성공한 배포의 커밋이다. */
export function isAffected(root: string, since: string | undefined): boolean {
  if (!since) {
    return true;
  }
  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  // 같은 커밋을 다시 배포하는 것은 환경 변수를 바꿨기 때문이다.
  if (git("rev-parse", "HEAD").stdout.trim() === since) {
    return true;
  }
  // Vercel 은 최근 커밋 몇 개만 받는다.
  if (git("cat-file", "-e", `${since}^{commit}`).status !== 0) {
    git("fetch", "--depth=1", "origin", since);
  }
  const dirs = workerDirs(root);
  if (git("diff", "--quiet", since, "HEAD", "--", "tsconfig.base.json", ...dirs).status !== 0) {
    return true;
  }
  const [before, after] = [since, "HEAD"].map((commit) =>
    lockedFor(git("show", `${commit}:${LOCKFILE}`).stdout, dirs),
  );
  return !(before && after) || JSON.stringify([...before]) !== JSON.stringify([...after]);
}
