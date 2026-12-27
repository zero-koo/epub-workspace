// biome-ignore-all lint/correctness/noNodejsModules: 개발자 컴퓨터의 Node 에서 돈다
/** 검증용 Sandbox 가 시작할 스냅샷을 만든다. 고정한 JRE, epubcheck, 이 패키지의 러너가 든다(ADR-0025). */

import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { Sandbox } from "@vercel/sandbox";
import { MACHINE, RUNNER } from "./sandbox.js";

/** 받고, 확인하고, 스냅샷을 뜨는 데 드는 시간보다 넉넉하다. */
const TIMEOUT_MS = 300_000;

const SOURCES = ["inside/check", "inside/receive", "report", "toolchain", "validate"];

const runnerFiles = async () => [
  { path: `${RUNNER}/package.json`, content: '{"type":"module"}' },
  ...(await Promise.all(
    SOURCES.map(async (name) => ({
      path: `${RUNNER}/src/${name}.js`,
      content: stripTypeScriptTypes(
        await readFile(join(import.meta.dirname, `${name}.ts`), "utf8"),
      ),
    })),
  )),
];

/** 만료 없는 스냅샷을 만들어 id 를 준다. 받은 것의 sha256 이 고정한 값과 다르면 만들지 않고 던진다. */
export async function createSnapshot(): Promise<string> {
  const files = await runnerFiles();
  const sandbox = await Sandbox.create({ ...MACHINE, timeout: TIMEOUT_MS });
  try {
    await sandbox.writeFiles(files);
    const install = await sandbox.runCommand("node", [
      "--eval",
      `import("${RUNNER}/src/toolchain.js").then((toolchain) => toolchain.installToolchain())`,
    ]);
    if (install.exitCode !== 0) {
      throw new Error(`epubcheck 와 JRE 를 깔지 못했다.\n${await install.stderr()}`);
    }
    const { snapshotId } = await sandbox.snapshot({ expiration: 0 });
    return snapshotId;
  } catch (error) {
    // 스냅샷을 뜨면 Sandbox 가 저절로 멈춘다. 실패했을 때만 여기서 멈추고, 멈추지 못해도 원래 오류를 알린다.
    await sandbox.stop().catch(() => undefined);
    throw error;
  }
}
