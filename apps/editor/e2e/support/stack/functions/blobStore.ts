/**
 * 로컬 백엔드에 `packages/backend/convex/blobStore.ts` 대신 올리는 모듈. 가짜 Blob(`../blobServer.ts`)을 부른다.
 *
 * `../convexBackend.ts` 가 함수를 임시 폴더에 옮기며 이 파일로 바꿔 끼우고, import 의 `@epub/backend/convex/` 를 `./` 로
 * 고친다. 배포되는 폴더에는 들어가지 않는다. 모양이 같은지는 `../blobStoreShape.ts` 가 본다.
 */

import { env, internalAction } from "@epub/backend/convex/_generated/server.js";
import { fileHeadValidator, filePutValidator } from "@epub/backend/convex/files.js";
import { sniffedValidator, sniffImage } from "@epub/backend/convex/lib/sniffImage.js";
import { v } from "convex/values";
import type { BlobControl } from "../blobServer.js";

const PREFIX_BYTES = 1_000_000;
const PREFIX_TTL_MS = 60_000;

/** 이 배포의 `BLOB_READ_WRITE_TOKEN` 은 가짜 Blob 의 주소다. */
async function call<Name extends keyof BlobControl>(
  name: Name,
  args: Parameters<BlobControl[Name]>[0],
): Promise<ReturnType<BlobControl[Name]>> {
  const response = await fetch(`${env.BLOB_READ_WRITE_TOKEN}/${name}`, {
    method: "POST",
    body: JSON.stringify(args),
  });
  if (!response.ok) {
    throw new Error(`가짜 Blob 요청이 실패했다: ${response.status}`);
  }
  return (await response.json()) as ReturnType<BlobControl[Name]>;
}

const signReads = async (pathnames: string[], expiresAt: number) =>
  await call("sign", {
    grants: pathnames.map((pathname) => ({ operation: "get", pathname, expiresAt })),
  });

async function sniffAt(url: string) {
  const response = await fetch(url, { headers: { range: `bytes=0-${PREFIX_BYTES - 1}` } });
  return response.ok ? { sniffed: sniffImage(await response.arrayBuffer()) } : null;
}

export const signPuts = internalAction({
  args: { puts: v.array(filePutValidator) },
  returns: v.array(v.string()),
  handler: async (_ctx, { puts }) =>
    await call("sign", {
      grants: puts.map(({ pathname, contentType, maxBytes, expiresAt }) => ({
        operation: "put",
        pathname,
        contentType,
        maxBytes,
        expiresAt,
      })),
    }),
});

export const signGets = internalAction({
  args: { pathnames: v.array(v.string()), expiresAt: v.number() },
  returns: v.array(v.string()),
  handler: async (_ctx, { pathnames, expiresAt }) => await signReads(pathnames, expiresAt),
});

export const heads = internalAction({
  args: { pathnames: v.array(v.string()) },
  returns: v.array(v.union(fileHeadValidator, v.null())),
  handler: async (_ctx, args) => await call("heads", args),
});

export const sniff = internalAction({
  args: { pathnames: v.array(v.string()) },
  returns: v.array(v.union(v.object({ sniffed: v.union(sniffedValidator, v.null()) }), v.null())),
  handler: async (_ctx, { pathnames }) => {
    const urls = await signReads(pathnames, Date.now() + PREFIX_TTL_MS);
    return await Promise.all(urls.map(sniffAt));
  },
});

export const del = internalAction({
  args: { pathnames: v.array(v.string()) },
  returns: v.array(v.boolean()),
  handler: async (_ctx, args) => await call("del", args),
});

export const list = internalAction({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({ pathnames: v.array(v.string()), cursor: v.union(v.string(), v.null()) }),
  handler: async (_ctx, args) => await call("list", args),
});
