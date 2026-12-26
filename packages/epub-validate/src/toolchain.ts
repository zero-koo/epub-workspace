// biome-ignore-all lint/correctness/noNodejsModules: JVM 을 띄우는 Node 에서만 돈다
/**
 * epubcheck 와 그것을 돌릴 JRE. 컴퓨터에 깔린 자바는 쓰지 않는다.
 *
 * 버전을 올릴 때는 `archive` 를 배포처가 적은 sha256 으로 바꾸고 설치를 돌린다. 어긋난 `files` 의 새 값을 오류가 알려 준다.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import process from "node:process";
import { promisify } from "node:util";

interface Package {
  url: string;
  /** 받은 파일의 sha256. */
  archive: string;
  /** 압축을 풀면 나오는 폴더. */
  folder: string;
  /** 푼 파일 전체의 sha256(`hashFolder`). 돌리기 전마다 확인한다. */
  files: string;
}

const EPUBCHECK: Package = {
  url: "https://github.com/w3c/epubcheck/releases/download/v5.4.0/epubcheck-5.4.0.zip",
  archive: "33350c61038e71dfb3d45a76aed04bf5481e6d5500cb780f6e98db8bbd15a28c",
  folder: "epubcheck-5.4.0",
  files: "3a473a69a34a6c3ec75900262e0c35d7e3bf7e61594d7c9100e5786d42c8a268",
};

const jre = (platform: string, archive: string, files: string): Package => ({
  url: `https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jre_${platform}_hotspot_25.0.5.1_2.tar.gz`,
  archive,
  folder: "jdk-25.0.5.1+2-jre",
  files,
});

/** Temurin JRE 25.0.5.1+2. 키는 `process.platform` 과 `process.arch` 다. */
const JRES = new Map([
  [
    "linux-x64",
    jre(
      "x64_linux",
      "2edef9e4f81ec5ee426d023336d4cfbd7b4644e99884e7a73a6a867b70b17acf",
      "50a88d9a80ef31bd68037d92f9b4c9ce8b74acc991a3571fb9e7fcb073e3d708",
    ),
  ],
  [
    "linux-arm64",
    jre(
      "aarch64_linux",
      "c6161dcfb365024fbfbcda265343d562d6f821c78dd8e7aeaeaf294893f6ff8b",
      "ed0bb1fee4eef2dd441bf1a99d85ca2ef290903797a5362f3de88a6f13c1eb69",
    ),
  ],
  [
    "darwin-arm64",
    jre(
      "aarch64_mac",
      "70adbb3ce5cf924c8b60dd84272fdd5fba6d021014aa0c1f5cf66a198bd270c5",
      "fb4ea881c96637140db42d83339a5c0a7201d9e65070f37928f19a9f079a2512",
    ),
  ],
  [
    "darwin-x64",
    jre(
      "x64_mac",
      "fac7e81bba96b45cfc3381dbc8bbca6ffd129e3e30aed70493245b61dde7d639",
      "df16999c852d14e54086ba0597f61508689f0d20fafdcd87b8c2a866a6cc0075",
    ),
  ],
]);

const HOME = join(import.meta.dirname, "../.toolchain");

const INSTALL = "`pnpm --filter @epub/epub-validate toolchain` 을 돌린다. 레포 안에만 깔린다.";

declare const checked: unique symbol;

/** sha256 을 확인한 epubcheck 와 JRE. `openToolchain` 으로 얻는다. */
export interface Toolchain {
  readonly java: string;
  readonly jar: string;
  readonly [checked]: true;
}

/** 깔린 epubcheck 와 JRE 를 확인한다. 없거나 고정한 sha256 과 다르면 던진다. */
export async function openToolchain(home = HOME): Promise<Toolchain> {
  const runtime = jreForThisComputer();
  await Promise.all([EPUBCHECK, runtime].map((expected) => checkFiles(home, expected)));
  const javaHome = process.platform === "darwin" ? "Contents/Home" : "";
  return {
    java: join(home, runtime.folder, javaHome, "bin/java"),
    jar: join(home, EPUBCHECK.folder, "epubcheck.jar"),
  } as Toolchain;
}

/** 공식 배포처에서 받아 sha256 을 확인하고 푼다. 이미 맞게 깔려 있으면 아무것도 받지 않는다. */
export async function installToolchain(home = HOME): Promise<void> {
  const isInstalled = await openToolchain(home).then(
    () => true,
    () => false,
  );
  if (isInstalled) {
    return;
  }
  await mkdir(dirname(home), { recursive: true });
  const staging = await mkdtemp(`${home}-`);
  try {
    await Promise.all([EPUBCHECK, jreForThisComputer()].map((wanted) => unpack(wanted, staging)));
    await openToolchain(staging);
    await rm(home, { recursive: true, force: true });
    await rename(staging, home).catch(async (error: unknown) => {
      // 동시에 돈 다른 설치가 먼저 끝냈으면 그것을 쓴다.
      await openToolchain(home).catch(() => Promise.reject(error));
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

function jreForThisComputer(): Package {
  const platform = `${process.platform}-${process.arch}`;
  const found = JRES.get(platform);
  if (found === undefined) {
    throw new Error(
      `${platform} 용 JRE 를 고정해 두지 않았다. 있는 것: ${[...JRES.keys()].join(", ")}`,
    );
  }
  return found;
}

async function checkFiles(home: string, { folder, files }: Package) {
  const actual = await hashFolder(join(home, folder)).catch((cause: unknown) => {
    throw new Error(`${folder} 가 없다. ${INSTALL}`, { cause });
  });
  if (actual !== files) {
    throw new Error(`${folder} 의 sha256 이 고정한 값과 다르다: ${actual}. ${INSTALL}`);
  }
}

async function unpack({ url, archive, folder }: Package, into: string) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url} 을 받지 못했다: ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const actual = sha256(bytes);
  if (actual !== archive) {
    throw new Error(`${url} 의 sha256 이 고정한 값과 다르다: ${actual}`);
  }
  const file = join(into, `${folder}.archive`);
  await writeFile(file, bytes);
  const run = promisify(execFile);
  await (url.endsWith(".zip")
    ? run("unzip", ["-q", file, "-d", into])
    : run("tar", ["-xzf", file, "-C", into]));
  await rm(file);
}

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

/** 폴더에 든 모든 파일의 경로와 내용의 sha256. 파일이 늘거나 줄어도 달라진다. */
async function hashFolder(folder: string): Promise<string> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const lines = await Promise.all(
    entries
      .filter((entry) => !entry.isDirectory())
      .map(async (entry) => {
        const path = join(entry.parentPath, entry.name);
        const content = entry.isSymbolicLink()
          ? `link ${await readlink(path)}`
          : sha256(await readFile(path));
        return `${relative(folder, path)} ${content}\n`;
      }),
  );
  return sha256(lines.toSorted((a, b) => (a < b ? -1 : 1)).join(""));
}
