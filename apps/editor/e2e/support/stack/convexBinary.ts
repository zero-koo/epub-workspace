// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/**
 * 로컬 Convex 백엔드의 실행 파일. 버전과 sha256 을 고정하고 레포 안에만 깐다.
 *
 * 버전을 올릴 때는 https://github.com/convex/convex-backend/releases 에 적힌 sha256 으로 바꾼다.
 */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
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

/** `.gitignore` 의 `.convex/` 에 든다. CI 는 이 폴더를 캐시한다. */
const HOME = resolve(import.meta.dirname, "../../../.convex");
const NAME = "convex-local-backend";

/** 실행 파일의 경로를 준다. 없으면 받아 sha256 을 확인하고 푼다. */
export async function ensureConvexBinary(): Promise<string> {
  const folder = join(HOME, VERSION);
  const binary = join(folder, NAME);
  const isInstalled = await access(binary).then(
    () => true,
    () => false,
  );
  if (!isInstalled) {
    await install(folder);
  }
  return binary;
}

async function install(folder: string): Promise<void> {
  const platform = `${process.platform}-${process.arch}`;
  const archive = ARCHIVES.get(platform);
  if (archive === undefined) {
    throw new Error(`${platform} 용 Convex 백엔드를 고정해 두지 않았다`);
  }
  const response = await fetch(`${RELEASE}/${NAME}-${archive.target}.zip`);
  if (!response.ok) {
    throw new Error(`Convex 백엔드를 받지 못했다: ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== archive.sha256) {
    throw new Error(`Convex 백엔드의 sha256 이 고정한 값과 다르다: ${actual}`);
  }
  await mkdir(HOME, { recursive: true });
  const staging = await mkdtemp(join(HOME, "staging-"));
  try {
    await writeFile(join(staging, NAME), onlyEntry(bytes), { mode: 0o755 });
    // 도중에 멈춘 설치가 남지 않게 다 푼 뒤에 옮긴다.
    await rm(folder, { recursive: true, force: true });
    await rename(staging, folder);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/**
 * 압축한 항목이 하나뿐인 ZIP 을 푼다. Playwright 컨테이너에는 `unzip` 이 없다. sha256 을 고정했으므로 모양이 바뀌지
 * 않는다.
 */
function onlyEntry(zip: Buffer): Buffer {
  const headerBytes = 30;
  const start = headerBytes + zip.readUInt16LE(26) + zip.readUInt16LE(28);
  return inflateRawSync(zip.subarray(start));
}
