/**
 * 이 탭이 하는 올리기(docs/SCREENS.md §7, docs/ARCHITECTURE.md §7.1). 화면을 옮겨도 이어지도록 React 밖에 둔다.
 *
 * 무엇을 하다 끊겼든 `imports.begin` 에 먼저 묻는다. 파일은 다 올라갔는데 답만 잃었을 수 있다.
 */

import type { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { errorCode, errorMessage } from "../../lib/messages.js";
import { uploadFile } from "../../lib/upload.js";
import { closeImport, rememberFileName } from "./device.js";

type ImportId = Id<"imports">;
type Status = FunctionReturnType<typeof api.imports.begin>;

/** `imports.ts` 의 공개 함수 셋. `begin` 과 `cancel` 은 가져오기의 지금 상태를 준다. */
export interface ImportServer {
  requestUpload: (args: {
    byteSize: number;
    requestKey: string;
  }) => Promise<{ importId: ImportId; uploadUrl: string | null }>;
  begin: (args: { importId: ImportId }) => Promise<Status>;
  cancel: (args: { importId: ImportId }) => Promise<Status>;
}

export interface Problem {
  message: string;
  /** 다시 고르면 될 수 있다. */
  canRetry: boolean;
}

export interface Upload {
  /** 서버의 `requestKey` 이기도 하다. */
  readonly key: string;
  readonly file: File;
  /** 서버가 자리를 주기 전에는 `null` 이다. */
  readonly importId: ImportId | null;
  readonly step:
    | { kind: "sending"; ratio: number | null }
    /** 서버가 이어받았다. 이제 서버의 상태를 본다. */
    | { kind: "begun" }
    | { kind: "stopping" }
    | ({ kind: "failed" } & Problem);
}

/** 이 탭이 올리지 않았는데 올리기를 기다리는 가져오기. */
export type Leftover =
  | { kind: "asking" }
  | { kind: "begun" }
  | { kind: "stopping" }
  /** 다른 탭이 올리는 중이거나 끊겼다. `problem` 은 그만두지 못한 까닭이다. */
  | { kind: "cut"; problem?: string };

export interface UploadsState {
  /** 시작한 순서다. */
  readonly uploads: readonly Upload[];
  readonly leftovers: ReadonlyMap<ImportId, Leftover>;
}

/** 올리기 하나를 끝낼 때까지 바뀌지 않는 것. */
interface Job {
  readonly key: string;
  readonly file: File;
  readonly server: ImportServer;
  readonly signal: AbortSignal;
}

const UPLOAD_TRIES = 2;
const ASK_TRIES = 3;
const ASK_AGAIN_MS = 1000;
/** 서버의 답을 끝내 듣지 못했을 때 다시 묻기까지. */
const ASK_LATER_MS = 60_000;
const NOTHING: UploadsState = { uploads: [], leftovers: new Map() };

const UPLOAD_FAILED: Problem = {
  message: "올리지 못했습니다. 연결을 확인하고 다시 골라 주세요.",
  canRetry: true,
};

export class Uploads {
  #state = NOTHING;
  readonly #listeners = new Set<() => void>();
  readonly #stops = new Map<string, AbortController>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly state = (): UploadsState => this.#state;

  /** 가져올 수 있는 파일만 받는다. 고르는 일은 `library/files.ts` 의 `chooseFiles` 가 한다. */
  start(files: readonly File[], server: ImportServer): void {
    for (const file of files) {
      const isGoing = this.#state.uploads.some(
        (upload) =>
          upload.file === file && (upload.step.kind === "sending" || upload.step.kind === "begun"),
      );
      if (!isGoing) {
        this.#startOne(file, server);
      }
    }
  }

  #startOne(file: File, server: ImportServer): void {
    const key = crypto.randomUUID();
    const stop = new AbortController();
    this.#stops.set(key, stop);
    this.#set({
      uploads: [
        ...this.#state.uploads,
        { key, file, importId: null, step: { kind: "sending", ratio: null } },
      ],
    });
    void this.#run({ key, file, server, signal: stop.signal }).finally(() =>
      this.#stops.delete(key),
    );
  }

  /** 올리기를 그만둔다. 이미 시작한 가져오기면 줄이 다시 나온다. */
  stop(key: string): void {
    this.#change(key, { step: { kind: "stopping" } });
    this.#stops.get(key)?.abort();
  }

  /** 끝난 줄을 치운다. */
  forget(key: string): void {
    this.#set({ uploads: this.#state.uploads.filter((upload) => upload.key !== key) });
  }

  /** 다른 탭에서 그만둔 올리기를 멈춘다. 서버의 자리는 이미 없다. */
  drop(key: string): void {
    this.forget(key);
    this.#stops.get(key)?.abort();
  }

  /** 로그아웃했다. 남은 자리는 서버가 정리한다. */
  reset(): void {
    this.#set(NOTHING);
    for (const stop of this.#stops.values()) {
      stop.abort();
    }
  }

  /** 새로고침하기 전에 다 올라간 파일이면 이어서 시작한다. 가져오기마다 한 번만 시작한다. */
  async resume(importId: ImportId, server: ImportServer): Promise<void> {
    if (this.#state.leftovers.has(importId)) {
      return;
    }
    this.#setLeftover(importId, { kind: "asking" });
    await this.#ask(importId, server);
  }

  async #ask(importId: ImportId, server: ImportServer): Promise<void> {
    try {
      await insist(() => server.begin({ importId }));
      this.#setLeftover(importId, { kind: "begun" });
    } catch (error) {
      await this.#cut(importId, server, error);
    }
  }

  /** 끊긴 줄로 둔다. 파일이 없다는 답이 아니면 올라가 있을 수 있어 얼마 뒤에 다시 묻는다. */
  async #cut(importId: ImportId, server: ImportServer, error: unknown): Promise<void> {
    const cut: Leftover = { kind: "cut" };
    this.#setLeftover(importId, cut);
    if (errorCode(error) === "file-not-uploaded") {
      return;
    }
    await wait(ASK_LATER_MS);
    // 그동안 그만두었거나 로그아웃했으면 묻지 않는다.
    if (this.#state.leftovers.get(importId) === cut) {
      await this.#ask(importId, server);
    }
  }

  async stopLeftover(importId: ImportId, server: ImportServer): Promise<void> {
    this.#setLeftover(importId, { kind: "stopping" });
    try {
      const status = await server.cancel({ importId });
      if (status === "failed") {
        closeImport(importId);
      }
      this.#setLeftover(importId, { kind: "begun" });
    } catch (error) {
      this.#setLeftover(importId, { kind: "cut", problem: errorMessage(error) });
    }
  }

  async #run(job: Job): Promise<void> {
    const { key, file, server, signal } = job;
    let importId: ImportId | null = null;
    try {
      for (let tries = 0; tries < UPLOAD_TRIES; tries++) {
        // biome-ignore-start lint/performance/noAwaitInLoops: 앞의 올리기가 안 된 것을 안 뒤에 다시 올린다
        const reserved = await insist(() =>
          server.requestUpload({ byteSize: file.size, requestKey: key }),
        );
        ({ importId } = reserved);
        // 답을 기다리는 사이 로그아웃했으면 이름을 남기지 않는다.
        if (this.#has(key)) {
          rememberFileName(importId, file.name);
        }
        this.#change(key, { importId });
        await this.#send(job, reserved.uploadUrl);
        if (await orAborted(signal, hasBegun(importId, server))) {
          this.#change(key, { step: { kind: "begun" } });
          return;
        }
        // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
      }
    } catch (error) {
      await this.#afterError(job, importId, error);
      return;
    }
    if (importId !== null) {
      await this.#fail(job, importId);
    }
  }

  /** 답을 듣지 못해도 끝난다. 올라갔는지는 `begin` 이 안다. */
  async #send({ key, file, signal }: Job, url: string | null): Promise<void> {
    signal.throwIfAborted();
    if (url === null) {
      return;
    }
    let shown = -1;
    try {
      await uploadFile(url, file, {
        signal,
        onProgress: (ratio) => {
          const percent = Math.floor(ratio * 100);
          if (percent !== shown) {
            shown = percent;
            this.#change(key, { step: { kind: "sending", ratio } });
          }
        },
      });
    } catch {
      signal.throwIfAborted();
    }
    // 서버가 이어받기를 기다린다. 남은 양을 모른다.
    this.#change(key, { step: { kind: "sending", ratio: null } });
  }

  async #afterError(
    { key, server, signal }: Job,
    importId: ImportId | null,
    error: unknown,
  ): Promise<void> {
    if (!this.#has(key)) {
      return;
    }
    if (importId === null) {
      if (signal.aborted) {
        this.forget(key);
      } else {
        this.#change(key, { step: { kind: "failed", ...startProblem(error) } });
      }
    } else if (signal.aborted) {
      this.#handOver(key, importId);
      await this.stopLeftover(importId, server);
    } else if (error instanceof ConvexError) {
      this.#change(key, { step: { kind: "failed", ...startProblem(error) } });
    } else {
      // 시작했는지 모른다. 취소하면 멀쩡한 파일을 지울 수 있다.
      this.#handOver(key, importId);
      await this.#cut(importId, server, error);
    }
  }

  /** 두 번 올려도 파일이 없다. */
  async #fail({ key, server }: Job, importId: ImportId): Promise<void> {
    this.#change(key, { step: { kind: "failed", ...UPLOAD_FAILED } });
    try {
      if ((await server.cancel({ importId })) !== "failed") {
        this.#change(key, { step: { kind: "begun" } });
      }
    } catch {
      // 서버의 정리가 두 시간 안에 같은 일을 한다.
    }
  }

  /** 올리던 줄을 이 탭의 것이 아닌 가져오기로 바꾼다. */
  #handOver(key: string, importId: ImportId): void {
    this.#setLeftover(importId, { kind: "stopping" });
    this.forget(key);
  }

  readonly #has = (key: string): boolean =>
    this.#state.uploads.some((upload) => upload.key === key);

  #change(key: string, change: Partial<Pick<Upload, "importId" | "step">>): void {
    this.#set({
      uploads: this.#state.uploads.map((upload) =>
        upload.key === key ? { ...upload, ...change } : upload,
      ),
    });
  }

  #setLeftover(importId: ImportId, leftover: Leftover): void {
    this.#set({ leftovers: new Map(this.#state.leftovers).set(importId, leftover) });
  }

  #set(change: Partial<UploadsState>): void {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) {
      listener();
    }
  }
}

const startProblem = (error: unknown): Problem =>
  error instanceof ConvexError
    ? { message: errorMessage(error), canRetry: errorCode(error) === "import-limit-reached" }
    : UPLOAD_FAILED;

/** 서버가 이어받았는지. 파일이 아직 없으면 `false` 다. */
async function hasBegun(importId: ImportId, server: ImportServer): Promise<boolean> {
  try {
    await insist(() => server.begin({ importId }));
    return true;
  } catch (error) {
    if (errorCode(error) === "file-not-uploaded") {
      return false;
    }
    throw error;
  }
}

const wait = async (ms: number): Promise<void> =>
  await new Promise((resolve) => setTimeout(resolve, ms));

/** 서버가 이유를 말하지 않은 실패만 다시 묻는다. Convex 는 도는 중에 연결이 끊긴 action 을 다시 부르지 않는다. */
async function insist<Answer>(ask: () => Promise<Answer>): Promise<Answer> {
  for (let tries = 1; ; tries++) {
    // biome-ignore-start lint/performance/noAwaitInLoops: 앞의 물음이 실패한 뒤에 다시 묻는다
    try {
      return await ask();
    } catch (error) {
      if (error instanceof ConvexError || tries === ASK_TRIES) {
        throw error;
      }
    }
    await wait(tries * ASK_AGAIN_MS);
    // biome-ignore-end lint/performance/noAwaitInLoops: 위에서 연 것을 닫는다
  }
}

/** 그만두면 답을 기다리지 않는다. */
async function orAborted<Answer>(signal: AbortSignal, work: Promise<Answer>): Promise<Answer> {
  const aborted = Promise.withResolvers<never>();
  const abort = () => aborted.reject(signal.reason);
  if (signal.aborted) {
    abort();
  }
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([work, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
