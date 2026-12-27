// biome-ignore-all lint/correctness/noNodejsModules: Sandbox 안의 Node 에서 돈다
/**
 * 작업자가 포트로 보내는 파일 하나를 받아 적고 끝난다. 인자는 토큰, 적을 곳, 포트다.
 *
 * 받은 바이트 수로 답한다. 도중에 끊긴 것을 다 받은 것으로 여기지 않게 보낸 쪽이 견준다.
 */

import { createWriteStream } from "node:fs";
import { createServer } from "node:http";
import process from "node:process";
import { pipeline } from "node:stream/promises";

const [token = "", path = "", port = ""] = process.argv.slice(2);

createServer(async (request, response) => {
  if (token === "" || request.headers["x-upload-token"] !== token) {
    response.writeHead(403).end();
    return;
  }
  const file = createWriteStream(path);
  await pipeline(request, file);
  response.end(String(file.bytesWritten), () => process.exit());
}).listen(Number(port), () => process.stdout.write("ready\n"));
