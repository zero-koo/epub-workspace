// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SvgUploadHandler, SvgUploadResult } from "../src/svgUpload.js";
import { createWorker, type JobHandler } from "../src/worker.js";

const SECRET = "worker-secret";
const CONVEX_URL = "https://happy-animal-123.convex.cloud";
const JOB = {
  jobId: "job1",
  token: "job-token",
  deadlineAt: 1_800_000_000_000,
  convexUrl: CONVEX_URL,
};
const SVG = {
  sourceUrl: "https://store1.private.blob.vercel-storage.com/files/abc1.svg?signature=s",
  uploadUrl: "https://vercel.com/api/blob/?pathname=files%2Fabc2.svg&signature=s",
};
const MIB = 1024 * 1024;
const memory = { peakRssMb: expect.any(Number), peakRssMbAtStart: expect.any(Number) };
const AUTHORIZED = { authorization: `Bearer ${SECRET}` };

let work: Promise<void>[];
let logged: string[];

beforeEach(() => {
  work = [];
  logged = [];
  const keep = (line: string) => {
    logged.push(line);
  };
  vi.spyOn(console, "info").mockImplementation(keep);
  vi.spyOn(console, "error").mockImplementation(keep);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function setUp(handlers: { import?: JobHandler; export?: JobHandler } = {}) {
  const importer = vi.fn<JobHandler>(handlers.import ?? (() => Promise.resolve("finished")));
  const exporter = vi.fn<JobHandler>(handlers.export ?? (() => Promise.resolve("finished")));
  const sanitizer = vi.fn<SvgUploadHandler>(() => Promise.resolve("sanitized"));
  const worker = createWorker({
    convexUrl: CONVEX_URL,
    secret: SECRET,
    handlers: { import: importer, export: exporter },
    sanitizeUpload: sanitizer,
    waitUntil: (promise) => work.push(promise),
  });
  return { worker, importer, exporter, sanitizer };
}

function post(
  path = "/jobs/import",
  body: unknown = JOB,
  headers: Record<string, string> = AUTHORIZED,
) {
  return new Request(`https://worker.example${path}`, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

it.each([
  ["import", "importer", "exporter"],
  ["export", "exporter", "importer"],
] as const)("/jobs/%s 는 202 로 답하고 제 처리기만 부른다", async (kind, called, idle) => {
  const context = setUp();
  const response = await context.worker(post(`/jobs/${kind}`));
  expect(response.status).toBe(202);
  expect(context[called]).toHaveBeenCalledExactlyOnceWith(JOB);
  expect(context[idle]).not.toHaveBeenCalled();
});

it.each([
  ["비밀이 없으면", 401, post("/jobs/import", JOB, {})],
  ["비밀이 틀리면", 401, post("/jobs/import", JOB, { authorization: "Bearer worker-secreT" })],
  ["비밀이 더 길면", 401, post("/jobs/import", JOB, { authorization: `Bearer ${SECRET}x` })],
  ["Bearer 가 아니면", 401, post("/jobs/import", JOB, { authorization: SECRET })],
  ["비밀 없이 모르는 경로를 부르면", 401, post("/", JOB, {})],
  ["모르는 종류면", 404, post("/jobs/validate")],
  ["경로 뒤에 더 있으면", 404, post("/jobs/import/")],
  ["객체에 원래 있는 이름이면", 404, post("/jobs/constructor")],
  [
    "다른 메서드면",
    405,
    new Request("https://worker.example/jobs/import", {
      method: "PUT",
      headers: AUTHORIZED,
      body: JSON.stringify(JOB),
    }),
  ],
])("%s 본문을 읽지 않고 %i 로 거절한다", async (_, status, request) => {
  const { worker, importer } = setUp();
  const response = await worker(request);
  expect(response.status).toBe(status);
  expect(request.bodyUsed).toBe(false);
  expect(importer).not.toHaveBeenCalled();
});

it.each([
  ["JSON 이 아님", "{"],
  ["객체가 아님", "null"],
  ["빈 본문", ""],
  ["작업 id 없음", { ...JOB, jobId: undefined }],
  ["로그를 망가뜨리는 작업 id", { ...JOB, jobId: "job1\nforged" }],
  ["빈 토큰", { ...JOB, token: "" }],
  ["글자로 적은 마감", { ...JOB, deadlineAt: "1800000000000" }],
  ["다른 Convex 주소", { ...JOB, convexUrl: "https://attacker.example" }],
  ["앞부분만 같은 Convex 주소", { ...JOB, convexUrl: `${CONVEX_URL}.attacker.example` }],
])("약속과 다른 본문은 400 으로 거절한다: %s", async (_, body) => {
  const { worker, importer } = setUp();
  const response = await worker(post("/jobs/import", body));
  expect(response.status).toBe(400);
  expect(importer).not.toHaveBeenCalled();
});

it("처리가 끝나기 전에 답하고, 그 처리를 끝까지 기다리게 맡긴다", async () => {
  const gate = Promise.withResolvers<void>();
  const steps: string[] = [];
  const { worker } = setUp({
    import: async () => {
      await gate.promise;
      steps.push("handled");
      return "finished";
    },
  });
  const response = await worker(post());
  steps.push(`answered ${response.status}`);
  gate.resolve();
  await Promise.all(work);
  expect(steps).toEqual(["answered 202", "handled"]);
});

it.each([
  ["거절", () => Promise.reject(new RangeError("원고의 한 문장"))],
  [
    "바로 던짐",
    () => {
      throw new RangeError("원고의 한 문장");
    },
  ],
])(
  "처리 중 난 예외(%s)는 다른 요청에 영향을 주지 않고, 로그에 메시지와 토큰을 남기지 않는다",
  async (_, fail) => {
    const { worker, exporter } = setUp({ import: fail });
    const responses = await Promise.all([worker(post()), worker(post("/jobs/export"))]);
    const next = await worker(post("/jobs/export"));
    expect([...responses, next].map(({ status }) => status)).toEqual([202, 202, 202]);
    expect(exporter).toHaveBeenCalledTimes(2);
    await expect(Promise.all(work)).resolves.toHaveLength(3);

    const entries = logged.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(entries.filter(({ event }) => event === "job.finished")).toHaveLength(2);
    expect(entries.filter(({ event }) => event === "job.failed")).toEqual([
      {
        event: "job.failed",
        kind: "import",
        jobId: "job1",
        ms: expect.any(Number),
        ...memory,
        error: "RangeError",
      },
    ]);
    expect(logged.join("\n")).not.toMatch(/원고|job-token|worker-secret/u);
  },
);

it("끝난 작업과 멈춘 작업을 가르고, 도는 동안 늘어난 최대 메모리를 MB 로 남긴다", async () => {
  const held: Uint8Array[] = [];
  const { worker } = setUp({
    import: () => {
      // 인스턴스가 지금까지 쓴 것보다 많아야 최대값이 는다.
      const { maxRSS } = process.resourceUsage();
      held.push(new Uint8Array(maxRSS * 1024 + 200 * MIB - process.memoryUsage.rss()).fill(1));
      return Promise.resolve("finished");
    },
    export: () => Promise.resolve("stopped"),
  });
  await worker(post());
  await Promise.all(work);
  await worker(post("/jobs/export"));
  await Promise.all(work);
  const [finished, stopped] = logged.map((line) => JSON.parse(line));
  const common = { jobId: "job1", ms: expect.any(Number), ...memory };
  expect(finished).toEqual({ event: "job.finished", kind: "import", ...common });
  expect(stopped).toEqual({ event: "job.stopped", kind: "export", ...common });
  expect(finished.peakRssMb - finished.peakRssMbAtStart).toBeGreaterThan(100);
  expect(finished.peakRssMb - finished.peakRssMbAtStart).toBeLessThan(400);
  expect(stopped.peakRssMbAtStart).toBeGreaterThanOrEqual(finished.peakRssMb);
  held.length = 0;
});

describe("/svg/sanitize", () => {
  it.each<[SvgUploadResult, number]>([
    ["sanitized", 204],
    ["rejected", 422],
    ["failed", 502],
    ["busy", 503],
  ])("끝까지 기다렸다가 %s 를 %d 로 답한다", async (result, status) => {
    const { worker, sanitizer } = setUp();
    sanitizer.mockResolvedValue(result);
    expect((await worker(post("/svg/sanitize", SVG))).status).toBe(status);
    expect(sanitizer).toHaveBeenCalledExactlyOnceWith(SVG);
    expect(work).toEqual([]);
  });

  it("비밀이 없거나 틀리면 본문을 읽지 않고 401 이다", async () => {
    const { worker, sanitizer } = setUp();
    for (const headers of [{}, { authorization: "Bearer worker-secreT" }]) {
      const request = post("/svg/sanitize", SVG, headers as Record<string, string>);
      // biome-ignore lint/performance/noAwaitInLoops: 하나씩 봐야 어느 것이 틀렸는지 안다
      expect((await worker(request)).status).toBe(401);
      expect(request.bodyUsed).toBe(false);
    }
    expect(sanitizer).not.toHaveBeenCalled();
  });

  it.each([
    ["다른 호스트의 원본", { sourceUrl: "https://evil.example/files/abc1.svg" }],
    [
      "호스트 앞에만 Blob 을 적은 원본",
      { sourceUrl: "https://store1.private.blob.vercel-storage.com.evil.example/files/a.svg" },
    ],
    [
      "이름 자리에 Blob 을 적은 원본",
      { sourceUrl: "https://store1.private.blob.vercel-storage.com@evil.example/files/a.svg" },
    ],
    ["공개 저장소", { sourceUrl: "https://store1.public.blob.vercel-storage.com/files/a.svg" }],
    ["암호화하지 않은 원본", { sourceUrl: SVG.sourceUrl.replace("https", "http") }],
    ["포트가 다른 원본", { sourceUrl: SVG.sourceUrl.replace("storage.com", "storage.com:8443") }],
    ["SVG 가 아닌 경로", { sourceUrl: SVG.sourceUrl.replace(".svg", ".epub") }],
    ["다른 호스트로 올리기", { uploadUrl: "https://evil.example/api/blob/?pathname=a" }],
    ["Vercel 의 다른 API 로 올리기", { uploadUrl: "https://vercel.com/api/blob/../v9/projects?a" }],
    ["안쪽 주소", { uploadUrl: "http://169.254.169.254/latest?a" }],
    ["주소가 아닌 글", { uploadUrl: "files/a.svg" }],
    ["빠진 주소", { uploadUrl: undefined }],
  ])("%s 는 400 이다", async (_, wrong) => {
    const { worker, sanitizer } = setUp();
    expect((await worker(post("/svg/sanitize", { ...SVG, ...wrong }))).status).toBe(400);
    expect(sanitizer).not.toHaveBeenCalled();
  });
});
