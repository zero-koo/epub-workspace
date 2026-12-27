import { convexToJson } from "convex/values";
import { afterEach, expect, it, vi } from "vitest";
import { api, type Job, runJob } from "../src/job.js";

const CONVEX_URL = "https://backend.example";
const claimed = { ended: false, value: null };

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 부른 함수마다 정해 둔 답을 준다. `null` 이면 연결이 끊긴다. */
function setUp(answers: Record<string, unknown>) {
  const called: string[] = [];
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    const { path } = JSON.parse(init.body) as { path: string };
    called.push(path);
    const answer = answers[path];
    return answer === null
      ? Promise.reject(new TypeError("fetch failed"))
      : Promise.resolve(Response.json(answer));
  });
  const fail = vi.fn(() => Promise.resolve());
  const run = async (work: (job: Job) => Promise<void>, timeLimit = 60_000) =>
    await runJob(
      { jobId: "job1", token: "token", convexUrl: CONVEX_URL, deadlineAt: Date.now() + timeLimit },
      { work, fail },
    );
  return { called, fail, run };
}

const success = (value: object) => ({ status: "success", value: convexToJson(value as never) });

it("잡지 못한 작업은 하지 않는다", async () => {
  const { fail, run } = setUp({ "jobs:claim": success({ ended: true }) });
  const work = vi.fn(() => Promise.resolve());
  await run(work);
  expect(work).not.toHaveBeenCalled();
  expect(fail).not.toHaveBeenCalled();
});

it("잡았는지 모르면 던지기만 하고 실패로 적지 않는다", async () => {
  const { fail, run } = setUp({ "jobs:claim": null });
  const work = vi.fn(() => Promise.resolve());
  await expect(run(work)).rejects.toThrow(TypeError);
  expect(work).not.toHaveBeenCalled();
  expect(fail).not.toHaveBeenCalled();
});

it.each([
  ["끝났다는 답", success({ ended: true })],
  [
    "마감이 지났다는 예외",
    { status: "error", errorMessage: "", errorData: { code: "job-deadline-exceeded" } },
  ],
])("일하다 %s 을 들으면 조용히 멈춘다", async (_, answer) => {
  const { fail, run } = setUp({ "jobs:claim": success(claimed), "exportJob:readBook": answer });
  const after = vi.fn();
  await run(async (job) => {
    await job.query(api.exportJob.readBook, {});
    after();
  });
  expect(after).not.toHaveBeenCalled();
  expect(fail).not.toHaveBeenCalled();
});

it("시간이 다 되면 신호로 멈추고, 끊긴 신호와 상관없이 실패를 적는다", async () => {
  const { called, fail, run } = setUp({
    "jobs:claim": success(claimed),
    "exportJob:fail": success(claimed),
  });
  fail.mockImplementation(
    async (...[calls]: Parameters<Parameters<typeof runJob>[1]["fail"]> | []) => {
      await calls?.mutation(api.exportJob.fail, { error: "worker-failed" });
    },
  );
  const stuck = run(
    ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      }),
    100,
  );
  await expect(stuck).rejects.toThrow(expect.objectContaining({ name: "TimeoutError" }));
  expect(called).toEqual(["jobs:claim", "exportJob:fail"]);
});

it("실패를 적지 못해도 처음의 오류를 던진다", async () => {
  const { fail, run } = setUp({ "jobs:claim": success(claimed) });
  fail.mockRejectedValue(new Error("적지 못했다"));
  await expect(run(() => Promise.reject(new RangeError("처음")))).rejects.toThrow(RangeError);
});
