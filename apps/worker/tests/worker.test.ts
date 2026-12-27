import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createWorker, type JobHandler } from "../src/worker.js";

const SECRET = "worker-secret";
const CONVEX_URL = "https://happy-animal-123.convex.cloud";
const JOB = {
  jobId: "job1",
  token: "job-token",
  deadlineAt: 1_800_000_000_000,
  convexUrl: CONVEX_URL,
};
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
  const importer = vi.fn<JobHandler>(handlers.import ?? (() => Promise.resolve()));
  const exporter = vi.fn<JobHandler>(handlers.export ?? (() => Promise.resolve()));
  const worker = createWorker({
    convexUrl: CONVEX_URL,
    secret: SECRET,
    handlers: { import: importer, export: exporter },
    waitUntil: (promise) => work.push(promise),
  });
  return { worker, importer, exporter };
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
        error: "RangeError",
      },
    ]);
    expect(logged.join("\n")).not.toMatch(/원고|job-token|worker-secret/u);
  },
);
