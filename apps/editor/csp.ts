/**
 * 편집기의 CSP(ADR-0027 결정 5). `scripts/write-csp.ts` 가 빌드한 셸의 `<meta>` 에 적는다. `<meta>` 에서 듣지 않는
 * `frame-ancestors` 만 루트의 `vercel.ts` 에 헤더로 있다.
 */

/** 파일을 읽는 비공개 Blob 저장소. 저장소 하나만 적고 `*.blob.vercel-storage.com` 으로 넓히지 않는다(ADR-0013). */
export const BLOB_ORIGINS = {
  production: "https://vnvgt6tsgaakr9dd.private.blob.vercel-storage.com",
  development: "https://nwwbmfuleprtrcb1.private.blob.vercel-storage.com",
} as const;

/** `@vercel/blob` 이 올리기 주소를 만드는 API. */
const UPLOADS = "https://vercel.com/api/blob/";

export interface CspSources {
  /** Convex 배포의 주소. 같은 곳에 WebSocket 으로도 붙는다. */
  convexUrl: string;
  blobOrigin: string;
  /** 셸에 든 인라인 스크립트마다의 `sha256-…`. */
  scriptHashes: readonly string[];
}

/** 지시어마다의 값. */
export function cspDirectives({ convexUrl, blobOrigin, scriptHashes }: CspSources) {
  const { origin } = new URL(convexUrl);
  return {
    "default-src": ["'none'"],
    "script-src": ["'self'", ...scriptHashes.map((hash) => `'${hash}'`)],
    "style-src": ["'self'", "'unsafe-inline'"],
    "font-src": ["'self'"],
    "img-src": ["'self'", "blob:", blobOrigin],
    "connect-src": ["'self'", origin, origin.replace("http", "ws"), UPLOADS, blobOrigin],
    // 미리보기 사이트가 생기면(epub-workspace#51) 그 출처 하나를 적는다.
    "frame-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'none'"],
    "object-src": ["'none'"],
  };
}

export const cspText = (sources: CspSources): string =>
  Object.entries(cspDirectives(sources))
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
