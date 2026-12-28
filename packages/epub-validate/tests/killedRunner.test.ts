import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { processesOn } from "./processes.js";

const PACKAGE = join(import.meta.dirname, "..");
const VITEST = join(PACKAGE, "node_modules/vitest/vitest.mjs");

/** 안에서 돌리는 테스트의 임시 폴더. 그 테스트가 띄운 프로세스는 모두 명령줄에 이 경로가 있다. */
let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "killed-runner-"));
});

afterEach(async () => {
  for (const pid of await processesOn(folder)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // 앞의 것을 끝내자 함께 끝났다.
    }
  }
  await rm(folder, { recursive: true, force: true });
});

describe("테스트 실행기가 도중에 꺼져도", () => {
  it.each(["SIGKILL", "SIGTERM"] as const)(
    "프로세스와 임시 폴더를 남기지 않는다: %s",
    async (signal) => {
      const runner = spawn(
        process.execPath,
        [VITEST, "run", "tests/sandbox.test.ts", "-t", "올바른 EPUB 은 이슈가 없다"],
        {
          cwd: PACKAGE,
          // biome-ignore lint/style/noProcessEnv: 압축을 푸는 도구를 찾을 길만 준다
          env: { PATH: process.env.PATH, TMPDIR: folder, NODE_DISABLE_COMPILE_CACHE: "1" },
          stdio: "ignore",
        },
      );
      const exited = once(runner, "exit");
      const jvm = await vi.waitUntil(
        async () => (await processesOn(`${folder}/.*epubcheck\\.jar`))[0],
        { timeout: 40_000, interval: 50 },
      );
      // 멈춰 세운 JVM 은 저절로 끝나지 않는다. 누가 끝내야만 사라진다.
      process.kill(jvm, "SIGSTOP");
      runner.kill(signal);
      await exited;

      await vi.waitFor(
        async () => {
          expect(await processesOn(folder)).toEqual([]);
          expect(await readdir(folder)).toEqual([]);
        },
        { timeout: 10_000, interval: 100 },
      );
    },
  );
});
