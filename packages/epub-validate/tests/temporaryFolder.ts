// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/**
 * 이 패키지의 테스트가 만드는 임시 폴더를 모두 vitest 의 임시 폴더에 모으고, 테스트 실행기가 어떻게 끝나도 지운다.
 *
 * 지우는 일은 따로 띄운 프로세스가 한다. 실행기가 갑자기 죽어도 입력이 닫혀 그때 지운다.
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import process from "node:process";
import type { TestProject } from "vitest/node";

/** 함께 끝나는 프로세스가 마지막으로 파일을 쓸 수 있어 몇 번 다시 지운다. */
const REMOVE_WHEN_CLOSED = `
  const { rm } = require("node:fs/promises");
  const options = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
  process.stdin.resume().once("close", () => rm(process.argv[1], options));`;

export function setup({ tmpDir }: TestProject) {
  mkdirSync(tmpDir, { recursive: true });
  const remover = spawn(process.execPath, ["--eval", REMOVE_WHEN_CLOSED, tmpDir], {
    stdio: ["pipe", "ignore", "inherit"],
    // 터미널의 Ctrl+C 가 이것까지 끝내지 않는다.
    detached: true,
  });
  const removed = once(remover, "exit");
  // biome-ignore lint/style/noProcessEnv: `tmpdir()` 이 읽는 값이고 테스트를 돌리는 프로세스가 물려받는다
  process.env.TMPDIR = tmpDir;
  return async () => {
    remover.stdin.end();
    await removed;
  };
}
