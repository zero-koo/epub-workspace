/**
 * 로컬 Convex 백엔드의 실행 파일. 버전과 sha256 을 고정한다.
 *
 * 버전을 올릴 때는 https://github.com/convex/convex-backend/releases 에 적힌 sha256 으로 바꾼다.
 */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";
import { inflateRawSync } from "node:zlib";

const VERSION = "precompiled-2026-12-21-26984c6";
const RELEASE = `https://github.com/convex/convex-backend/releases/download/${VERSION}`;

/** 키는 `process.platform` 과 `process.arch` 다. */
const ARCHIVES = new Map([
  [
    "darwin-arm64",
    {
      target: "aarch64-apple-darwin",
      sha256: "8cd3d17bde397cea7fdd1e44e9ddba552c361b54491cdbd87f546044a6009f0a",
    },
  ],
  [
    "darwin-x64",
    {
      target: "x86_64-apple-darwin",
      sha256: "4935aa60628ed4dbb14456b1921f56589eb70adfe1e8c332c92ad74e27c52caf",
    },
  ],
  [
    "linux-arm64",
    {
      target: "aarch64-unknown-linux-gnu",
      sha256: "bb228c5c4645cc82b5ef0a59edb7ff3fd3649f23c8cbf0d18a27093f2bbd6b24",
    },
  ],
  [
    "linux-x64",
    {
      target: "x86_64-unknown-linux-gnu",
      sha256: "8020335d94d53b349d02deacf1e1e40e8789609f8daf8454822f5e5cfd61773e",
    },
  ],
]);

/** 받은 압축본. `.gitignore` 의 `.convex/` 에 든다. CI 는 이 폴더를 캐시한다. */
const DOWNLOADS = resolve(import.meta.dirname, "../../../.convex/downloads");
const NAME = "convex-local-backend";

/** 실행 파일을 `dir` 에 풀고 경로를 준다. 압축본은 한 번만 받고, 풀기 전마다 sha256 을 확인한다. */
export async function unpackConvexBinary(dir: string): Promise<string> {
  const platform = `${process.platform}-${process.arch}`;
  const archive = ARCHIVES.get(platform);
  if (archive === undefined) {
    throw new Error(`${platform} 용 Convex 백엔드를 고정해 두지 않았다`);
  }
  const saved = join(DOWNLOADS, `${archive.sha256}.zip`);
  let zip = await readFile(saved).catch(() => null);
  if (zip === null || sha256(zip) !== archive.sha256) {
    zip = await download(`${RELEASE}/${NAME}-${archive.target}.zip`);
    if (sha256(zip) !== archive.sha256) {
      throw new Error(`Convex 백엔드의 sha256 이 고정한 값과 다르다: ${sha256(zip)}`);
    }
    await mkdir(DOWNLOADS, { recursive: true });
    await writeFile(saved, zip);
  }
  const binary = join(dir, NAME);
  await writeFile(binary, onlyEntry(zip), { mode: 0o755 });
  return binary;
}

const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Convex 백엔드를 받지 못했다: ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/** 압축한 항목이 하나뿐인 ZIP 을 `unzip` 없이 푼다. sha256 을 고정했으므로 모양이 바뀌지 않는다. */
function onlyEntry(zip: Buffer): Buffer {
  const headerBytes = 30;
  const start = headerBytes + zip.readUInt16LE(26) + zip.readUInt16LE(28);
  return inflateRawSync(zip.subarray(start));
}
