// biome-ignore-all lint/correctness/noNodejsModules: CI 의 스크립트와 테스트에서만 쓴다
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const LIST = "LICENSES.json";

/** 항목마다 빠짐없이 적는 칸. 나머지(`public_domain`, `conditions`, `modifications`)는 사람이 읽는다. */
const FIELDS = ["filename", "source_url", "license_spdx", "attribution", "sha256"] as const;

type License = Record<(typeof FIELDS)[number], string>;

function isLicense(item: unknown): item is License {
  const fields = new Map(Object.entries(item ?? {}));
  return FIELDS.every((name) => {
    const value: unknown = fields.get(name);
    return typeof value === "string" && value.trim() !== "";
  });
}

/** `folder` 와 그 하위 폴더에 든 `.epub` 의 상대 경로. */
export const epubsIn = async (folder: string): Promise<string[]> =>
  (await readdir(folder, { recursive: true }))
    .filter((path) => path.toLowerCase().endsWith(".epub"))
    .toSorted();

/** `folder` 의 `.epub` 과 `LICENSES.json` 이 어긋난 곳. 맞으면 비어 있다. */
export async function findLicenseProblems(folder: string): Promise<string[]> {
  const list: unknown = JSON.parse(await readFile(join(folder, LIST), "utf8"));
  if (!Array.isArray(list)) {
    return [`${LIST} 가 배열이 아니다`];
  }
  const licenses = list.filter(isLicense);
  const names = licenses.map(({ filename }) => filename);
  const files = await epubsIn(folder);
  const changed = await Promise.all(
    licenses
      .filter(({ filename }) => files.includes(filename))
      .map(async ({ filename, sha256 }) => {
        const bytes = await readFile(join(folder, filename));
        return createHash("sha256").update(bytes).digest("hex") === sha256 ? [] : [filename];
      }),
  );
  return [
    ...list.flatMap((item, at) =>
      isLicense(item) ? [] : [`${at + 1}번째 항목에 빈 칸이 있다(${FIELDS.join(", ")})`],
    ),
    ...names
      .filter((name, at) => names.indexOf(name) !== at)
      .map((name) => `${name}: 두 번 적혀 있다`),
    ...files.filter((file) => !names.includes(file)).map((file) => `${file}: 라이선스 목록에 없다`),
    ...names.filter((name) => !files.includes(name)).map((name) => `${name}: 파일이 없다`),
    ...changed.flat().map((name) => `${name}: 내용이 목록의 sha256 과 다르다`),
  ];
}
