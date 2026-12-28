// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** 명령줄이 이 정규식에 맞는 프로세스의 번호. */
export async function processesOn(pattern: string): Promise<number[]> {
  const { stdout } = await run("pgrep", ["-f", "--", pattern]).catch((error) => {
    // 1 은 맞는 것이 없다는 뜻이다.
    if (error.code === 1) {
      return { stdout: "" };
    }
    throw error;
  });
  return stdout.split("\n").filter(Boolean).map(Number);
}
