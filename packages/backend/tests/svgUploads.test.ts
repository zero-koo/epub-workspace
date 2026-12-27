/** 편집기에서 올린 SVG 를 작업자에게 맡겨 정화본만 에셋으로 만드는 흐름(docs/ARCHITECTURE.md §8.1). */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api.js";
import type { Id } from "../convex/_generated/dataModel.js";
import { twoAuthors } from "./fixtures.js";
import { memoryBlob } from "./memoryBlob.js";
import { bytesOf, gif, png } from "./sampleFiles.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 27);
const QUOTA = 5_000_000_000;
const SECRET = "worker-secret";

const malicious = bytesOf(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
);
const clean = bytesOf(
  '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>',
);

interface Links {
  sourceUrl: string;
  uploadUrl: string;
}
type Reply = (links: Links, nth: number) => number | Promise<number>;

let logged: string[];

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.stubEnv("WORKER_URL", "https://worker.example/");
  vi.stubEnv("WORKER_SECRET", SECRET);
  logged = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => {
    logged.push(line);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setUp() {
  const blob = memoryBlob();
  const { t, author } = await twoAuthors({ "../convex/blobStore.ts": async () => blob.module });
  const projectId = await author.as.mutation(api.projects.create, {
    title: "새 책",
    language: "ko",
  });

  const upload = async (contentType: string, bytes: Uint8Array) => {
    const [reserved] = await author.as.action(api.assets.requestUploads, {
      projectId,
      uploads: [{ kind: "image", contentType, byteSize: bytes.length }],
    });
    blob.upload(reserved!.uploadUrl, bytes);
    return reserved!.fileId;
  };
  const register = async (...fileIds: Id<"files">[]) =>
    await author.as.action(api.assets.register, { projectId, fileIds });

  /** 원본을 읽고 정화본을 올린 뒤 204 로 답한다. */
  const sanitize: Reply = ({ sourceUrl, uploadUrl }) => {
    blob.download(sourceUrl);
    blob.upload(uploadUrl, clean);
    return 204;
  };
  const sent: { request: Request; links: Links }[] = [];
  let running = 0;
  const load = { most: 0 };
  const worker = (reply: Reply = sanitize) => {
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const request = new Request(url, init);
      const links = (await request.clone().json()) as Links;
      sent.push({ request, links });
      running += 1;
      load.most = Math.max(load.most, running);
      try {
        return new Response(null, { status: await reply(links, sent.length) });
      } finally {
        running -= 1;
      }
    });
  };
  worker();

  const rows = async <Table extends "assets" | "files">(table: Table) =>
    await t.run(async ({ db }) => await db.query(table).take(200));
  const states = async () => (await rows("files")).map(({ state }) => state.kind);
  const usage = async () =>
    (await t.run(async ({ db }) => await db.query("ownerUsage").take(1)))[0]?.fileBytes ?? 0;
  /** 지울 때가 된 파일을 모두 지운다. */
  const cleanUp = async () => {
    vi.setSystemTime(Date.now() + 2 * HOUR);
    await t.mutation(internal.cleanup.files.run, {});
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(1));
  };

  return {
    ...{ t, author, blob, projectId, upload, register, sanitize, sent, load, worker },
    ...{ rows, states, usage, cleanUp },
  };
}

describe("정화", () => {
  it("정화본만 에셋이 되고 원본은 지워진다. 원본의 주소는 작업자에게만 간다", async () => {
    const { author, blob, upload, register, sent, rows, usage, cleanUp } = await setUp();
    const original = await upload("image/svg+xml", malicious);

    const answer = await register(original);

    expect(answer).toEqual([{ assetId: expect.any(String) }]);
    const [asset] = await rows("assets");
    expect(asset).toMatchObject({
      kind: "image",
      contentType: "image/svg+xml",
      uploadFileId: original,
      orphanedAt: expect.closeTo(NOW, -3),
    });
    expect(asset?.fileId).not.toBe(original);
    const urls = await author.as.action(api.assets.getUrls, { assetIds: [asset!._id] });
    expect(urls.map(blob.download)).toEqual([clean]);
    expect(sent.map(({ links }) => blob.download(links.sourceUrl))).toEqual([malicious]);
    expect(await usage()).toBe(malicious.length + clean.length);

    await cleanUp();
    expect([...blob.files.values()].map(({ bytes }) => bytes)).toEqual([clean]);
    expect((await rows("files")).map(({ _id }) => _id)).toEqual([asset?.fileId]);
    expect(await usage()).toBe(clean.length);
  });

  it("공유 비밀을 붙여 정화 주소로 보내고, 리다이렉트를 따라가지 않으며, 주소는 오래 듣지 않는다", async () => {
    const { blob, upload, register, sent } = await setUp();
    await register(await upload("image/svg+xml", malicious));

    const [{ request, links }] = sent as [(typeof sent)[0]];
    expect(request.url).toBe("https://worker.example/svg/sanitize");
    expect(request.method).toBe("POST");
    expect(request.headers.get("authorization")).toBe(`Bearer ${SECRET}`);
    expect(request.redirect).toBe("manual");
    vi.setSystemTime(NOW + 10 * MINUTE);
    expect(() => blob.download(links.sourceUrl)).toThrow();
  });

  it("이미 정화한 것처럼 시작하는 SVG 도 작업자에게 보낸다", async () => {
    const { upload, register, sent } = await setUp();
    await register(await upload("image/svg+xml", clean));
    expect(sent).toHaveLength(1);
  });

  it("다른 이미지만 있으면 작업자를 부르지 않는다", async () => {
    const { upload, register, sent } = await setUp();
    expect(await register(await upload("image/png", png))).toEqual([
      { assetId: expect.any(String) },
    ]);
    expect(sent).toEqual([]);
  });
});

it("SVG 와 다른 이미지를 섞은 50개를 받은 순서대로 등록하고, SVG 하나가 실패해도 나머지는 된다", async () => {
  const { upload, register, sanitize, load, worker, rows } = await setUp();
  worker(async (links, nth) => {
    await Promise.resolve();
    return nth === 3 ? 422 : await sanitize(links, nth);
  });
  const fileIds: Id<"files">[] = [];
  for (let at = 0; at < 50; at += 1) {
    const isSvg = at % 5 === 0;
    // biome-ignore lint/performance/noAwaitInLoops: 함께 예약하면 사용량을 적는 한 행에서 부딪힌다
    fileIds.push(await upload(isSvg ? "image/svg+xml" : "image/png", isSvg ? malicious : png));
  }

  const results = await register(...fileIds);

  const uploadOf = new Map(
    (await rows("assets")).map(({ _id, uploadFileId }) => [_id, uploadFileId]),
  );
  expect(
    results.map((result) => ("assetId" in result ? uploadOf.get(result.assetId) : result.error)),
  ).toEqual(fileIds.map((fileId, at) => (at === 10 ? "svg-rejected" : fileId)));
  // 함께 보내면 뒤의 것이 앞의 것을 기다리다 30초를 넘긴다.
  expect(load.most).toBe(1);
});

describe("실패", () => {
  it.each<[string, Reply, string]>([
    ["작업자가 정화할 수 없다고 하면", () => 422, "svg-rejected"],
    ["작업자가 Blob 과 주고받지 못하면", () => 502, "svg-sanitize-failed"],
    ["비밀이 다르면", () => 401, "svg-sanitize-failed"],
    ["연결이 끊기면", () => Promise.reject(new Error("끊겼다")), "svg-sanitize-failed"],
    ["정화했다고 하고 올리지 않으면", () => 204, "svg-sanitize-failed"],
  ])("%s 두 파일을 모두 지우고 이유를 준다", async (_, reply, error) => {
    const { upload, register, worker, rows, states, usage, cleanUp, blob } = await setUp();
    worker(reply);

    expect(await register(await upload("image/svg+xml", malicious))).toEqual([{ error }]);

    expect(await states()).toEqual(["deleting", "deleting"]);
    expect(await rows("assets")).toEqual([]);
    await cleanUp();
    expect(blob.files.size).toBe(0);
    expect(await rows("files")).toEqual([]);
    expect(await usage()).toBe(0);
  });

  it("작업자가 정화하지 않은 것을 올리면 거절하고 두 파일을 지운다", async () => {
    const { blob, upload, register, worker, states } = await setUp();
    worker(({ uploadUrl }) => {
      blob.upload(uploadUrl, malicious);
      return 204;
    });
    expect(await register(await upload("image/svg+xml", malicious))).toEqual([
      { error: "svg-sanitize-failed" },
    ]);
    expect(await states()).toEqual(["deleting", "deleting"]);
  });

  it("30초 안에 답이 없으면 끊고 두 파일을 지운다. 뒤의 SVG 는 제 30초를 새로 받는다", async () => {
    const { upload, register, sanitize, worker, sent, rows } = await setUp();
    const stuck = await upload("image/svg+xml", malicious);
    const next = await upload("image/svg+xml", malicious);
    // 원래 것은 가짜 시계를 따르지 않는다.
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), ms);
      return controller.signal;
    });
    worker(async (links, nth) => {
      if (nth === 1) {
        const { signal } = sent[0]!.request;
        await new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("끊었다")));
        });
      }
      return await sanitize(links, nth);
    });

    const registered = register(stuck, next);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(sent).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);

    expect(await registered).toEqual([
      { error: "svg-sanitize-failed" },
      { assetId: expect.any(String) },
    ]);
    const [asset] = await rows("assets");
    const kept = (await rows("files")).filter(({ state }) => state.kind !== "deleting");
    expect(kept.map(({ _id }) => _id)).toEqual([asset?.fileId]);
  });

  it("작업자의 주소가 없으면 부르지 않고 실패한다", async () => {
    const { upload, register, sent } = await setUp();
    vi.stubEnv("WORKER_URL", "");
    expect(await register(await upload("image/svg+xml", malicious))).toEqual([
      { error: "svg-sanitize-failed" },
    ]);
    expect(sent).toEqual([]);
  });

  it("비었거나 신고보다 큰 SVG 는 작업자에게 보내지 않는다", async () => {
    const { t, blob, upload, register, sent } = await setUp();
    const fileId = await upload("image/svg+xml", malicious);
    const empty = await upload("image/svg+xml", malicious);
    const pathOf = async (id: Id<"files">) =>
      (await t.run(async ({ db }) => await db.get("files", id)))!.pathname;
    blob.files.set(await pathOf(fileId), {
      bytes: new Uint8Array(malicious.length + 1),
      etag: "big",
    });
    blob.files.set(await pathOf(empty), { bytes: new Uint8Array(), etag: "empty" });
    expect(await register(fileId, empty)).toEqual([
      { error: "file-too-large" },
      { error: "file-empty" },
    ]);
    expect(sent).toEqual([]);
  });

  it("로그에 서명 주소와 비밀을 남기지 않는다", async () => {
    const { upload, register, worker } = await setUp();
    worker(({ sourceUrl }) => Promise.reject(new Error(sourceUrl)));
    await register(await upload("image/svg+xml", malicious));
    expect(logged.join()).toContain("svg.worker_call_failed");
    expect(logged.join()).not.toMatch(/signature|files\/|worker-secret/u);
  });
});

describe("작업자가 바쁠 때", () => {
  it("차례가 올 때까지 다시 부른다", async () => {
    const { upload, register, sanitize, worker, sent } = await setUp();
    const fileId = await upload("image/svg+xml", malicious);
    worker((links, nth) => (nth < 3 ? 503 : sanitize(links, nth)));

    const registered = register(fileId);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(5000);

    expect(await registered).toEqual([{ assetId: expect.any(String) }]);
    expect(sent).toHaveLength(3);
  });

  it("5분이 지나도 차례가 오지 않으면 원본을 남겨 다시 부를 수 있게 한다", async () => {
    const { upload, register, worker, sent, rows, states } = await setUp();
    const svg = await upload("image/svg+xml", malicious);
    const image = await upload("image/png", png);
    worker(() => 503);

    const registered = register(svg, image);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(5 * MINUTE + 1000);

    expect(await registered).toEqual([
      { error: "svg-sanitizer-busy" },
      { assetId: expect.any(String) },
    ]);
    const original = (await rows("files")).find(({ _id }) => _id === svg);
    expect(original?.state.kind).toBe("reserved");
    expect((await states()).toSorted()).toEqual(["deleting", "reserved", "stored"]);

    worker();
    expect(await register(svg)).toEqual([{ assetId: expect.any(String) }]);
  });
});

describe("다시 부르기", () => {
  it("만들어 둔 에셋을 주고 다시 정화하지 않는다. 원본의 행이 없어진 뒤에도 같다", async () => {
    const { upload, register, sent, cleanUp } = await setUp();
    const fileId = await upload("image/svg+xml", malicious);
    const first = await register(fileId);

    expect(await register(fileId)).toEqual(first);
    await cleanUp();
    expect(await register(fileId)).toEqual(first);
    expect(sent).toHaveLength(1);
  });

  it("겹쳐 불러도 에셋은 하나이고, 남는 정화본은 지워진다", async () => {
    const { blob, upload, register, sent, rows, usage, cleanUp } = await setUp();
    const fileId = await upload("image/svg+xml", malicious);

    const [first, second] = await Promise.all([register(fileId), register(fileId)]);

    expect(first).toEqual([{ assetId: expect.any(String) }]);
    expect(second).toEqual(first);
    expect(sent).toHaveLength(2);
    expect(await rows("assets")).toHaveLength(1);
    await cleanUp();
    expect(blob.files.size).toBe(1);
    expect(await rows("files")).toHaveLength(1);
    expect(await usage()).toBe(clean.length);
  });

  it("Blob 이 답하지 않으면 원본을 남기고, 되살아나면 이어서 된다", async () => {
    const { blob, upload, register } = await setUp();
    const fileId = await upload("image/svg+xml", malicious);
    blob.outage.isDown = true;
    await expect(register(fileId)).rejects.toThrow();
    blob.outage.isDown = false;
    expect(await register(fileId)).toEqual([{ assetId: expect.any(String) }]);
  });
});

it("정화본을 둘 자리가 없으면 SVG 만 남겨 두고 나머지를 등록한다", async () => {
  const { t, upload, register, sent, rows } = await setUp();
  const svg = await upload("image/svg+xml", malicious);
  const image = await upload("image/png", png);
  const bad = await upload("image/png", gif);
  await t.run(async ({ db }) => {
    const [usage] = await db.query("ownerUsage").take(1);
    await db.patch("ownerUsage", usage!._id, { fileBytes: QUOTA - 10 });
  });

  expect(await register(svg, image, bad)).toEqual([
    { error: "file-quota-exceeded" },
    { assetId: expect.any(String) },
    { error: "file-type-mismatch" },
  ]);
  expect(sent).toEqual([]);
  const original = (await rows("files")).find(({ _id }) => _id === svg);
  expect(original?.state.kind).toBe("reserved");
});
