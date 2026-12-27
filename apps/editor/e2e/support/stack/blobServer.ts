/**
 * 가짜 Vercel Blob. 답하는 코드와 헤더는 실제 저장소에서 본 것과 같다(ADR-0020 「실제 저장소에서 확인한 것」).
 *
 * 올리기 `/api/blob/` 와 읽기 `/files/` 는 브라우저와 작업자가 서명 주소로 부른다. `/control/<비밀>/` 은 함께 올린
 * `functions/blobStore.ts` 만 부른다.
 */

import { randomBytes } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from "node:http";
import { basename, extname } from "node:path";
import { buffer, json } from "node:stream/consumers";
import { listenLocally, type RunningServer } from "./listen.js";

/** `files.ts` 의 `EXTENSIONS` 를 거꾸로 적은 것. Blob 은 형식을 경로의 확장자로 정한다. */
const CONTENT_TYPES = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".svg", "image/svg+xml"],
  [".woff2", "font/woff2"],
  [".epub", "application/epub+zip"],
]);

const CORS = { "access-control-allow-origin": "*" };
const READ_HEADERS = {
  ...CORS,
  "cache-control": "private",
  "content-security-policy":
    "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; img-src 'self'",
  "x-content-type-options": "nosniff",
};
const PREFLIGHT_HEADERS = {
  ...CORS,
  "access-control-allow-methods": "GET, HEAD, PUT",
  "access-control-allow-headers": "*",
};
const RANGE = /^bytes=0-(?<last>\d+)$/u;
const PAGE = 100;
/** 진짜 `blobStore.ts` 의 `assertBatch` 가 받는 것. */
const MAX_BATCH = 100;
const PATHNAME = /^files\/[0-9a-z]+\.[0-9a-z]+$/u;

/** 서명 주소 하나가 허락하는 것. */
export type Grant =
  | { operation: "get"; pathname: string; expiresAt: number }
  | {
      operation: "put";
      pathname: string;
      expiresAt: number;
      contentType: string;
      maxBytes: number;
    };

export interface BlobHead {
  byteSize: number;
  etag: string;
}

/** `functions/blobStore.ts` 가 부르는 것과 그 답. 둘 다 이 타입을 쓴다. */
export interface BlobControl {
  sign: (args: { grants: Grant[] }) => string[];
  heads: (args: { pathnames: string[] }) => (BlobHead | null)[];
  del: (args: { pathnames: string[] }) => boolean[];
  list: (args: { cursor: string | null }) => { pathnames: string[]; cursor: string | null };
}

export interface BlobServer extends RunningServer {
  /** `BLOB_READ_WRITE_TOKEN` 에 넣는 값. 실제 토큰처럼 저장소를 가리키고 모든 권한을 준다. */
  token: string;
}

class Refused extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const notAllowed = () => new Refused(403, "forbidden");

function assertBatch(pathnames: readonly string[]): void {
  if (pathnames.length > MAX_BATCH || !pathnames.every((pathname) => PATHNAME.test(pathname))) {
    throw new Refused(400, "bad_request");
  }
}

function send(
  response: ServerResponse,
  status: number,
  body: object | Uint8Array | null,
  headers: OutgoingHttpHeaders = CORS,
): void {
  if (body === null || body instanceof Uint8Array) {
    response.writeHead(status, headers).end(body);
    return;
  }
  response
    .writeHead(status, { ...headers, "content-type": "application/json" })
    .end(JSON.stringify(body));
}

export async function startBlobServer(): Promise<BlobServer> {
  const secret = randomBytes(16).toString("hex");
  const files = new Map<string, { bytes: Uint8Array; etag: string }>();
  const grants = new Map<string, Grant>();
  let origin = "";

  const control: BlobControl = {
    sign: (args) => {
      assertBatch(args.grants.map(({ pathname }) => pathname));
      return args.grants.map((grant) => {
        const signature = randomBytes(16).toString("hex");
        grants.set(signature, grant);
        const url = new URL(
          grant.operation === "put" ? "/api/blob/" : `/${grant.pathname}`,
          origin,
        );
        if (grant.operation === "put") {
          url.searchParams.set("pathname", grant.pathname);
        }
        url.searchParams.set("signature", signature);
        return url.href;
      });
    },
    heads: ({ pathnames }) => {
      assertBatch(pathnames);
      return pathnames.map((pathname) => {
        const file = files.get(pathname);
        return file === undefined ? null : { byteSize: file.bytes.length, etag: file.etag };
      });
    },
    del: ({ pathnames }) => {
      assertBatch(pathnames);
      return pathnames.map((pathname) => {
        files.delete(pathname);
        return true;
      });
    },
    list: ({ cursor }) => {
      const start = Number(cursor ?? 0);
      const end = start + PAGE;
      const pathnames = [...files.keys()].slice(start, end);
      return { pathnames, cursor: end < files.size ? String(end) : null };
    },
  };

  /** 만료됐거나, 우리가 서명하지 않았거나, 경로가 다른 주소는 거절한다. */
  const allow = <Operation extends Grant["operation"]>(
    operation: Operation,
    pathname: string | null,
    signature: string | null,
  ) => {
    const grant = grants.get(signature ?? "");
    if (
      grant?.operation !== operation ||
      grant.pathname !== pathname ||
      Date.now() >= grant.expiresAt
    ) {
      throw notAllowed();
    }
    return grant as Extract<Grant, { operation: Operation }>;
  };

  const put = async (request: IncomingMessage, url: URL, response: ServerResponse) => {
    const pathname = url.searchParams.get("pathname");
    const signature = url.searchParams.get("signature");
    allow("put", pathname, signature);
    const bytes = await buffer(request);
    // 만료 전에 시작했어도 만료 뒤에 끝나면 거절한다.
    const grant = allow("put", pathname, signature);
    // `content-type` 은 보지 않는다. 형식은 경로의 확장자로 정해진다.
    const claimedType = request.headers["x-content-type"] ?? grant.contentType;
    if (bytes.length > grant.maxBytes || claimedType !== grant.contentType) {
      throw notAllowed();
    }
    if (files.has(grant.pathname)) {
      throw new Refused(400, "bad_request");
    }
    files.set(grant.pathname, { bytes, etag: `"${randomBytes(16).toString("hex")}"` });
    send(response, 200, { pathname: grant.pathname });
  };

  const get = ({ headers }: IncomingMessage, url: URL, response: ServerResponse) => {
    const { pathname } = allow("get", url.pathname.slice(1), url.searchParams.get("signature"));
    const file = files.get(pathname);
    if (file === undefined) {
      throw new Refused(404, "not_found");
    }
    const { bytes, etag } = file;
    const last = RANGE.exec(headers.range ?? "")?.groups?.last;
    const part = last === undefined ? bytes : bytes.subarray(0, Number(last) + 1);
    send(response, last === undefined ? 200 : 206, part, {
      ...READ_HEADERS,
      etag,
      "content-disposition": `attachment; filename="${basename(pathname)}"`,
      "content-type": CONTENT_TYPES.get(extname(pathname)),
      "content-length": part.length,
      ...(last !== undefined && {
        "content-range": `bytes 0-${part.length - 1}/${bytes.length}`,
      }),
    });
  };

  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", origin);
    const [, area, key, name] = url.pathname.split("/");
    if (request.method === "OPTIONS") {
      send(response, 204, null, PREFLIGHT_HEADERS);
    } else if (request.method === "PUT" && url.pathname === "/api/blob/") {
      await put(request, url, response);
    } else if (request.method === "GET" && area === "files") {
      get(request, url, response);
    } else if (area === "control" && key === secret && Object.hasOwn(control, name ?? "")) {
      const call = control[name as keyof BlobControl] as (args: unknown) => object;
      send(response, 200, call(await json(request)));
    } else {
      throw new Refused(404, "not_found");
    }
  };

  const server = createServer((request, response) => {
    answer(request, response).catch((error: unknown) => {
      const { status, code } = error instanceof Refused ? error : new Refused(500, "unknown");
      send(response, status, { error: { code } });
    });
  });
  const running = await listenLocally(server);
  ({ origin } = running);
  return { ...running, token: `${origin}/control/${secret}` };
}
