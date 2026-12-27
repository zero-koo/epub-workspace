// biome-ignore-all lint/correctness/noNodejsModules: Node 에서 따로 도는 프로세스다
/**
 * 배포하는 것과 같은 묶음으로 띄운 작업자(ADR-0021). `worker.ts` 가 프로세스로 띄운다.
 *
 * Vercel 의 자격 증명이 없어 epubcheck 의 Sandbox 를 만들지 못한다. 내보내기의 검증은 `failed-to-run` 으로 끝난다.
 */

import { createServer } from "node:http";
import { join } from "node:path";
import process from "node:process";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
// biome-ignore lint/correctness/useImportExtensions: Node 가 이 파일을 바로 돌린다. Node 는 `.js` 를 `.ts` 로 바꿔 찾지 않는다
import { listenLocally } from "./listen.ts";

interface Bundler {
  bundle: (options: { outDir: string }) => Promise<void>;
}
interface Worker {
  default: { fetch: (request: Request) => Promise<Response> };
}

// 다른 패키지의 소스라 정적으로 부르면 타입 검사가 이 프로젝트의 파일로 센다.
const BUNDLER = new URL("../../../../worker/scripts/lib/bundle.ts", import.meta.url);

const outDir = join(process.cwd(), "worker");
const { bundle } = (await import(BUNDLER.href)) as Bundler;
await bundle({ outDir });
const { default: worker } = (await import(
  pathToFileURL(join(outDir, "functions/worker.func/index.mjs")).href
)) as Worker;

const server = createServer(async (request, response) => {
  const body = new Uint8Array(await buffer(request));
  const answer = await worker.fetch(
    new Request(new URL(request.url ?? "/", "http://127.0.0.1"), {
      method: request.method ?? "GET",
      headers: { authorization: request.headers.authorization ?? "" },
      ...(request.method === "POST" && { body }),
    }),
  );
  response.writeHead(answer.status);
  Readable.from(answer.body ?? []).pipe(response);
});
const { origin } = await listenLocally(server);
process.send?.(origin);
