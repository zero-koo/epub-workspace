import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  assertNoUnexpectedIssues,
  openToolchain,
  readKnownWarnings,
  type Toolchain,
  validateEpub,
} from "../src/index.js";
import { writeEpub } from "./sampleEpub.js";

const run = promisify(execFile);

const EMPTY_REPORT = '{"messages":[],"checker":{"path":"a"}}';

let toolchain: Toolchain;
let folder: string;

beforeAll(async () => {
  toolchain = await openToolchain();
  folder = await mkdtemp(join(tmpdir(), "validate-test-"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

const validate = async (name: string, body: string | Buffer, head?: string) => {
  const path = join(folder, name);
  await writeEpub(path, body, head);
  return validateEpub(toolchain, path);
};

/** 자바 대신 돌릴 셸 스크립트. epubcheck 의 인자를 그대로 받고 보고서 자리는 `$8` 이다. */
const fakeJava = async (name: string, script: string): Promise<Toolchain> => {
  const java = join(folder, name);
  await writeFile(java, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return { ...toolchain, java };
};

/** 이 경로를 인자로 받은 프로세스의 번호. */
const processesOn = async (path: string) => {
  const { stdout } = await run("ps", ["-A", "-ww", "-o", "pid=,args="]);
  return stdout
    .split("\n")
    .filter((line) => line.includes(path))
    .map((line) => Number.parseInt(line, 10));
};

/** `vi.waitUntil` 은 가짜 시계를 함께 돌려서 쓸 수 없다. */
const firstProcessOn = async (path: string): Promise<number> =>
  (await processesOn(path))[0] ?? (await firstProcessOn(path));

describe("validateEpub", () => {
  it("올바른 EPUB 은 이슈가 없고 알려진 경고 검사를 통과한다. 경로가 한글이어도 같다", async () => {
    const outcome = await validate("첫-책.epub", "<p>본문</p>");
    expect(outcome).toEqual({ status: "checked", issues: [], omittedIssues: 0 });
    assertNoUnexpectedIssues("첫-책.epub", outcome, await readKnownWarnings());
  });

  it("깨뜨린 EPUB 은 규칙 id, 심각도, 위치를 가진 이슈를 준다", async () => {
    const outcome = await validate(
      "broken.epub",
      '<p>본문</p>\n<p><img src="none.png" alt=""/></p><foo/>',
    );
    const place = { path: "OEBPS/c1.xhtml", line: 4, column: expect.any(Number) };
    const text = expect.any(String);
    expect(outcome).toEqual({
      status: "checked",
      issues: expect.arrayContaining([
        { severity: "error", code: "RSC-005", message: text, ...place },
        { severity: "error", code: "RSC-007", message: text, ...place },
      ]),
      omittedIssues: 0,
    });
  });

  it("컴퓨터의 언어가 영어여도 문구는 한국어다", async () => {
    const path = join(folder, "korean.epub");
    await writeEpub(path, '<p><img src="none.png" alt=""/></p>');
    const english = ["-Duser.language=en", "-Duser.country=US"];
    expect(await validateEpub(toolchain, path, english)).toMatchObject({
      issues: [{ code: "RSC-007", message: expect.stringMatching(/[가-힣]/u) }],
    });
  });

  it("id 에 밑줄이 든 규칙도 이슈로 준다", async () => {
    // UTF-16 으로 적은 챕터는 HTM_058 이다.
    const outcome = await validate("utf16.epub", Buffer.from("\uFEFF<html/>", "utf16le"));
    expect(outcome).toMatchObject({
      status: "checked",
      issues: expect.arrayContaining([
        expect.objectContaining({ severity: "error", code: "HTM_058", path: "OEBPS/c1.xhtml" }),
      ]),
    });
  });

  it("ZIP 이 아닌 파일도 실행 실패가 아니라 이슈다", async () => {
    const path = join(folder, "junk.epub");
    await writeFile(path, "ZIP 이 아님");
    expect(await validateEpub(toolchain, path)).toMatchObject({
      status: "checked",
      issues: expect.arrayContaining([
        expect.objectContaining({ severity: "fatal", code: "PKG-008" }),
      ]),
    });
  });

  it("적어 두지 않은 경고가 나온 픽스처는 떨어지고, 적어 두면 통과한다", async () => {
    const outcome = await validate("untitled.epub", "<p>본문</p>", "");
    const table = join(folder, "KNOWN.md");
    const header = "| rule_id | fixture | reason |\n|---|---|---|\n";

    await writeFile(table, `${header}| RSC-017 | other.epub | 다른 픽스처 |\n`);
    const others = await readKnownWarnings(table);
    expect(() => assertNoUnexpectedIssues("untitled.epub", outcome, others)).toThrow("RSC-017");

    await writeFile(table, `${header}| RSC-017 | untitled.epub | 제목 없는 챕터 |\n`);
    assertNoUnexpectedIssues("untitled.epub", outcome, await readKnownWarnings(table));
  });

  it("목록에서 빠진 이슈가 있으면 픽스처가 떨어진다", () => {
    const outcome = { status: "checked" as const, issues: [], omittedIssues: 1 };
    expect(() => assertNoUnexpectedIssues("a.epub", outcome, [])).toThrow("a.epub");
  });

  it("없는 파일은 던진다", async () => {
    await expect(validateEpub(toolchain, join(folder, "none.epub"))).rejects.toThrow("ENOENT");
  });

  it("60초에 멈춘 JVM 을 강제로 끝내고 남기지 않는다", async () => {
    const path = join(folder, "stuck.epub");
    await writeEpub(path, "<p>본문</p>");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const settled = vi.fn<() => void>();
    const validation = validateEpub(toolchain, path).finally(settled);
    const jvm = await firstProcessOn(path);
    // 멈춰 세운 JVM 은 스스로 끝나지 않고 SIGTERM 에도 답하지 않는다.
    process.kill(jvm, "SIGSTOP");

    vi.advanceTimersByTime(59_999);
    expect(await processesOn(path)).toEqual([jvm]);
    expect(settled).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(await validation).toEqual({ status: "timed-out" });
    expect(await processesOn(path)).toEqual([]);
  });

  it.each([
    ["종료 코드가 이상함", "exit 3", "bad-exit"],
    ["신호로 죽음", "kill -9 $$", "bad-exit"],
    ["보고서가 없음", "exit 1", "bad-report"],
    ["JSON 이 아님", 'echo "{" > "$8"', "bad-report"],
    ["모양이 다름", 'echo "{}" > "$8"', "bad-report"],
    [
      "지나치게 큼",
      `(echo '${EMPTY_REPORT}'; head -c 32000000 /dev/zero | tr "\\0" " ") > "$8"`,
      "bad-report",
    ],
    ["오류로 끝났는데 이슈가 없음", `echo '${EMPTY_REPORT}' > "$8"; exit 1`, "bad-report"],
  ])("이슈가 아니라 실행 실패다: %s", async (name, script, reason) => {
    const epub = join(folder, `${name}.epub`);
    await writeEpub(epub, "<p>본문</p>");
    const outcome = await validateEpub(await fakeJava(`${name}.sh`, script), epub);
    expect(outcome).toEqual({ status: "failed-to-run", reason });
  });

  it("같은 빈 보고서도 작고 종료 코드가 맞으면 받는다", async () => {
    const epub = join(folder, "empty-report.epub");
    await writeEpub(epub, "<p>본문</p>");
    const java = await fakeJava("empty-report.sh", `echo '${EMPTY_REPORT}' > "$8"`);
    expect(await validateEpub(java, epub)).toMatchObject({ status: "checked", issues: [] });
  });

  it("임시 폴더를 남기지 않는다", async () => {
    const temporary = join(folder, "tmp");
    await mkdir(temporary);
    vi.stubEnv("TMPDIR", temporary);
    const epub = join(folder, "quick.epub");
    await writeEpub(epub, "<p>본문</p>");
    // 임시 폴더를 정말 여기에 만드는지도 본다.
    const java = await fakeJava("quick.sh", `ls "${temporary}" > "${folder}/seen"; exit 3`);
    await validateEpub(java, epub);
    expect(await readFile(join(folder, "seen"), "utf8")).toMatch(/^epub-validate-/u);
    expect(await readdir(temporary)).toEqual([]);
  });
});
