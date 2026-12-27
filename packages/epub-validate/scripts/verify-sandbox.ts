// biome-ignore-all lint/correctness/noNodejsModules: 개발자 컴퓨터의 Node 에서 돈다
// biome-ignore-all lint/suspicious/noConsole: 결과를 터미널에 적는 것이 하는 일이다
/**
 * 실제 Vercel Sandbox 가 설계대로 움직이는지 확인한다(ADR-0025). 어긋나면 실패로 끝난다.
 *
 *   pnpm verify-sandbox <스냅샷 id> <.epub>...
 *
 * 1. 파일마다 로컬 러너와 같은 결과를 주는지 본다.
 * 2. 첫 파일을 검증하는 JVM 옆에서 환경 변수와 네트워크를 보고, JVM 을 멈춰 세워 60초에 끝나는지 본다.
 * 3. 없는 스냅샷이 실행 실패인지, 켜진 Sandbox 가 남지 않았는지 본다.
 *
 * Sandbox 는 `VERCEL_OIDC_TOKEN` 의 프로젝트에 만든다. 같은 프로젝트에서 다른 검증이 돌고 있으면 쓰지 않는다. 그것도 남은
 * 것으로 센다. 파일은 이 컴퓨터에서 올리므로 걸린 시간은 운영의 것이 아니다.
 */

import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { createReadStream } from "node:fs";
import { basename } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { Sandbox } from "@vercel/sandbox";
import { validateInSandbox } from "../src/sandbox.js";
import { openToolchain } from "../src/toolchain.js";
import { validateEpub } from "../src/validate.js";

const FIND_TRIES = 60;

const OUTSIDE = ["https://example.com", "http://example.com", "http://1.1.1.1"];
const SECRET_NAME = /TOKEN|SECRET|VERCEL|BLOB|CONVEX/u;

/** JVM 을 멈춰 세운 채로 모든 프로세스의 환경 변수 이름과 밖으로 나가 본 결과를 적는다. */
const PROBE = `
until pid=$(pgrep -x java); do sleep 0.05; done
kill -STOP $pid && echo frozen
sudo sh -c 'cat /proc/[0-9]*/environ' 2>/dev/null | tr '\\0' '\\n' | cut -d= -f1 | sort -u | sed 's/^/env /'
sudo cat /proc/$pid/environ | tr '\\0' '\\n' | cut -d= -f1 | sed 's/^/java-env /'
for url in ${OUTSIDE.join(" ")}; do
  curl --silent --output /dev/null --max-time 5 $url
  echo "curl $? $url"
done
`;
/** curl 이 주소를 못 찾음, 연결 못 함, 시간 초과, TLS 실패, 답이 없음, 끊김으로 끝난 코드. */
const BLOCKED = new Set(["6", "7", "28", "35", "52", "56"]);

const [snapshotId = "", ...files] = process.argv.slice(2);
const [first] = files;
ok(snapshotId && first, "스냅샷 id 와 .epub 을 준다");

const stops: Promise<unknown>[] = [];
const validate = (file: string, id = snapshotId) =>
  validateInSandbox(createReadStream(file), {
    snapshotId: id,
    waitUntil: (work) => {
      stops.push(work);
    },
  });

async function runningSandboxes(): Promise<string[]> {
  const names: string[] = [];
  for await (const { name, status } of await Sandbox.list({ limit: 50 })) {
    if (status === "running" || status === "pending") {
      names.push(name);
    }
  }
  return names;
}

async function findRunning(tries = FIND_TRIES): Promise<Sandbox> {
  const [name] = await runningSandboxes();
  if (name !== undefined) {
    return Sandbox.get({ name });
  }
  ok(tries > 0, "켜진 Sandbox 를 찾지 못했다");
  await sleep(100);
  return findRunning(tries - 1);
}

async function checkFrozenJvm(file: string) {
  const start = performance.now();
  const validation = validate(file);
  const sandbox = await findRunning();
  const probe = await sandbox.currentSession().runCommand("bash", ["-c", PROBE]);
  const seen = (await probe.stdout()).trim().split("\n");
  console.log(seen.join("\n"));
  ok(seen.includes("frozen"), "JVM 을 멈춰 세우지 못했다");
  deepStrictEqual(
    seen.filter((line) => line.startsWith("java-env")),
    ["java-env LC_ALL"],
  );
  deepStrictEqual(
    seen.filter((line) => SECRET_NAME.test(line)),
    [],
  );
  const curls = seen.filter((line) => line.startsWith("curl "));
  strictEqual(curls.length, OUTSIDE.length);
  ok(curls.every((line) => BLOCKED.has(line.split(" ")[1] ?? "")));
  deepStrictEqual(await validation, { status: "timed-out" });
  console.log(`멈춘 JVM: ${seconds(start)}초에 시간 초과`);
}

const seconds = (start: number) => ((performance.now() - start) / 1000).toFixed(1);

deepStrictEqual(await runningSandboxes(), [], "이미 켜진 Sandbox 가 있다");
await checkFrozenJvm(first);

const toolchain = await openToolchain();
await Promise.all(
  files.map(async (file) => {
    const start = performance.now();
    const outcome = await validate(file);
    const elapsed = seconds(start);
    deepStrictEqual(outcome, await validateEpub(toolchain, file));
    ok(outcome.status === "checked", outcome.status);
    const codes = outcome.issues.map(({ severity, code }) => `${severity} ${code}`);
    console.log(`${basename(file)}: ${elapsed}초, 로컬과 같음, [${codes.join(", ")}]`);
  }),
);

const missing = await validate(first, "snap_doesnotexist");
console.log("없는 스냅샷:", missing);
ok(missing.status === "failed-to-run" && missing.reason === "no-sandbox");

await Promise.all(stops);
deepStrictEqual(await runningSandboxes(), [], "Sandbox 가 남았다");
console.log("켜진 Sandbox 가 없다");
