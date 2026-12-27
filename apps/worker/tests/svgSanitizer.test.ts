import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bundle } from "../scripts/lib/bundle.js";
import { createSvgSanitizer, type SvgOutcome } from "../src/svgSanitizer.js";

const SRC = resolve(import.meta.dirname, "../src");

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "svg-sanitizer-"));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const encode = (text: string) => new TextEncoder().encode(text);
const textOf = (outcome: SvgOutcome) => {
  if (outcome.status !== "sanitized") {
    throw new Error(JSON.stringify(outcome));
  }
  return new TextDecoder().decode(outcome.bytes);
};
const rejected = (code: string) => ({ status: "rejected", code });

/** 받은 글이 시키는 대로 하는 스레드. */
const SCRIPTED = `
  import { env } from "node:process";
  import { threadId, parentPort } from "node:worker_threads";
  let running = 0;
  parentPort.on("message", async (bytes) => {
    const text = new TextDecoder().decode(bytes);
    if (text === "hang") for (;;);
    if (text === "crash") throw new Error("crash");
    if (text === "hog") { const kept = []; for (;;) kept.push(new Array(1e6).fill({})); }
    running += 1;
    const seen = { running, threadId, env: Object.keys(env), received: bytes.buffer.byteLength };
    await new Promise((resolve) => setTimeout(resolve, 50));
    running -= 1;
    parentPort.postMessage({ status: "sanitized", bytes: new TextEncoder().encode(JSON.stringify(seen)) });
  });
  parentPort.postMessage({ status: "ready" });
`;

const MALICIOUS = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><style>a{fill:url(https://evil.example/x)}</style><path d="M0 0h1" style="fill:red"/></svg>`;
const SOURCES = ["<html/>", "<svg", MALICIOUS];

describe("배포할 묶음", () => {
  it("Vercel 이 Node 를 띄우는 옵션에서, 레포 밖에서도 정화한다", async () => {
    const entry = join(dir, "entry.ts");
    await writeFile(
      entry,
      `import { createSvgSanitizer } from ${JSON.stringify(join(SRC, "svgSanitizer.js"))};
      const sanitize = createSvgSanitizer({ threadUrl: new URL("./svgThread.mjs", import.meta.url) });
      for (const source of ${JSON.stringify(SOURCES)}) {
        const outcome = await sanitize(new TextEncoder().encode(source));
        console.log(JSON.stringify({ ...outcome, bytes: new TextDecoder().decode(outcome.bytes) }));
      }
      process.exit();`,
    );
    const outDir = join(dir, "output");
    await bundle({ entry, outDir });

    const { stdout } = await promisify(execFile)(process.execPath, [
      "--no-experimental-require-module",
      join(outDir, "functions/worker.func/index.mjs"),
    ]);

    const [html, broken, malicious] = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { status: string; code?: string; bytes: string });
    expect(html).toMatchObject(rejected("not-svg"));
    expect(broken).toMatchObject(rejected("malformed"));
    expect(malicious?.bytes).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<svg/u);
    expect(malicious?.bytes).toContain('d="M0 0h1"');
    expect(malicious?.bytes).not.toMatch(/script|onload|alert|evil/u);
  });
});

describe("차례와 제한 시간", () => {
  const setUp = async (timeoutMs?: number) => {
    const file = join(dir, "scripted.mjs");
    await writeFile(file, SCRIPTED);
    const sanitize = createSvgSanitizer({
      threadUrl: pathToFileURL(file),
      ...(timeoutMs !== undefined && { timeoutMs }),
    });
    return async (
      text: string,
      { from = 0, ...options }: { from?: number; maxWaitMs?: number } = {},
    ) => await sanitize(encode(text).subarray(from), options);
  };
  const seenBy = (outcome: SvgOutcome) =>
    JSON.parse(textOf(outcome)) as {
      running: number;
      threadId: number;
      env: string[];
      received: number;
    };

  it("함께 불러도 스레드 하나가 한 번에 하나씩 하고, 스레드는 환경 변수를 보지 못한다", async () => {
    const sanitize = await setUp();
    const outcomes = await Promise.all(["a", "b", "c"].map(async (text) => await sanitize(text)));
    const seen = outcomes.map(seenBy);
    expect(seen.map(({ running }) => running)).toEqual([1, 1, 1]);
    expect(new Set(seen.map(({ threadId }) => threadId)).size).toBe(1);
    expect(seen[0]?.env).toEqual([]);
  });

  it("제한 시간은 차례가 온 뒤부터 센다", async () => {
    const sanitize = await setUp(1000);
    // 모두 더하면 제한 시간을 넘는다.
    const many = await Promise.all(Array.from({ length: 25 }, async () => await sanitize("a")));
    expect(new Set(many.map(({ status }) => status))).toEqual(new Set(["sanitized"]));
  });

  it.each([
    ["끝나지 않으면", "hang", "timed-out"],
    ["예외로 죽으면", "crash", "crashed"],
    ["메모리를 다 쓰면", "hog", "crashed"],
  ])("%s 그 SVG 만 거절하고, 기다리던 것은 새 스레드에서 한다", async (_, text, code) => {
    const sanitize = await setUp(text === "hang" ? 500 : undefined);
    const [bad, next] = await Promise.all([sanitize(text), sanitize("a")]);
    expect(bad).toEqual(rejected(code));
    expect(next.status).toBe("sanitized");
  });

  it("기다릴 시간 안에 차례가 오지 않으면 비켜나고, 뒤에 선 것은 제 차례에 한다", async () => {
    const sanitize = await setUp(500);
    const [first, impatient, patient] = await Promise.all([
      sanitize("hang"),
      sanitize("a", { maxWaitMs: 20 }),
      sanitize("b", { maxWaitMs: 10_000 }),
    ]);
    expect(first).toEqual(rejected("timed-out"));
    expect(impatient).toEqual({ status: "busy" });
    expect(seenBy(patient).running).toBe(1);
  });

  it("큰 버퍼의 조각을 주면 그 조각만 스레드로 간다", async () => {
    const sanitize = await setUp();
    expect(seenBy(await sanitize("secret a", { from: 7 })).received).toBe(1);
  });

  it("스레드가 뜨지 않으면 SVG 를 거절하지 않고 예외를 던진다. 고쳐지면 다시 된다", async () => {
    const file = join(dir, "late.mjs");
    const sanitize = createSvgSanitizer({ threadUrl: pathToFileURL(file) });
    await expect(sanitize(encode("a"))).rejects.toThrow("스레드가 뜨지 않았다");
    await writeFile(file, SCRIPTED);
    expect((await sanitize(encode("a"))).status).toBe("sanitized");
  });
});
