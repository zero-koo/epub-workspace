// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import process from "node:process";

/**
 * 띄우는 프로세스에 주는 환경. 개발자의 배포 키나 Vercel 토큰을 물려주지 않고, 홈 폴더에 남은 로그인도 보지 못하게
 * 한다. 그래서 실수로도 실제 클라우드에 닿지 않는다.
 */
export function isolatedEnv(home: string, extra: Record<string, string> = {}) {
  // biome-ignore lint/style/noProcessEnv: 실행 파일을 찾는 PATH 만 물려준다
  return { PATH: process.env.PATH, HOME: home, TMPDIR: home, CI: "1", ...extra };
}

/** 이 프로세스가 끝나면 함께 끝나게 한다. 정리할 틈 없이 끊겨도 포트를 잡은 프로세스가 남지 않는다. */
export function killOnExit(child: ChildProcess): void {
  const kill = () => child.kill("SIGKILL");
  process.once("exit", kill);
  child.once("exit", () => process.off("exit", kill));
}

export async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  await exited;
}
