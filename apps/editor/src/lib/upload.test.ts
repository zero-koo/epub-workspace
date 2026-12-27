// @vitest-environment jsdom
// biome-ignore-all lint/correctness/noNodejsModules: 받는 쪽을 Node 의 서버로 띄운다
import { once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { afterEach, expect, it, vi } from "vitest";
import { uploadFile } from "./upload.js";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "PUT",
  "access-control-allow-headers": "*",
};

let server: Server | undefined;

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
});

/** 진짜 요청을 받는 저장소. 다른 출처라 브라우저가 먼저 묻는 것(`OPTIONS`)에도 답한다. */
async function storage(onPut: RequestListener): Promise<string> {
  server = createServer((request, response) => {
    if (request.method === "OPTIONS") {
      response.writeHead(204, CORS).end();
    } else {
      onPut(request, response);
    }
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

it("파일을 PUT 으로 보내고 올린 만큼 알린다", async () => {
  const received: string[] = [];
  const url = await storage(async (request, response) => {
    received.push(request.method ?? "", await text(request));
    response.writeHead(200, CORS).end();
  });
  const onProgress = vi.fn();

  await uploadFile(url, new Blob(["그림"]), { onProgress });

  expect(received).toEqual(["PUT", "그림"]);
  expect(onProgress).toHaveBeenLastCalledWith(1);
});

it("저장소가 거절하면 refused", async () => {
  const url = await storage((_, response) => response.writeHead(403, CORS).end());

  await expect(uploadFile(url, new Blob(["그림"]))).rejects.toMatchObject({ reason: "refused" });
});

it("답이 오지 않고 끊기면 offline 이고, 오류에 주소가 없다", async () => {
  vi.spyOn(console, "error").mockReturnValue();
  const url = await storage((request) => request.socket.destroy());

  const error: unknown = await uploadFile(url, new Blob(["그림"])).catch((caught) => caught);

  expect(error).toMatchObject({ reason: "offline" });
  expect(String(error)).not.toContain(url);
});

it("올리는 중에 그만두면 aborted 이고, 이미 그만둔 것은 보내지 않는다", async () => {
  const controller = new AbortController();
  const onPut = vi.fn(() => controller.abort());
  const url = await storage(onPut);
  const { signal } = controller;

  await expect(uploadFile(url, new Blob(["그림"]), { signal })).rejects.toMatchObject({
    reason: "aborted",
  });
  await expect(uploadFile(url, new Blob(["그림"]), { signal })).rejects.toMatchObject({
    reason: "aborted",
  });
  expect(onPut).toHaveBeenCalledOnce();
});
