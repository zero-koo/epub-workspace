import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

const START_ATTEMPTS = 100;
const START_INTERVAL_MS = 100;

/**
 * 띄우는 프로세스에 주는 환경. 개발자의 배포 키나 Vercel 토큰을 물려주지 않고, 홈 폴더에 남은 로그인도 보지 못하게
 * 한다. 그래서 실수로도 실제 클라우드에 닿지 않는다.
 */
export function isolatedEnv(home: string, extra: Record<string, string> = {}) {
  // biome-ignore lint/style/noProcessEnv: 실행 파일을 찾는 PATH 만 물려준다
  return { PATH: process.env.PATH, HOME: home, TMPDIR: home, CI: "1", ...extra };
}

/** 이 프로세스가 끝나면 함께 끝나게 한다. 정리하기 전에 끊겨도 포트를 잡은 프로세스가 남지 않는다. SIGKILL 로 끊기면 남는다. */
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

/** `url` 의 답이 `isReady` 를 만족할 때까지 되풀이해 묻는다. 그 전에 `child` 가 끝나거나 너무 오래 걸리면 `false` 다. */
export async function untilReady(
  child: ChildProcess,
  url: string,
  isReady: (text: string) => boolean,
): Promise<boolean> {
  for (let attempt = 0; attempt < START_ATTEMPTS && child.exitCode === null; attempt++) {
    // biome-ignore lint/performance/noAwaitInLoops: 뜰 때까지 되풀이해 묻는다
    const text = await fetch(url).then(
      (response) => response.text(),
      () => null,
    );
    if (text !== null && isReady(text)) {
      return true;
    }
    await sleep(START_INTERVAL_MS);
  }
  return false;
}
