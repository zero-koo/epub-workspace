import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { findLicenseProblems } from "../src/licenses.js";

const REAL = join(import.meta.dirname, "../real");
const BOOK = "gutenberg-en-short.epub";

/** `real/` 을 옮긴 폴더에서 `change` 를 한 뒤 찾은 문제. */
async function problemsAfter(change: (folder: string) => Promise<void>): Promise<string[]> {
  const folder = await mkdtemp(join(tmpdir(), "licenses-"));
  try {
    await cp(REAL, folder, { recursive: true });
    await change(folder);
    return await findLicenseProblems(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

it("커밋된 실물 픽스처와 라이선스 목록이 맞는다", async () => {
  expect(await findLicenseProblems(REAL)).toEqual([]);
});

it.each<[string, (folder: string) => Promise<void>, string[]]>([
  [
    "목록에 없는 책",
    async (folder) => await cp(join(folder, BOOK), join(folder, "new.EPUB")),
    ["new.EPUB: 라이선스 목록에 없다"],
  ],
  [
    "하위 폴더에 든 책",
    async (folder) => await cp(join(folder, BOOK), join(folder, "more/new.epub")),
    ["more/new.epub: 라이선스 목록에 없다"],
  ],
  [
    "없는 파일을 가리키는 항목",
    async (folder) => await rm(join(folder, BOOK)),
    [`${BOOK}: 파일이 없다`],
  ],
  [
    "바뀐 책",
    async (folder) => await writeFile(join(folder, BOOK), "다른 책"),
    [`${BOOK}: 내용이 목록의 sha256 과 다르다`],
  ],
])("%s 을 찾는다", async (_, change, problems) => {
  expect(await problemsAfter(change)).toEqual(problems);
});

it("칸이 비었거나 두 번 적은 항목을 찾는다", async () => {
  const entry = {
    filename: "a.epub",
    source_url: "https://example.com",
    license_spdx: "CC0-1.0",
    attribution: "지은이",
    sha256: "0",
  };
  const list = [entry, entry, { ...entry, attribution: " " }];
  const problems = await problemsAfter(async (folder) => {
    await rm(folder, { recursive: true });
    await cp(REAL, folder, { recursive: true, filter: (path) => !path.endsWith(".epub") });
    await writeFile(join(folder, "LICENSES.json"), JSON.stringify(list));
  });
  expect(problems).toEqual([
    "3번째 항목에 빈 칸이 있다(filename, source_url, license_spdx, attribution, sha256)",
    "a.epub: 두 번 적혀 있다",
    "a.epub: 파일이 없다",
    "a.epub: 파일이 없다",
  ]);
});
