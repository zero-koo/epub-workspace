// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/**
 * 이 컴퓨터의 폴더 하나를 Sandbox 로 쓰는 가짜 SDK. 명령은 정말로 돌리고, 포트로 온 파일도 정말로 받는다.
 *
 * Sandbox 안의 `/vercel/sandbox` 가 그 폴더다. 실제 Sandbox 는 `scripts/verify-sandbox.ts` 가 확인한다.
 */

import { spawn } from "node:child_process";
import { once } from "node:events";
import { createReadStream } from "node:fs";
import { cp, mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { Readable, type Writable } from "node:stream";
import { text } from "node:stream/consumers";
import { APIError } from "@vercel/sandbox";

const HOME = "/vercel/sandbox";
const INSTALLED = join(import.meta.dirname, "../.toolchain");
const PORT = 3000;

/**
 * 모든 명령이 먼저 돌리는 코드. 표준 입력이 닫히면 제 프로세스 그룹을 JVM 까지 함께 끝낸다.
 *
 * 띄운 쪽이 갑자기 죽어도 표준 입력은 닫힌다. `unref` 는 명령이 스스로 끝나는 것을 막지 않게 한다.
 */
const DIE_WITH_SANDBOX =
  'process.stdin.resume().once("end", () => process.kill(0, "SIGKILL")).unref();';

interface CreateParams extends Signalled {
  source?: { type: "snapshot"; snapshotId: string };
  ports?: number[];
}

interface CommandParams extends Signalled {
  cmd: string;
  args?: string[];
  detached?: boolean;
  timeoutMs?: number;
}

type Call = "create" | "receive" | "logs" | "update" | "check" | "wait" | "readFile";

/** 시험하려는 고장. 적지 않은 것은 실제와 같이 돈다. */
export interface Faults {
  create?: Error;
  update?: Error;
  /** `update` 가 성공했다고 하고 포트를 닫지 않는다. */
  isPortStuck?: boolean;
  /** 포트를 닫은 뒤 Sandbox 가 저절로 멈춘다. */
  diesAfterUpdate?: boolean;
  stop?: () => Promise<void>;
  /** 이 호출은 신호가 중단될 때까지 답이 없다. */
  stall?: { call: Call; onStall: () => void };
  /** 안의 러너가 끝나지 않아 `timeoutMs` 가 끝낸다. */
  isCheckStuck?: boolean;
  /** 모든 명령이 먼저 돌리는 코드. */
  preload?: string;
  /** Sandbox 안의 파일 대신 돌려줄 내용. */
  file?: () => AsyncIterable<string>;
}

interface Signalled {
  signal?: AbortSignal;
}

export type FakeVercel = ReturnType<typeof fakeVercel>;

export function fakeVercel() {
  const state = {
    faults: {} as Faults,
    /** `create` 가 받은 것. */
    created: [] as CreateParams[],
    /** 돌린 명령과 그때 열려 있던 포트. */
    commands: [] as { line: string; openPorts: number; params: object }[],
    /** 스냅샷 id 와 그 내용이 든 폴더. */
    snapshots: new Map<string, string>(),
    running: 0,

    /** `stall` 로 고른 호출이면 신호가 중단될 때까지 붙잡는다. 신호가 없으면 끝나지 않는다. */
    answer: async (call: Call, { signal }: Signalled = {}) => {
      const { stall } = state.faults;
      if (stall?.call === call) {
        await new Promise((_, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
          stall.onStall();
        });
      }
    },

    folder: () => mkdtemp(join(tmpdir(), "fake-sandbox-")),

    create: async (params: CreateParams) => {
      state.created.push(params);
      await state.answer("create", params);
      if (state.faults.create) {
        throw state.faults.create;
      }
      const folder = await state.folder();
      if (params.source) {
        const snapshot = state.snapshots.get(params.source.snapshotId);
        if (snapshot === undefined) {
          throw apiError(404);
        }
        await cp(snapshot, folder, { recursive: true, verbatimSymlinks: true });
      } else {
        // 받지 않고도 설치가 끝나게 이 컴퓨터에 깔린 것을 둔다. 설치는 그래도 sha256 을 확인한다.
        await mkdir(join(folder, "epub-validate"));
        await symlink(INSTALLED, join(folder, "epub-validate/.toolchain"));
      }
      state.running += 1;
      return new FakeSandbox(state, folder, params.ports ?? []);
    },
  };
  return state;
}

/** Vercel 이 거절했을 때 SDK 가 던지는 것. */
export const apiError = (status: number) =>
  new APIError(new Response(null, { status }), { message: "거절" });

class FakeSandbox {
  readonly #vercel: FakeVercel;
  readonly #folder: string;
  readonly #processes: { stdin: Writable; exited: Promise<unknown> }[] = [];
  #ports: number[];
  #isRunning = true;
  #localPort = 0;

  constructor(vercel: FakeVercel, folder: string, ports: number[]) {
    this.#vercel = vercel;
    this.#folder = folder;
    this.#ports = ports;
  }

  get routes() {
    return this.#ports.map((port) => ({ port }));
  }

  /** 멈춘 뒤에는 거절한다. `sandbox` 에 바로 부르면 실제 SDK 처럼 다시 켜서 이어 간다. */
  currentSession() {
    const assertRunning = () => {
      if (!this.#isRunning) {
        throw apiError(410);
      }
    };
    return {
      runCommand: async (params: CommandParams) => {
        assertRunning();
        return this.#run(params);
      },
      readFile: async (file: { path: string }, options?: Signalled) => {
        assertRunning();
        return this.#read(file, options);
      },
    };
  }

  async runCommand(command: string | CommandParams, args: string[] = []) {
    this.#resume();
    return this.#run(typeof command === "string" ? { cmd: command, args } : command);
  }

  async readFile(file: { path: string }, options?: Signalled) {
    this.#resume();
    return this.#read(file, options);
  }

  domain(port: number) {
    if (!this.#ports.includes(port)) {
      throw new Error(`No route for port ${port}`);
    }
    return `http://localhost:${this.#localPort}`;
  }

  async update({ ports }: { ports: number[] }, options?: Signalled) {
    await this.#vercel.answer("update", options);
    if (this.#vercel.faults.update) {
      throw this.#vercel.faults.update;
    }
    if (!this.#vercel.faults.isPortStuck) {
      this.#ports = ports;
    }
    if (this.#vercel.faults.diesAfterUpdate) {
      await this.#shutDown();
    }
  }

  async writeFiles(files: { path: string; content: string }[]) {
    await Promise.all(
      files.map(async ({ path, content }) => {
        const local = this.#local(path);
        await mkdir(dirname(local), { recursive: true });
        await writeFile(local, content);
      }),
    );
  }

  async #read({ path }: { path: string }, options?: Signalled) {
    await this.#vercel.answer("readFile", options);
    const { file } = this.#vercel.faults;
    return file ? Readable.from(file()) : createReadStream(this.#local(path));
  }

  async #run(params: CommandParams) {
    const { args = [], timeoutMs } = params;
    const { answer, commands, faults } = this.#vercel;
    const line = [params.cmd, ...args].join(" ");
    commands.push({ line, openPorts: this.#ports.length, params });
    if (line.includes("receive.js")) {
      await answer("receive", params);
    }
    if (line.includes("check.js")) {
      await answer("check", params);
      if (faults.isCheckStuck && timeoutMs !== undefined) {
        return { wait: async () => ({ exitCode: 137 }) };
      }
    }
    if (args.includes(String(PORT))) {
      this.#localPort = await freePort();
    }
    const child = spawn(
      process.execPath,
      [
        ...[DIE_WITH_SANDBOX, faults.preload ?? ""].flatMap((code) => [
          "--import",
          `data:text/javascript,${encodeURIComponent(code)}`,
        ]),
        ...args.map((arg) => (arg === String(PORT) ? String(this.#localPort) : this.#local(arg))),
      ],
      {
        cwd: this.#folder,
        // biome-ignore lint/style/noProcessEnv: 압축을 푸는 도구를 찾을 길만 준다
        env: { PATH: process.env.PATH, TMPDIR: this.#folder },
        stdio: "pipe",
        // 제 프로세스 그룹을 갖는다.
        detached: true,
      },
    );
    this.#processes.push({ stdin: child.stdin, exited: once(child, "exit") });
    const closed = once(child, "close");
    const stderr = text(child.stderr);
    const running = {
      async *logs(options?: Signalled) {
        await answer("logs", options);
        for await (const data of child.stdout) {
          yield { stream: "stdout", data: String(data) };
        }
      },
      wait: async (options?: Signalled) => {
        await answer("wait", options);
        return { exitCode: (await closed)[0], stderr: () => stderr };
      },
    };
    return params.detached ? running : running.wait();
  }

  async snapshot() {
    const id = `snap_${this.#vercel.snapshots.size}`;
    const copy = await this.#vercel.folder();
    await cp(this.#folder, copy, { recursive: true, verbatimSymlinks: true });
    this.#vercel.snapshots.set(id, copy);
    await this.#shutDown();
    return { snapshotId: id };
  }

  async stop() {
    await this.#vercel.faults.stop?.();
    await this.#shutDown();
  }

  #resume() {
    if (!this.#isRunning) {
      this.#isRunning = true;
      this.#vercel.running += 1;
    }
  }

  /** 실제 Sandbox 는 VM 이 꺼지며 안의 프로세스도 모두 끝난다. */
  async #shutDown() {
    if (this.#isRunning) {
      this.#isRunning = false;
      this.#vercel.running -= 1;
    }
    await Promise.all(
      this.#processes.splice(0).map(({ stdin, exited }) => {
        stdin.destroy();
        return exited;
      }),
    );
  }

  #local(path: string) {
    return path.replaceAll(HOME, this.#folder);
  }
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0);
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  if (address === null || typeof address === "string") {
    throw new Error("포트를 얻지 못했다");
  }
  return address.port;
}
