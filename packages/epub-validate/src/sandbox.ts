// biome-ignore-all lint/correctness/noNodejsModules: 작업자의 Node 에서만 돈다
/**
 * epubcheck 를 검증마다 새로 만드는 Vercel Sandbox 에서 돌린다(ADR-0025).
 *
 * Sandbox 안에서 온 것은 모두 믿지 않는다. EPUB 이 JVM 을 뚫었다면 공격자가 쓴 것이다.
 */

import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { APIError, Sandbox } from "@vercel/sandbox";
import { checkIssues } from "./report.js";
import type { ValidationOutcome } from "./validate.js";

/** 스냅샷을 만들 때와 검증할 때가 같아야 하는 것. 리전을 적지 않으면 `iad1` 이다. */
export const MACHINE = { region: "sin1", resources: { vcpus: 2 }, persistent: false } as const;

/** 스냅샷 안에서 이 패키지가 있는 곳. */
export const RUNNER = "/vercel/sandbox/epub-validate";
const BOOK = "/vercel/sandbox/book.epub";
const OUTCOME = "/vercel/sandbox/outcome.json";
const PORT = 3000;

/** 작업자가 죽어도 Sandbox 는 이만큼만 돈다. 작업자도 만들기부터 결과 읽기까지 이보다 오래 기다리지 않는다. */
export const SANDBOX_MS = 90_000;
/** 안의 러너가 60초에 JVM 을 끝내고 결과를 적는다. 그러지 못하면 Sandbox 가 밖에서 끝낸다. */
const COMMAND_MS = 70_000;
/** `SIGKILL` 로 끝난 명령의 종료 코드. */
const KILLED = 137;

/** 이슈 500개의 문구와 경로가 모두 `\u0000` 꼴로 적혀도 약 2 MB 다. */
const MAX_OUTCOME_BYTES = 2_500_000;

type SetupFailure = "no-sandbox" | "not-sent" | "port-open";

export type SandboxOutcome =
  | ValidationOutcome
  /** JVM 을 켜기 전에 멈췄다. `httpStatus` 는 Vercel 이 거절한 코드다. 한도와 없어진 스냅샷을 가른다. */
  | { status: "failed-to-run"; reason: SetupFailure; httpStatus?: number };

export interface SandboxOptions {
  /** `createSnapshot` 이 준 id. 같은 Vercel 프로젝트의 것이어야 한다. */
  snapshotId: string;
  /** 응답한 뒤에도 끝까지 돌려야 하는 일을 받는다. Sandbox 를 멈추는 데 약 5초가 걸린다. */
  waitUntil: (work: Promise<unknown>) => void;
  /** 결과가 필요 없어지면 중단한다. 실행 실패로 끝나고 Sandbox 를 멈춘다. */
  signal?: AbortSignal;
}

class SetupError extends Error {
  readonly reason: SetupFailure;

  constructor(reason: SetupFailure, options?: ErrorOptions) {
    super(reason, options);
    this.reason = reason;
  }
}

/**
 * `.epub` 의 바이트를 Sandbox 에 넣어 검증한다. 만든 Sandbox 는 어떻게 끝나도 멈춘다. 만드는 도중에 중단하면 이름을 몰라
 * 멈추지 못하고 `SANDBOX_MS` 가 멈춘다.
 *
 * 실행 실패는 결과로 주고, `epub` 을 열거나 읽다 난 오류만 그대로 던진다. `epub` 은 보낼 준비가 끝난 뒤에 한 번 부른다.
 */
export async function validateInSandbox(
  epub: () => AsyncIterable<Uint8Array>,
  { snapshotId, waitUntil, signal: caller }: SandboxOptions,
): Promise<SandboxOutcome> {
  const timeout = AbortSignal.timeout(SANDBOX_MS);
  const signal = caller === undefined ? timeout : AbortSignal.any([caller, timeout]);
  try {
    const sandbox = await Sandbox.create({
      ...MACHINE,
      source: { type: "snapshot", snapshotId },
      networkPolicy: "deny-all",
      timeout: SANDBOX_MS,
      ports: [PORT],
      signal,
    }).catch((cause: unknown) => {
      throw new SetupError("no-sandbox", { cause });
    });
    try {
      await send(sandbox, epub, signal);
      await closePort(sandbox, signal);
      return await check(sandbox, signal);
    } finally {
      // 멈추지 못해도 결과는 그대로다. 남은 Sandbox 는 `SANDBOX_MS` 가 멈춘다.
      waitUntil(sandbox.stop().catch(() => undefined));
    }
  } catch (error) {
    if (!(error instanceof SetupError)) {
      throw error;
    }
    const { reason, cause } = error;
    return {
      status: "failed-to-run",
      reason,
      ...(cause instanceof APIError ? { httpStatus: cause.response.status } : {}),
    };
  }
}

/*
 * 명령과 파일은 `sandbox` 가 아니라 `sandbox.currentSession()` 으로 부른다. `sandbox` 의 메서드는 멈춘 Sandbox 를 다시
 * 켜서 이어 간다.
 */

async function send(sandbox: Sandbox, epub: () => AsyncIterable<Uint8Array>, signal: AbortSignal) {
  const token = randomBytes(16).toString("hex");
  const source = { bytes: 0, error: null as { cause: unknown } | null };
  async function* read() {
    try {
      for await (const chunk of epub()) {
        source.bytes += chunk.length;
        yield chunk;
      }
    } catch (cause) {
      source.error = { cause };
      throw cause;
    }
  }
  try {
    await startReceiver(sandbox, token, signal);
    // `duplex` 는 Node 가 흘려 보내는 본문에 요구한다. 브라우저의 타입에는 없다.
    const request: RequestInit & { duplex: "half" } = {
      method: "PUT",
      headers: { "x-upload-token": token },
      body: Readable.toWeb(Readable.from(read())) as ReadableStream,
      duplex: "half",
      signal,
    };
    const response = await fetch(sandbox.domain(PORT), request);
    const received = await response.text();
    if (!response.ok || received !== String(source.bytes)) {
      throw new Error(`올리기가 ${response.status} 로 끝났다`);
    }
  } catch (cause) {
    throw source.error === null ? new SetupError("not-sent", { cause }) : source.error.cause;
  }
}

async function startReceiver(sandbox: Sandbox, token: string, signal: AbortSignal) {
  const receiver = await sandbox.currentSession().runCommand({
    cmd: "node",
    args: [`${RUNNER}/src/inside/receive.js`, token, BOOK, String(PORT)],
    detached: true,
    signal,
  });
  for await (const { data } of receiver.logs({ signal })) {
    if (data.includes("ready")) {
      return;
    }
  }
  throw new Error("받는 서버가 켜지지 않았다");
}

async function closePort(sandbox: Sandbox, signal: AbortSignal) {
  try {
    await sandbox.update({ ports: [] }, { signal });
  } catch (cause) {
    throw new SetupError("port-open", { cause });
  }
  if (sandbox.routes.length > 0) {
    throw new SetupError("port-open");
  }
}

async function check(sandbox: Sandbox, signal: AbortSignal): Promise<ValidationOutcome> {
  const session = sandbox.currentSession();
  try {
    // 기다리는 `runCommand` 는 출력을 끝없이 메모리에 모은다. 따로 기다리면 출력을 받지 않는다.
    const command = await session.runCommand({
      cmd: "node",
      args: [`${RUNNER}/src/inside/check.js`, BOOK, OUTCOME],
      detached: true,
      timeoutMs: COMMAND_MS,
      signal,
    });
    const { exitCode } = await command.wait({ signal });
    if (exitCode !== 0) {
      return exitCode === KILLED
        ? { status: "timed-out" }
        : { status: "failed-to-run", reason: "bad-exit" };
    }
  } catch {
    return signal.aborted
      ? { status: "timed-out" }
      : { status: "failed-to-run", reason: "bad-exit" };
  }
  try {
    const file = await session.readFile({ path: OUTCOME }, { signal });
    const outcome = file && checkOutcome(JSON.parse(await readText(file)));
    return outcome ?? { status: "failed-to-run", reason: "bad-report" };
  } catch {
    return { status: "failed-to-run", reason: "bad-report" };
  }
}

async function readText(file: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of file) {
    const data = Buffer.from(chunk);
    bytes += data.length;
    if (bytes > MAX_OUTCOME_BYTES) {
      throw new Error("결과가 너무 크다");
    }
    chunks.push(data);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function checkOutcome(value: { status?: unknown; reason?: unknown } | null) {
  switch (value?.status) {
    case "checked": {
      const found = checkIssues(value);
      return found && { status: "checked" as const, ...found };
    }
    case "timed-out":
      return { status: "timed-out" as const };
    case "failed-to-run":
      return value.reason === "bad-exit"
        ? { status: "failed-to-run" as const, reason: "bad-exit" as const }
        : null;
    default:
      return null;
  }
}
