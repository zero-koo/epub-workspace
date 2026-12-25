/**
 * Biome 을 돌리고, 정보 등급까지 하나라도 걸리면 실패한다: node biome/strict.mjs lint
 *
 * `--error-on-warnings` 는 경고까지만 막는다. 안정된 규칙의 절반쯤이 처음부터 정보 등급이다(ADR-0024).
 */

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";

const BIOME = resolve(import.meta.dirname, "../node_modules/@biomejs/biome/bin/biome");

const biome = (options, stdio) =>
  spawnSync(process.execPath, [BIOME, ...process.argv.slice(2), ...options], {
    stdio,
    encoding: "utf8",
    maxBuffer: Number.POSITIVE_INFINITY,
  });

function isClean() {
  const { status, stdout } = biome(
    ["--reporter=json", "--max-diagnostics=none"],
    ["ignore", "pipe", "ignore"],
  );
  return status === 0 && JSON.parse(stdout).diagnostics.length === 0;
}

// 걸린 것이 있을 때만 사람이 읽을 모양으로 한 번 더 돌린다.
if (!isClean()) {
  biome([], "inherit");
  process.exitCode = 1;
}
