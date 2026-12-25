import { v } from "convex/values";
import { internalAction } from "../convex/_generated/server.js";
import { fileHeadValidator, filePutValidator } from "../convex/files.js";
import { sniffedValidator, sniffImage } from "../convex/lib/sniffImage.js";

/** Blob 이 하는 만큼만 하는 메모리 구현. 실제로 도는 모듈과 모양이 다르면 타입 검사가 막는다. */
export function memoryBlob() {
  const files = new Map<string, { bytes: Uint8Array; etag: string }>();
  const puts = new Map<string, { pathname: string; maxBytes: number; expiresAt: number }>();
  const gets = new Map<string, { pathname: string; expiresAt: number }>();
  const calls = { signGets: 0 };
  /** 지울 수 없는 경로. */
  const undeletable = new Set<string>();
  const outage = { isDown: false };
  let signed = 0;

  const assertUp = () => {
    if (outage.isDown) {
      throw new Error("Blob 요청이 실패했다: BlobServiceNotAvailable");
    }
  };
  const nextUrl = (pathname: string) => {
    signed += 1;
    return `https://blob.test/${pathname}?signature=${signed}`;
  };

  const module: typeof import("../convex/blobStore.js") = {
    signPuts: internalAction({
      args: { puts: v.array(filePutValidator) },
      returns: v.array(v.string()),
      handler: (_ctx, args) => {
        assertUp();
        return args.puts.map((put) => {
          const url = nextUrl(put.pathname);
          puts.set(url, put);
          return url;
        });
      },
    }),
    signGets: internalAction({
      args: { pathnames: v.array(v.string()), expiresAt: v.number() },
      returns: v.array(v.string()),
      handler: (_ctx, { pathnames, expiresAt }) => {
        assertUp();
        calls.signGets += 1;
        return pathnames.map((pathname) => {
          const url = nextUrl(pathname);
          gets.set(url, { pathname, expiresAt });
          return url;
        });
      },
    }),
    heads: internalAction({
      args: { pathnames: v.array(v.string()) },
      returns: v.array(v.union(fileHeadValidator, v.null())),
      handler: (_ctx, { pathnames }) => {
        assertUp();
        return pathnames.map((pathname) => {
          const file = files.get(pathname);
          return file === undefined ? null : { byteSize: file.bytes.length, etag: file.etag };
        });
      },
    }),
    sniff: internalAction({
      args: { pathnames: v.array(v.string()) },
      returns: v.array(
        v.union(v.object({ sniffed: v.union(sniffedValidator, v.null()) }), v.null()),
      ),
      handler: (_ctx, { pathnames }) => {
        assertUp();
        return pathnames.map((pathname) => {
          const file = files.get(pathname);
          // 빈 파일에는 범위를 줄 수 없어 오류로 답한다.
          if (file?.bytes.length === 0) {
            throw new Error("Blob 요청이 실패했다: BlobError");
          }
          return file === undefined
            ? null
            : { sniffed: sniffImage(new Uint8Array(file.bytes.slice(0, 1_000_000)).buffer) };
        });
      },
    }),
    del: internalAction({
      args: { pathnames: v.array(v.string()) },
      returns: v.array(v.boolean()),
      handler: (_ctx, { pathnames }) => {
        assertUp();
        return pathnames.map((pathname) => {
          if (undeletable.has(pathname)) {
            return false;
          }
          files.delete(pathname);
          return true;
        });
      },
    }),
    list: internalAction({
      args: { cursor: v.union(v.string(), v.null()) },
      returns: v.object({ pathnames: v.array(v.string()), cursor: v.union(v.string(), v.null()) }),
      // 쪽이 둘 이상 나오게 두 개씩 준다.
      handler: (_ctx, { cursor }) => {
        assertUp();
        const start = Number(cursor ?? 0);
        const pathnames = [...files.keys()].slice(start, start + 2);
        return { pathnames, cursor: start + 2 < files.size ? String(start + 2) : null };
      },
    }),
  };

  /** 브라우저나 작업자가 받은 주소로 올린다. 조건을 어기면 Blob 처럼 거절한다. */
  const upload = (url: string, bytes: Uint8Array) => {
    const put = puts.get(url);
    if (
      put === undefined ||
      Date.now() >= put.expiresAt ||
      bytes.length > put.maxBytes ||
      files.has(put.pathname)
    ) {
      throw new Error("Blob 이 올리기를 거절했다");
    }
    files.set(put.pathname, { bytes, etag: `etag-${put.pathname}` });
  };

  /** 받은 주소로 읽는다. 만료됐거나 우리가 서명하지 않은 주소는 거절한다. */
  const download = (url: string) => {
    const get = gets.get(url);
    const file = get && files.get(get.pathname);
    if (get === undefined || Date.now() >= get.expiresAt || file === undefined) {
      throw new Error("Blob 이 읽기를 거절했다");
    }
    return file.bytes;
  };

  return { module, files, undeletable, outage, calls, upload, download };
}
