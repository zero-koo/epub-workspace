// biome-ignore-all lint/correctness/noNodejsModules: 개발자 컴퓨터와 CI 의 Node 에서 돈다
/**
 * 빌드한 편집기를 Vercel 처럼 준다: node scripts/serve.ts <포트>
 *
 * 있는 파일을 먼저 주고, 없으면 루트의 vercel.ts 에 적은 `rewrites` 를 따른다. 헤더도 거기서 읽는다.
 */

import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import process from "node:process";
// biome-ignore lint/correctness/useImportExtensions: Node 가 이 파일을 바로 돌린다. Node 는 `.js` 를 `.ts` 로 바꿔 찾지 않는다
import { config } from "../../../vercel.ts";

const FILES = resolve(import.meta.dirname, "../../..", config.outputDirectory ?? "");
const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".woff2": "font/woff2",
};

const port = Number(process.argv[2]);

const matches = (source: string, path: string) => new RegExp(`^${source}$`, "u").test(path);

const read = async (path: string) => {
  const file = resolve(FILES, `.${path}`);
  return file.startsWith(FILES + sep) ? await readFile(file).catch(() => null) : null;
};

async function answer(path: string) {
  const body = await read(path);
  if (body !== null) {
    return { path, body };
  }
  const rewrite = config.rewrites?.find((rule) => "source" in rule && matches(rule.source, path));
  const target = rewrite !== undefined && "destination" in rewrite ? rewrite.destination : null;
  return target === null ? null : { path: target, body: await read(target) };
}

const server = createServer((request, response) => {
  const { pathname } = new URL(request.url ?? "/", "http://localhost");
  void answer(decodeURIComponent(pathname)).then((found) => {
    for (const rule of config.headers ?? []) {
      if ("source" in rule && matches(rule.source, pathname)) {
        for (const { key, value } of rule.headers) {
          response.setHeader(key, value);
        }
      }
    }
    if (found === null || found.body === null) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader("content-type", TYPES[extname(found.path)] ?? "application/octet-stream");
    response.end(found.body);
  });
});

server.listen(port);
