import { EventEmitter, once } from "node:events";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { openToolchain, validateEpub } from "../src/index.js";
import { type SandboxOutcome, validateInSandbox } from "../src/sandbox.js";
import { createSnapshot } from "../src/snapshot.js";
import { apiError, type Faults, fakeVercel } from "./fakeSandbox.js";
import { processesOn } from "./processes.js";
import { writeEpub } from "./sampleEpub.js";

const vercel = vi.hoisted(() => ({
  create: (_params: object): Promise<unknown> => Promise.resolve(),
}));

vi.mock("@vercel/sandbox", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/sandbox")>()),
  Sandbox: vercel,
}));

const fake = fakeVercel();
vercel.create = fake.create;

let folder: string;
let snapshotId: string;
let good: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "sandbox-test-"));
  good = join(folder, "good.epub");
  await writeEpub(good, "<p>본문</p>");
  snapshotId = await createSnapshot();
});

/** 어떤 테스트도 Sandbox 와 그 안의 프로세스를 남기지 않는다. */
afterEach(async () => {
  await Promise.all(handedOver.splice(0));
  const left = fake.running;
  fake.running = 0;
  vi.restoreAllMocks();
  fake.faults = {};
  fake.commands.length = 0;
  fake.created.length = 0;
  if (left > 0) {
    throw new Error(`멈추지 않은 Sandbox 가 ${left}개 있다`);
  }
  // 함께 끝낸 JVM 이 사라지는 데 잠깐 걸린다.
  await vi.waitUntil(
    async () => (await processesOn(join(tmpdir(), "fake-sandbox-"))).length === 0,
    { timeout: 5000 },
  );
});

afterAll(async () => {
  await fake.clear();
  await rm(folder, { recursive: true, force: true });
});

/** 응답한 뒤에도 끝까지 돌려야 한다고 맡긴 일. */
const handedOver: Promise<unknown>[] = [];
const waitUntil = (work: Promise<unknown>) => {
  handedOver.push(work);
};

const validate = (epub: () => AsyncIterable<Uint8Array>, id = snapshotId) =>
  validateInSandbox(epub, { snapshotId: id, waitUntil });

const checks = () => fake.commands.filter(({ line }) => line.includes("check.js"));

/** JVM 을 켜지 않고 안의 러너가 이것을 적은 것으로 한다. */
const outcomeFile = (value: unknown) => ({
  preload: 'if (process.argv[1].endsWith("check.js")) process.exit(0);',
  async *file() {
    yield typeof value === "string" ? value : JSON.stringify(value);
  },
});

const issue = { severity: "error", code: "RSC-005", message: "문구" };

describe("validateInSandbox", () => {
  it("올바른 EPUB 은 이슈가 없다", async () => {
    expect(await validate(() => createReadStream(good))).toEqual({
      status: "checked",
      issues: [],
      omittedIssues: 0,
    });
  });

  it("깨뜨린 EPUB 은 로컬 러너와 같은 이슈를 준다", async () => {
    const path = join(folder, "broken.epub");
    await writeEpub(path, '<p><img src="none.png" alt=""/></p><foo/>');
    const outcome = await validate(() => createReadStream(path));
    expect(outcome).toMatchObject({
      status: "checked",
      issues: expect.arrayContaining([expect.objectContaining({ code: "RSC-007" })]),
    });
    expect(outcome).toEqual(await validateEpub(await openToolchain(), path));
  });

  it("외부 네트워크를 끊고 환경 변수 없이 만들며, JVM 을 켜기 전에 포트를 닫는다", async () => {
    await validate(() => createReadStream(good));
    expect(fake.created).toEqual([
      {
        source: { type: "snapshot", snapshotId },
        region: "sin1",
        resources: { vcpus: 2 },
        networkPolicy: "deny-all",
        persistent: false,
        timeout: 90_000,
        ports: [3000],
        signal: expect.any(AbortSignal),
      },
    ]);
    expect(checks().map(({ openPorts }) => openPorts)).toEqual([0]);
    expect(fake.commands.filter(({ params }) => "env" in params)).toEqual([]);
  });

  it.each([
    ["거절됨", { update: apiError(500) }, { httpStatus: 500 }],
    ["닫았다고 하지만 열려 있음", { isPortStuck: true }, {}],
  ])("포트를 닫지 못하면 검증하지 않는다: %s", async (_, faults, extra) => {
    fake.faults = faults;
    const outcome = await validate(() => createReadStream(good));
    expect(outcome).toEqual({ status: "failed-to-run", reason: "port-open", ...extra });
    expect(checks()).toEqual([]);
  });

  it("만들지 못하면 왜 거절됐는지 코드로 알려 준다", async () => {
    const open = vi.fn(() => createReadStream(good));
    fake.faults = { create: apiError(429) };
    const refused = { status: "failed-to-run", reason: "no-sandbox" };
    expect(await validate(open)).toEqual({ ...refused, httpStatus: 429 });
    // 열어 두고 읽지 않은 파일이 남지 않는다.
    expect(open).not.toHaveBeenCalled();
    fake.faults = { create: new TypeError("fetch failed") };
    expect(await validate(() => createReadStream(good))).toEqual(refused);
    fake.faults = {};
    expect(await validate(() => createReadStream(good), "snap_gone")).toEqual({
      ...refused,
      httpStatus: 404,
    });
  });

  it("다 받지 못한 파일은 검증하지 않는다", async () => {
    // 받은 쪽이 센 크기가 보낸 크기와 다르다.
    fake.faults = {
      preload: `import fs from "node:fs"; Object.defineProperty(fs.WriteStream.prototype, "bytesWritten", { get: () => 1, set() {} });`,
    };
    const outcome = await validate(() => createReadStream(good));
    expect(outcome).toEqual({ status: "failed-to-run", reason: "not-sent" });
    expect(checks()).toEqual([]);
  });

  it("받는 서버가 켜지지 않으면 보내지 않는다", async () => {
    fake.faults = { preload: "process.exit(1)" };
    const outcome = await validate(() => createReadStream(good));
    expect(outcome).toEqual({ status: "failed-to-run", reason: "not-sent" });
  });

  it("EPUB 을 읽다 난 오류는 그대로 던지고 Sandbox 를 멈춘다", async () => {
    const bytes = await readFile(good);
    async function* torn() {
      yield bytes.subarray(0, 100);
      throw new Error("에셋을 읽지 못했다");
    }
    await expect(validate(torn)).rejects.toThrow("에셋을 읽지 못했다");
    expect(checks()).toEqual([]);
  });

  it("60초를 넘긴 JVM 은 안에서 끝내고 시간 초과로 알린다", async () => {
    // 안의 60초를 60밀리초로 줄인다. JVM 은 그 안에 검증을 끝내지 못한다.
    fake.faults = {
      preload:
        "const wait = globalThis.setTimeout; globalThis.setTimeout = (run, ms) => wait(run, ms / 1000);",
    };
    expect(await validate(() => createReadStream(good))).toEqual({ status: "timed-out" });
  });

  it("안의 러너까지 멈추면 Sandbox 가 끝내고 시간 초과로 알린다", async () => {
    fake.faults = { isCheckStuck: true };
    expect(await validate(() => createReadStream(good))).toEqual({ status: "timed-out" });
  });

  it.each<[NonNullable<Faults["stall"]>["call"], SandboxOutcome]>([
    ["create", { status: "failed-to-run", reason: "no-sandbox" }],
    ["receive", { status: "failed-to-run", reason: "not-sent" }],
    ["logs", { status: "failed-to-run", reason: "not-sent" }],
    ["update", { status: "failed-to-run", reason: "port-open" }],
    ["check", { status: "timed-out" }],
    ["wait", { status: "timed-out" }],
    ["readFile", { status: "failed-to-run", reason: "bad-report" }],
  ])(
    "답이 없는 호출은 90초에 그만둔다: %s",
    async (call, expected) => {
      const deadline = new AbortController();
      const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
      fake.faults = { stall: { call, onStall: () => deadline.abort() } };
      expect(await validate(() => createReadStream(good))).toEqual(expected);
      expect(timeout).toHaveBeenCalledWith(90_000);
    },
    20_000,
  );

  it("부른 쪽이 중단하면 기다리지 않고 Sandbox 를 멈춘다", async () => {
    const caller = new AbortController();
    fake.faults = { stall: { call: "wait", onStall: () => caller.abort() } };
    const { signal } = caller;
    const outcome = await validateInSandbox(() => createReadStream(good), {
      ...{ snapshotId, waitUntil, signal },
    });
    expect(outcome).toEqual({ status: "timed-out" });
  });

  it("도중에 멈춘 Sandbox 를 다시 켜지 않는다", async () => {
    fake.faults = { diesAfterUpdate: true };
    const outcome = await validate(() => createReadStream(good));
    expect(outcome).toEqual({ status: "failed-to-run", reason: "bad-exit" });
    expect(checks()).toEqual([]);
  });

  it("안의 러너가 죽으면 실행 실패다", async () => {
    fake.faults = { preload: 'if (process.argv[1].endsWith("check.js")) process.exit(1);' };
    const outcome = await validate(() => createReadStream(good));
    expect(outcome).toEqual({ status: "failed-to-run", reason: "bad-exit" });
  });

  it.each<[string, unknown, SandboxOutcome]>([
    ["시간 초과", { status: "timed-out", extra: "원고" }, { status: "timed-out" }],
    [
      "JVM 이 죽음",
      { status: "failed-to-run", reason: "bad-exit", extra: "원고" },
      { status: "failed-to-run", reason: "bad-exit" },
    ],
  ])("안의 러너가 알린 실패를 그대로 준다: %s", async (_, value, expected) => {
    fake.faults = outcomeFile(value);
    expect(await validate(() => createReadStream(good))).toEqual(expected);
  });

  it.each([
    ["JSON 이 아님", "{"],
    ["객체가 아님", null],
    ["모르는 상태", { status: "ok" }],
    ["모르는 이유", { status: "failed-to-run", reason: "원고" }],
    ["망가진 이슈", { status: "checked", issues: [{ ...issue, code: "<b>" }], omittedIssues: 0 }],
  ])("망가진 결과는 이슈가 아니라 실행 실패다: %s", async (_, value) => {
    fake.faults = outcomeFile(value);
    const outcome = await validate(() => createReadStream(good));
    expect(outcome).toEqual({ status: "failed-to-run", reason: "bad-report" });
  });

  it("끝없이 큰 결과는 읽다가 그만둔다", async () => {
    let sent = 0;
    fake.faults = {
      async *file() {
        while (sent < 100_000_000) {
          sent += 1_000_000;
          yield " ".repeat(1_000_000);
        }
      },
    };
    const outcome = await validate(() => createReadStream(good));
    expect(outcome).toEqual({ status: "failed-to-run", reason: "bad-report" });
    expect(sent).toBeLessThan(100_000_000);
  });

  it("가장 긴 이슈 500개는 받는다", async () => {
    const longest = { ...issue, message: "\0".repeat(500), path: "\0".repeat(150), line: 1 };
    const issues = Array.from({ length: 500 }, () => longest);
    fake.faults = outcomeFile({ status: "checked", issues, omittedIssues: 3 });
    const outcome = await validate(() => createReadStream(good));
    expect(outcome).toEqual({ status: "checked", issues, omittedIssues: 3 });
  });

  it("멈추지 못해도 결과를 준다", async () => {
    fake.faults = { stop: () => Promise.reject(apiError(500)) };
    expect(await validate(() => createReadStream(good))).toMatchObject({ status: "checked" });
    // 거절된 약속을 넘기면 받는 쪽의 함수가 죽는다.
    await expect(Promise.all(handedOver)).resolves.toEqual([undefined]);
    fake.running = 0;
  });

  it("결과는 Sandbox 가 멈추기를 기다리지 않는다", async () => {
    const gate = new EventEmitter();
    fake.faults = {
      stop: async () => {
        await once(gate, "open");
      },
    };
    expect(await validate(() => createReadStream(good))).toMatchObject({ status: "checked" });
    expect(fake.running).toBe(1);
    gate.emit("open");
  });
});

describe("createSnapshot", () => {
  it("확인을 마친 것으로 만료 없는 스냅샷을 만들고 Sandbox 를 남기지 않는다", async () => {
    const before = fake.snapshots.size;
    await expect(createSnapshot()).resolves.toMatch(/^snap_/u);
    expect(fake.snapshots.size).toBe(before + 1);
    expect(fake.running).toBe(0);
  });

  it.each(["epubcheck.jar", "lib/modules"])(
    "%s 의 sha256 이 다르면 만들지 않고 Sandbox 를 멈춘다",
    async (changed) => {
      const before = fake.snapshots.size;
      // 깔린 것의 한 파일이 달라 다시 받고, 받은 것도 고정한 것이 아니다.
      fake.faults = {
        preload: `
          import promises from "node:fs/promises";
          import { syncBuiltinESMExports } from "node:module";
          const read = promises.readFile;
          promises.readFile = async (path, ...rest) =>
            String(path).endsWith(${JSON.stringify(changed)}) ? "x" : read(path, ...rest);
          syncBuiltinESMExports();
          globalThis.fetch = async () => new Response("다른 파일");`,
      };
      await expect(createSnapshot()).rejects.toThrow("sha256");
      expect(fake.snapshots.size).toBe(before);
      expect(fake.running).toBe(0);
    },
  );
});
