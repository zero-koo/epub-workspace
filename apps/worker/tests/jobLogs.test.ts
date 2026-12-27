/** 작업자와 백엔드가 남긴 로그를 함께 본다. 원고, 제목, 파일 이름, 서명 주소, 토큰이 든 책으로 전체 흐름을 돌린다. */

import { internal } from "@epub/backend/convex/_generated/api.js";
import { png } from "@epub/backend/tests/sampleFiles.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bytes, epub } from "./epubFile.js";
import { found, setUpImport } from "./importWorld.js";
import { DEFAULTS, setUp, type World } from "./world.js";

const HOUR = 60 * 60 * 1000;
/** 코드로 쓰는 글자로만 적은 표식도 넣는다. 글자의 모양만 보는 검사는 이것을 놓친다. */
const MARK = "SecretMark";
const LEAKS = /비밀|secretmark|https?:|files\/|signature|worker-secret|\.png|\.xhtml|\.epub/iu;

const logged: string[] = [];
const entries = (event: string) =>
  logged.map((line) => JSON.parse(line)).filter((entry) => entry.event === event);

beforeEach(() => {
  logged.length = 0;
  for (const level of ["debug", "error", "info", "log", "warn"] as const) {
    vi.spyOn(console, level).mockImplementation((...given: unknown[]) => {
      logged.push(given.map(String).join(" "));
    });
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** 새어 나온 글이 있는 줄. */
const leaks = ({ requests }: Pick<World, "requests">) =>
  logged.filter((line) => LEAKS.test(line) || requests.some(({ token }) => line.includes(token)));

const markedBook = async () =>
  await epub(
    [
      `<h1>비밀 ${MARK}</h1><p>비밀 원고 ${MARK}</p><p><img src="${MARK}.png" alt="비밀 ${MARK}"/></p><table><tr><td>비밀</td></tr></table>`,
      `<p><img src="${MARK}-2.png" alt="${MARK}"/></p><script>${MARK}</script>`,
    ],
    {
      files: { [`${MARK}.png`]: ["image/png", png], [`${MARK}-2.png`]: ["image/png", bytes(MARK)] },
      metadata: `<dc:creator>${MARK}</dc:creator><dc:description>${"비밀".repeat(9000)}</dc:description>`,
    },
  );

const markedChapter = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: `비밀 원고 ${MARK}` }] }],
};

describe("가져오기", () => {
  it("끝나면 결과 한 줄과 코드별 경고가 남고 책의 글은 남지 않는다", async () => {
    const world = await setUpImport();
    const { progress, warnings } = await world.runImport(await markedBook());
    expect(progress.status).toBe("done");

    expect(entries("job.ended")).toMatchObject([{ kind: "import", result: "done" }]);
    const [{ byCode }] = entries("import.warnings_by_code");
    expect(new Set(Object.keys(byCode))).toEqual(new Set(warnings.map(({ code }) => code)));
    expect(byCode).toMatchObject({ "image-removed": 1, "table-lowered": 1, "script-removed": 1 });
    expect(entries("job.finished")).toHaveLength(1);
    expect(leaks(world)).toEqual([]);
  });

  it.each([
    ["망가진 파일", () => Promise.resolve(bytes(`비밀 ${MARK}`)), "zip-corrupt"],
    [
      "외부 개체가 든 책",
      async () =>
        await epub(["<p>글</p>"], {
          extra: {
            "META-INF/container.xml": bytes(`<!DOCTYPE ${MARK} SYSTEM "https://비밀.example">`),
          },
        }),
      "xml-doctype",
    ],
  ])("%s 도 이유만 남긴다", async (_, read, error) => {
    const world = await setUpImport();
    await world.runImport(await read());
    expect(entries("job.ended")).toMatchObject([{ kind: "import", result: "failed", error }]);
    expect(entries("job.failed")).toHaveLength(1);
    await world.leftovers();
    expect(entries("cleanup.deletions").length).toBeGreaterThan(0);
    expect(leaks(world)).toEqual([]);
  });

  it("백엔드와 Blob 이 글을 담아 실패해도 이유만 남긴다", async () => {
    const world = await setUpImport();
    world.hooks.onDownload = () =>
      Promise.reject(
        Object.assign(new Error(`https://blob.test/files/비밀?signature=${MARK}`), {
          ...{ name: MARK, code: MARK },
        }),
      );
    await world.runImport(await markedBook());
    expect(entries("job.failed")).toMatchObject([
      { error: "SourceError", code: "source-unreadable" },
    ]);
    expect(leaks(world)).toEqual([]);
  });
});

describe("내보내기", () => {
  const marked = async (options: Parameters<typeof setUp>[0] = {}) => {
    const world = await setUp(options);
    await world.saveProject({ title: `비밀 제목 ${MARK}` });
    await world.addChapter(`비밀 1화 ${MARK}`, markedChapter);
    return world;
  };

  it("epubcheck 의 오류를 코드별로 세고 문구와 경로는 남기지 않는다", async () => {
    const issue = { message: `비밀 원고 ${MARK}`, path: `OEBPS/${MARK}.xhtml` };
    const error = { ...issue, severity: "error" as const };
    const world = await marked({
      validate: () =>
        Promise.resolve({
          status: "checked",
          issues: [
            { ...error, code: "RSC-005" },
            { ...error, code: "RSC-005" },
            { ...error, code: "HTM-004" },
            { ...issue, severity: "warning", code: "ACC-001" },
          ],
          omittedIssues: 3,
        }),
    });
    const { exportId: jobId } = await world.runExport();
    await world.runExport();

    expect(entries("epubcheck.errors_by_code")).toEqual([
      {
        ...{ event: "epubcheck.errors_by_code", jobId, omitted: 3 },
        byCode: { "HTM-004": 1, "RSC-005": 2 },
      },
    ]);
    expect(entries("epubcheck.requested")).toMatchObject([{ answer: "run" }, { answer: "cached" }]);
    expect(entries("job.ended")).toMatchObject([
      { kind: "export", jobId, result: "done", validation: "fail" },
      { kind: "export", result: "done", validation: "fail" },
    ]);
    expect(leaks(world)).toEqual([]);
  });

  it("밀려난 작업은 superseded 로 끝나고 작업자는 멈췄다고 적는다", async () => {
    const world = await marked();
    let second: string | undefined;
    world.hooks.onCall = async (path) => {
      if (path === "exportJob:startValidation" && second === undefined) {
        second = await world.begin({ ...DEFAULTS, includeDrafts: true });
      }
    };
    const first = await world.begin();
    await world.settle();
    await world.settle();

    expect(entries("job.ended")).toMatchObject([
      { jobId: first, result: "superseded" },
      { jobId: second, result: "done" },
    ]);
    expect(entries("job.stopped")).toMatchObject([{ jobId: first }]);
    expect(entries("job.finished")).toMatchObject([{ jobId: second }]);
    expect(leaks(world)).toEqual([]);
  });

  it("작업자가 던진 오류에 글이 들어 있어도 이름, 코드, 메시지를 옮기지 않는다", async () => {
    const world = await marked({
      validate: () =>
        Promise.reject(
          Object.assign(new Error(`비밀 ${MARK}`, { cause: MARK }), { name: MARK, code: MARK }),
        ),
    });
    await world.runExport();
    expect(entries("job.failed")).toMatchObject([{ error: "other", code: "other" }]);
    expect(entries("job.ended")).toMatchObject([{ result: "failed", error: "worker-failed" }]);
    expect(leaks(world)).toEqual([]);
  });

  it("답하지 않은 작업은 마감에 그 이유로 한 번만 끝난다", async () => {
    const world = await marked();
    const jobId = await world.begin();
    await world.inDb(async ({ db }) => {
      await db.patch("exports", jobId, {
        progress: { status: "packaging", deadlineAt: Date.now() - 1 },
      });
    });
    const { cleanup, jobs } = internal;
    await world.cleanUp(cleanup.jobs.run);
    await world.inDb(async ({ runMutation }) => await runMutation(jobs.expire, { jobId }));
    expect(entries("job.ended")).toMatchObject([
      { jobId, result: "failed", error: "deadline-exceeded" },
    ]);
    expect(found(entries("job.ended")[0]).ms).toBeGreaterThanOrEqual(HOUR / 4);
    expect(leaks(world)).toEqual([]);
  });
});
