"use node";

/**
 * Vercel Blob 을 부르는 유일한 곳(ADR-0020). 확인은 부르는 쪽이 하고 여기에는 비즈니스 로직이 없다.
 *
 * 테스트는 `tests/memoryBlob.ts` 로 바꿔 끼운다.
 */

import {
  BlobNotFoundError,
  del as deleteBlob,
  get,
  head,
  issueSignedToken,
  list as listBlobs,
  presignUrl,
} from "@vercel/blob";
import { type Infer, v } from "convex/values";
import { env, internalAction } from "./_generated/server.js";
import { fileHeadValidator, filePutValidator } from "./files.js";
import { sniffedValidator, sniffImage } from "./lib/sniffImage.js";

const MAX_BATCH = 100;
const PREFIX_BYTES = 1_000_000;
/** SDK 는 열 번까지 다시 시도한다. 묶어 두지 않으면 파일 지우기가 잡아 둔 10분을 넘긴다. */
const TIMEOUT_MS = 30_000;
/** 우리가 만드는 경로만 받는다. 저장소 전체를 뜻하는 `*` 는 여기서 걸린다. */
const PATHNAME = /^files\/[0-9a-z]+\.[0-9a-z]+$/u;

interface Access {
  token: string;
  abortSignal: AbortSignal;
}

/** SDK 의 오류에는 인증 헤더나 주소가 섞일 수 있어 종류만 남기고 버린다. */
async function callBlob<Result>(request: (access: Access) => Promise<Result>): Promise<Result> {
  const token = env.BLOB_READ_WRITE_TOKEN;
  if (token === undefined || token === "") {
    throw new Error("BLOB_READ_WRITE_TOKEN 이 없다");
  }
  try {
    return await request({ token, abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    const kind = error instanceof Error ? error.constructor.name : typeof error;
    // biome-ignore lint/style/useErrorCause: 원래 오류의 글에 토큰이 들어갈 수 있어 잇지 않는다
    throw new Error(`Blob 요청이 실패했다: ${kind}`);
  }
}

function assertBatch(pathnames: readonly string[]): void {
  if (pathnames.length > MAX_BATCH) {
    throw new Error(`한 번에 ${MAX_BATCH}개까지 받는다`);
  }
  if (!pathnames.every((pathname) => PATHNAME.test(pathname))) {
    throw new Error("파일 경로가 아니다");
  }
}

/** 파일마다 한 번 올릴 수 있는 주소를 받은 순서대로 준다. */
export const signPuts = internalAction({
  args: { puts: v.array(filePutValidator) },
  returns: v.array(v.string()),
  handler: async (_ctx, { puts }) => {
    assertBatch(puts.map(({ pathname }) => pathname));
    return await callBlob(
      async (access) => await Promise.all(puts.map(async (put) => await signPut(access, put))),
    );
  },
});

async function signPut(
  access: Access,
  { pathname, contentType, maxBytes, expiresAt }: Infer<typeof filePutValidator>,
): Promise<string> {
  const scope = {
    pathname,
    allowedContentTypes: [contentType],
    maximumSizeInBytes: maxBytes,
    validUntil: expiresAt,
  };
  const token = await issueSignedToken({ ...access, ...scope, operations: ["put"] });
  const { presignedUrl } = await presignUrl(token, {
    ...scope,
    operation: "put",
    access: "private",
    allowOverwrite: false,
    addRandomSuffix: false,
  });
  return presignedUrl;
}

/** 파일마다 읽을 수 있는 주소를 받은 순서대로 준다. */
export const signGets = internalAction({
  args: { pathnames: v.array(v.string()), expiresAt: v.number() },
  returns: v.array(v.string()),
  handler: async (_ctx, { pathnames, expiresAt }) => {
    assertBatch(pathnames);
    return await callBlob(
      async (access) =>
        await Promise.all(
          pathnames.map(async (pathname) => await signGet(access, pathname, expiresAt)),
        ),
    );
  },
});

async function signGet(access: Access, pathname: string, validUntil: number): Promise<string> {
  const token = await issueSignedToken({ ...access, pathname, validUntil, operations: ["get"] });
  const { presignedUrl } = await presignUrl(token, {
    pathname,
    validUntil,
    operation: "get",
    access: "private",
  });
  return presignedUrl;
}

/** 파일마다 크기와 ETag 를 받은 순서대로 준다. 올라오지 않은 파일은 `null` 이다. */
export const heads = internalAction({
  args: { pathnames: v.array(v.string()) },
  returns: v.array(v.union(fileHeadValidator, v.null())),
  handler: async (_ctx, { pathnames }) => {
    assertBatch(pathnames);
    return await callBlob(
      async (access) =>
        await Promise.all(pathnames.map(async (pathname) => await headOrNull(access, pathname))),
    );
  },
});

async function headOrNull(
  access: Access,
  pathname: string,
): Promise<Infer<typeof fileHeadValidator> | null> {
  try {
    const { size, etag } = await head(pathname, access);
    return { byteSize: size, etag };
  } catch (error) {
    if (error instanceof BlobNotFoundError) {
      return null;
    }
    throw error;
  }
}

/**
 * 파일마다 앞 1 MB 로 알아낸 형식과 화소 수를 받은 순서대로 준다. 올라오지 않은 파일은 `null`, 모르는 형식은 `sniffed` 가
 * `null` 이다.
 *
 * 바이트를 돌려주지 않는다. 부르는 action 은 메모리가 64 MB 라 여러 파일의 앞부분을 함께 들면 죽는다.
 */
export const sniff = internalAction({
  args: { pathnames: v.array(v.string()) },
  returns: v.array(v.union(v.object({ sniffed: v.union(sniffedValidator, v.null()) }), v.null())),
  handler: async (_ctx, { pathnames }) => {
    assertBatch(pathnames);
    return await callBlob(
      async (access) =>
        await Promise.all(
          pathnames.map(async (pathname) => {
            const prefix = await readPrefix(access, pathname);
            return prefix && { sniffed: sniffImage(prefix) };
          }),
        ),
    );
  },
});

async function readPrefix(access: Access, pathname: string): Promise<ArrayBuffer | null> {
  const found = await get(pathname, {
    ...access,
    access: "private",
    useCache: false,
    headers: { range: `bytes=0-${PREFIX_BYTES - 1}` },
  });
  return found?.stream ? await firstBytes(found.stream) : null;
}

/** Range 를 무시한 답이 와도 앞부분만 읽고 끊는다. */
async function firstBytes(stream: ReadableStream<Uint8Array>): Promise<ArrayBuffer> {
  const prefix = new Uint8Array(PREFIX_BYTES);
  let length = 0;
  for await (const chunk of stream) {
    const part = chunk.subarray(0, PREFIX_BYTES - length);
    prefix.set(part, length);
    length += part.length;
    if (length === PREFIX_BYTES) {
      break;
    }
  }
  return prefix.buffer.slice(0, length);
}

/** 파일마다 지워졌는지를 받은 순서대로 준다. 없는 파일도 지워진 것이다. */
export const del = internalAction({
  args: { pathnames: v.array(v.string()) },
  returns: v.array(v.boolean()),
  handler: async (_ctx, { pathnames }) => {
    assertBatch(pathnames);
    return await callBlob(async (access) => {
      // 여럿을 한 요청으로 지우면 실패했을 때 무엇이 지워졌는지 알 수 없다.
      const results = await Promise.allSettled(
        pathnames.map(async (pathname) => await deleteBlob(pathname, access)),
      );
      return results.map(({ status }) => status === "fulfilled");
    });
  },
});

/** 저장소에 있는 파일의 경로를 한 쪽씩 준다. 마지막 쪽의 `cursor` 는 `null` 이다. */
export const list = internalAction({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({ pathnames: v.array(v.string()), cursor: v.union(v.string(), v.null()) }),
  handler: async (_ctx, { cursor }) =>
    await callBlob(async (access) => {
      const page = await listBlobs({ ...access, ...(cursor !== null && { cursor }) });
      return {
        pathnames: page.blobs.map(({ pathname }) => pathname),
        cursor: page.hasMore ? (page.cursor ?? null) : null,
      };
    }),
});
