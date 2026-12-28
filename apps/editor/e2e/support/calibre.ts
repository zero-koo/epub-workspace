/**
 * Calibre 의 `ebook-convert`(docs/REQUIREMENTS.md §8 「깨끗이 열림」). 리눅스에서만 돈다. CI 의 컨테이너에는 `xz-utils` 와
 * `tzdata` 를 더 깐다.
 *
 * 버전을 올릴 때는 https://calibre-ebook.com/signatures/ 의 sha512 로 받은 파일을 확인하고, 그 파일의 sha256 으로 바꾼다.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { isolatedEnv } from "./stack/childProcess.js";

const VERSION = "9.21.0";

/** 키는 `process.arch` 다. */
const ARCHIVES = new Map([
  [
    "x64",
    {
      target: "x86_64",
      sha256: "170e9d92f522a9fa0f9d4f66598d0431ebf5fed81c4874131117d132f2d470de",
    },
  ],
  [
    "arm64",
    {
      target: "arm64",
      sha256: "903d7b97ae6eadb3a052139f12aac5747a2f20a28a0cf5a4c1eb106a1a46c4ba",
    },
  ],
]);

/** 받은 압축본. 레포에 넣지 않고 CI 는 이 폴더를 캐시한다. */
const DOWNLOADS = resolve(import.meta.dirname, "../../.calibre");

const run = promisify(execFile);

/** 책을 Calibre 로 열어 글만 뽑는다. 열지 못하면 던진다. */
export async function textInCalibre(epub: Uint8Array): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "calibre-"));
  try {
    await run("tar", ["-xJf", await downloadedArchive(), "-C", dir]);
    const [book, text] = [join(dir, "book.epub"), join(dir, "book.txt")];
    await writeFile(book, epub);
    await run(join(dir, "ebook-convert"), [book, text], { env: isolatedEnv(dir) });
    return await readFile(text, "utf8");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** 한 번만 받고, 쓰기 전마다 sha256 을 확인한다. */
async function downloadedArchive(): Promise<string> {
  const archive = ARCHIVES.get(process.arch);
  if (archive === undefined) {
    throw new Error(`${process.arch} 용 Calibre 를 고정해 두지 않았다`);
  }
  const name = `calibre-${VERSION}-${archive.target}.txz`;
  const saved = join(DOWNLOADS, name);
  const kept = await readFile(saved).catch(() => null);
  if (kept !== null && sha256(kept) === archive.sha256) {
    return saved;
  }
  const response = await fetch(`https://download.calibre-ebook.com/${VERSION}/${name}`);
  if (!response.ok) {
    throw new Error(`Calibre 를 받지 못했다: ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha256(bytes) !== archive.sha256) {
    throw new Error(`Calibre 의 sha256 이 고정한 값과 다르다: ${sha256(bytes)}`);
  }
  await mkdir(DOWNLOADS, { recursive: true });
  await writeFile(saved, bytes);
  return saved;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
