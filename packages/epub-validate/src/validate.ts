// biome-ignore-all lint/correctness/noNodejsModules: JVM 을 띄우는 Node 에서만 돈다
import { spawn } from "node:child_process";
import { once } from "node:events";
import { access, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type FoundIssues, pickIssues } from "./report.js";
import type { Toolchain } from "./toolchain.js";

const TIMEOUT_MS = 60_000;
/** 1 000화 책의 보고서가 0.7 MB, 이슈 5 000개가 든 보고서가 2 MB 였다. */
const MAX_REPORT_BYTES = 32_000_000;

/** 검증 한 번의 끝. `checked` 가 아니면 EPUB 이 올바른지 모른다. */
export type ValidationOutcome =
  | ({ status: "checked" } & FoundIssues)
  | { status: "timed-out" }
  | { status: "failed-to-run"; reason: "bad-exit" | "bad-report" };

/**
 * `.epub` 파일 하나를 epubcheck 로 검증한다. 60초를 넘기면 JVM 을 강제로 끝낸다.
 *
 * `jvmOptions` 는 JVM 에 더 줄 옵션이다. 알맞은 값이 돌리는 곳의 CPU 수에 따라 달라 부르는 쪽이 정한다(ADR-0025).
 */
export async function validateEpub(
  { java, jar }: Toolchain,
  epubPath: string,
  jvmOptions: readonly string[] = [],
): Promise<ValidationOutcome> {
  const epub = resolve(epubPath);
  await access(epub);
  const work = await mkdtemp(join(tmpdir(), "epub-validate-"));
  try {
    const report = join(work, "report.json");
    const args = [
      ...jvmOptions,
      "-XX:-UsePerfData",
      "-Djava.awt.headless=true",
      `-Djava.io.tmpdir=${work}`,
      "-jar",
      jar,
      epub,
      "--json",
      report,
      "--quiet",
      // 작가가 읽는다. 번역은 `ko-KR` 로만 있어, `ko` 로 적으면 컴퓨터의 언어가 한국어일 때만 한국어로 나온다.
      // 번역이 없는 문구는 영어로 나온다.
      "--locale",
      "ko-KR",
    ];
    // 환경 변수의 비밀 값은 넘기지 않고, 원고가 섞인 출력은 버린다. 로캘이 없으면 Linux 의 JVM 은 한글 경로를 읽지 못한다.
    const child = spawn(java, args, { cwd: work, env: { LC_ALL: "C.UTF-8" }, stdio: "ignore" });
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
    const [exitCode] = await once(child, "close").finally(() => clearTimeout(timer));
    if (child.killed) {
      return { status: "timed-out" };
    }
    // 1 은 오류를 찾았다는 뜻이지만 JVM 이 예외로 죽어도 1 이다.
    if (exitCode !== 0 && exitCode !== 1) {
      return { status: "failed-to-run", reason: "bad-exit" };
    }
    const found = await readReport(report);
    const hasErrors = found?.issues.some(
      ({ severity }) => severity === "fatal" || severity === "error",
    );
    if (found === null || hasErrors !== (exitCode === 1)) {
      return { status: "failed-to-run", reason: "bad-report" };
    }
    return { status: "checked", ...found };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function readReport(path: string): Promise<FoundIssues | null> {
  try {
    const { size } = await stat(path);
    return size > MAX_REPORT_BYTES ? null : pickIssues(JSON.parse(await readFile(path, "utf8")));
  } catch {
    return null;
  }
}
