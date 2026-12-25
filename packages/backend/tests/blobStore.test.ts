// @vitest-environment node
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../convex/_generated/api.js";
import schema from "../convex/schema.js";
import { png } from "./sampleFiles.js";

const { blobStore } = internal;
const TOKEN = "vercel_blob_rw_store1_topsecret";
const PRIVATE_ORIGIN = "https://store1.private.blob.vercel-storage.com";
const expiresAt = Date.UTC(2100, 0, 1);

const setUp = () => convexTest(schema, import.meta.glob("../convex/**/*.*s"));

const json = (body: unknown, status = 200) => Response.json(body, { status });
const notFound = () => json({ error: { code: "not_found" } }, 404);

/** Blob API 자리에 서는 답. 서명 요청에는 실제처럼 요청한 범위를 담은 토큰을 준다. */
function answerWith(answer: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const requests: { url: URL; headers: Headers; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : null;
    requests.push({ url, headers: new Headers(init.headers), body });
    if (url.pathname.endsWith("/signed-token")) {
      const scope = Buffer.from(JSON.stringify({ storeId: "store1", ...(body as object) }));
      return json({
        delegationToken: `${scope.toString("base64url")}.mac`,
        clientSigningToken: "signing-key",
      });
    }
    return await answer(url, init);
  });
  return requests;
}

beforeEach(() => {
  vi.stubEnv("BLOB_READ_WRITE_TOKEN", TOKEN);
  vi.stubEnv("VERCEL_BLOB_RETRIES", "0");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const put = (pathname: string) => ({
  pathname,
  contentType: "image/png" as const,
  maxBytes: 1234,
  expiresAt,
});

describe("서명", () => {
  it("올리기 주소는 경로, 형식, 크기, 만료, 덮어쓰기 금지에 묶인다", async () => {
    const requests = answerWith(notFound);

    const urls = await setUp().action(blobStore.signPuts, {
      puts: [put("files/a.png"), put("files/b.png")],
    });

    expect(requests.map(({ body }) => body)).toEqual(
      ["files/a.png", "files/b.png"].map((pathname) => ({
        pathname,
        operations: ["put"],
        allowedContentTypes: ["image/png"],
        maximumSizeInBytes: 1234,
        validUntil: expiresAt,
      })),
    );
    expect(urls.map((url) => new URL(url).searchParams.get("pathname"))).toEqual([
      "files/a.png",
      "files/b.png",
    ]);
    for (const url of urls) {
      expect(Object.fromEntries(new URL(url).searchParams)).toMatchObject({
        "vercel-blob-allowed-content-types": "image/png",
        "vercel-blob-maximum-size-in-bytes": "1234",
        "vercel-blob-allow-overwrite": "false",
        "vercel-blob-add-random-suffix": "false",
      });
      expect(url).not.toContain(TOKEN);
    }
  });

  it("읽기 주소는 경로 하나와 만료에 묶인다", async () => {
    const requests = answerWith(notFound);

    const [url] = await setUp().action(blobStore.signGets, {
      pathnames: ["files/a.png"],
      expiresAt,
    });

    expect(requests.map(({ body }) => body)).toEqual([
      { pathname: "files/a.png", operations: ["get"], validUntil: expiresAt },
    ]);
    expect(new URL(url!).origin).toBe(PRIVATE_ORIGIN);
    expect(new URL(url!).pathname).toBe("/files/a.png");
    expect(url).not.toContain(TOKEN);
  });

  it.each(["*", "files/*", "files/", "", "files/a.png/../b.png", "other/a.png"])(
    "%o 에는 서명하지 않는다",
    async (pathname) => {
      const requests = answerWith(notFound);
      const t = setUp();

      await expect(t.action(blobStore.signPuts, { puts: [put(pathname)] })).rejects.toThrow();
      await expect(
        t.action(blobStore.signGets, { pathnames: [pathname], expiresAt }),
      ).rejects.toThrow();
      expect(requests).toEqual([]);
    },
  );

  it("여러 형식을 뜻하는 형식은 받지 않는다", async () => {
    const requests = answerWith(notFound);
    const wild = { ...put("files/a.png"), contentType: "image/*" as "image/png" };

    await expect(setUp().action(blobStore.signPuts, { puts: [wild] })).rejects.toThrow();
    expect(requests).toEqual([]);
  });
});

describe("토큰", () => {
  it.each([undefined, ""])("%o 이면 아무것도 부르지 않고 예외를 낸다", async (token) => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", token);
    const requests = answerWith(notFound);
    const t = setUp();
    const pathnames = ["files/a.png"];

    for (const call of [
      t.action(blobStore.signPuts, { puts: [put("files/a.png")] }),
      t.action(blobStore.signGets, { pathnames, expiresAt }),
      t.action(blobStore.heads, { pathnames }),
      t.action(blobStore.sniff, { pathnames }),
      t.action(blobStore.del, { pathnames }),
      t.action(blobStore.list, { cursor: null }),
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: 하나씩 확인해야 어느 것이 틀렸는지 보인다
      await expect(call).rejects.toThrow("BLOB_READ_WRITE_TOKEN");
    }
    expect(requests).toEqual([]);
  });

  it("오류와 로그에 토큰도 서명 주소도 나오지 않는다", async () => {
    const logs = (["debug", "info", "log", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    const leak = `Bearer ${TOKEN} https://blob.test/?vercel-blob-signature=abc`;
    vi.stubGlobal("fetch", () => {
      throw new TypeError(leak);
    });
    const t = setUp();

    const error: unknown = await t
      .action(blobStore.signPuts, { puts: [put("files/a.png")] })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    const { message, stack, cause } = error as Error;
    const seen = JSON.stringify([message, stack, cause, logs.map(({ mock }) => mock.calls)]);
    expect(seen).toContain("TypeError");
    expect(seen).not.toContain(TOKEN);
    expect(seen).not.toContain("signature");
  });
});

it("heads 는 크기와 ETag 를 받은 순서대로 주고, 없는 파일은 null 이다", async () => {
  answerWith((url) =>
    url.searchParams.get("url") === "files/b.png"
      ? json({ size: 7, etag: '"b"', uploadedAt: "2026-01-01" })
      : notFound(),
  );

  expect(
    await setUp().action(blobStore.heads, { pathnames: ["files/a.png", "files/b.png"] }),
  ).toEqual([null, { byteSize: 7, etag: '"b"' }]);
});

it("heads 는 없음이 아닌 실패를 없음으로 돌려주지 않는다", async () => {
  answerWith(() => json({ error: { code: "forbidden" } }, 403));

  await expect(setUp().action(blobStore.heads, { pathnames: ["files/a.png"] })).rejects.toThrow(
    "BlobAccessError",
  );
});

describe("sniff", () => {
  /** 크기를 적은 조각이 `offset` 에서 시작하는 JPEG. 전체는 1.5 MB 다. */
  const jpegWithSizeAt = (offset: number) => {
    const whole = new Uint8Array(1_500_000);
    whole.set([0xff, 0xd8]);
    let at = 2;
    while (at < offset) {
      const length = Math.min(65_535, offset - at - 2);
      whole.set([0xff, 0xe1, Math.floor(length / 256), length % 256], at);
      at += length + 2;
    }
    whole.set([0xff, 0xc0, 0, 17, 8, 0, 3, 0, 7], offset);
    return whole;
  };

  it("앞 1 MB 만 달라고 하고, 더 와도 1 MB 까지만 본다", async () => {
    const files: Record<string, Uint8Array<ArrayBuffer>> = {
      "/files/in.jpg": jpegWithSizeAt(1_000_000 - 9),
      "/files/out.jpg": jpegWithSizeAt(1_000_000 - 8),
    };
    const requests = answerWith((url) => new Response(files[url.pathname]));

    const sniffed = await setUp().action(blobStore.sniff, {
      pathnames: ["files/in.jpg", "files/out.jpg"],
    });

    expect(requests[0]!.url.href).toBe(`${PRIVATE_ORIGIN}/files/in.jpg?cache=0`);
    expect(requests.map(({ headers }) => headers.get("range"))).toEqual([
      "bytes=0-999999",
      "bytes=0-999999",
    ]);
    expect(sniffed).toEqual([
      { sniffed: { contentType: "image/jpeg", pixels: 21 } },
      { sniffed: { contentType: "image/jpeg", pixels: null } },
    ]);
  });

  it("작은 파일, 모르는 형식, 없는 파일을 받은 순서대로 구별한다", async () => {
    const files: Record<string, Uint8Array<ArrayBuffer>> = {
      "/files/a.png": new Uint8Array(png),
      "/files/b.png": new Uint8Array([1, 2, 3]),
    };
    answerWith((url) => (files[url.pathname] ? new Response(files[url.pathname]) : notFound()));

    expect(
      await setUp().action(blobStore.sniff, {
        pathnames: ["files/b.png", "files/c.png", "files/a.png"],
      }),
    ).toEqual([{ sniffed: null }, null, { sniffed: { contentType: "image/png", pixels: 21 } }]);
  });
});

it("del 은 파일마다 지워졌는지를 준다", async () => {
  answerWith((_url, { body }) =>
    String(body).includes("files/b.png")
      ? json({ error: { code: "service_unavailable" } }, 503)
      : json({}),
  );

  expect(
    await setUp().action(blobStore.del, {
      pathnames: ["files/a.png", "files/b.png", "files/c.png"],
    }),
  ).toEqual([true, false, true]);
});

it("list 는 한 쪽과 다음 커서를 주고, 마지막 쪽의 커서는 null 이다", async () => {
  const blob = (pathname: string) => ({ pathname, size: 1, uploadedAt: "2026-01-01" });
  answerWith((url) =>
    url.searchParams.get("cursor") === "next"
      ? json({ blobs: [blob("files/b.png")], hasMore: false })
      : json({ blobs: [blob("files/a.png")], hasMore: true, cursor: "next" }),
  );
  const t = setUp();

  expect(await t.action(blobStore.list, { cursor: null })).toEqual({
    pathnames: ["files/a.png"],
    cursor: "next",
  });
  expect(await t.action(blobStore.list, { cursor: "next" })).toEqual({
    pathnames: ["files/b.png"],
    cursor: null,
  });
});

it("signPuts, signGets, heads, sniff, del 은 100개까지만 받는다", async () => {
  answerWith(() => json({ size: 1, etag: "e", uploadedAt: "2026-01-01" }));
  const t = setUp();
  const pathnames = Array.from({ length: 101 }, (_, index) => `files/f${index}.png`);
  const hundred = pathnames.slice(1);

  expect(await t.action(blobStore.signPuts, { puts: hundred.map(put) })).toHaveLength(100);
  expect(await t.action(blobStore.signGets, { pathnames: hundred, expiresAt })).toHaveLength(100);
  expect(await t.action(blobStore.heads, { pathnames: hundred })).toHaveLength(100);
  expect(await t.action(blobStore.del, { pathnames: hundred })).toHaveLength(100);

  await expect(t.action(blobStore.signPuts, { puts: pathnames.map(put) })).rejects.toThrow("100");
  await expect(t.action(blobStore.signGets, { pathnames, expiresAt })).rejects.toThrow("100");
  await expect(t.action(blobStore.heads, { pathnames })).rejects.toThrow("100");
  await expect(t.action(blobStore.sniff, { pathnames })).rejects.toThrow("100");
  await expect(t.action(blobStore.del, { pathnames })).rejects.toThrow("100");
});
