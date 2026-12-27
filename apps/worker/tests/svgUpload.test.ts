import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SanitizeSvg, SvgOutcome } from "../src/svgSanitizer.js";
import { createSvgUploadHandler } from "../src/svgUpload.js";

const LINKS = {
  sourceUrl: "https://store1.private.blob.vercel-storage.com/files/abc1.svg?signature=secret1",
  uploadUrl: "https://vercel.com/api/blob/?pathname=files%2Fabc2.svg&signature=secret2",
};
const original = new TextEncoder().encode("<svg>원고</svg>");
const clean = new TextEncoder().encode("<svg/>");

let logged: string[];
let requests: Request[];

beforeEach(() => {
  logged = [];
  requests = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => {
    logged.push(line);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setUp({
  outcome = { status: "sanitized", bytes: clean },
  replies = {},
}: {
  outcome?: SvgOutcome;
  replies?: Partial<Record<"GET" | "PUT", () => Response>>;
} = {}) {
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    requests.push(request);
    const method = request.method as "GET" | "PUT";
    const reply = replies[method] ?? (() => new Response(method === "GET" ? original : "{}"));
    return Promise.resolve().then(reply);
  });
  const sanitize = vi.fn(() => Promise.resolve(outcome));
  return { sanitize, handle: createSvgUploadHandler(sanitize) };
}

it("원본을 읽어 정화본만 올리고, 받은 두 주소 말고는 요청하지 않는다", async () => {
  const { handle, sanitize } = setUp();
  expect(await handle(LINKS)).toBe("sanitized");
  expect(sanitize).toHaveBeenCalledExactlyOnceWith(original, expect.anything());
  expect(requests.map(({ method, url }) => [method, url])).toEqual([
    ["GET", LINKS.sourceUrl],
    ["PUT", LINKS.uploadUrl],
  ]);
  expect(new Uint8Array(await (requests[1] as Request).arrayBuffer())).toEqual(clean);
  expect(requests[1]?.headers.get("content-type")).toBe("image/svg+xml");
  // 따라가면 받은 주소 밖으로 나간다.
  expect(requests.map(({ redirect }) => redirect)).toEqual(["error", "error"]);
});

it.each<[string, SvgOutcome, string]>([
  ["정화할 수 없으면", { status: "rejected", code: "not-svg" }, "rejected"],
  ["차례가 오지 않으면", { status: "busy" }, "busy"],
])("%s 아무것도 올리지 않는다", async (_, outcome, result) => {
  const { handle } = setUp({ outcome });
  expect(await handle(LINKS)).toBe(result);
  expect(requests.map(({ method }) => method)).toEqual(["GET"]);
});

it.each([
  ["원본을 읽지 못하면", "GET", () => new Response(null, { status: 403 })],
  ["정화본을 올리지 못하면", "PUT", () => new Response(null, { status: 400 })],
  [
    "연결이 끊기면",
    "PUT",
    () => {
      throw new Error(LINKS.uploadUrl);
    },
  ],
] as const)("%s failed 이고, 로그에 주소와 글을 남기지 않는다", async (_, method, reply) => {
  const { handle } = setUp({ replies: { [method]: reply } });
  expect(await handle(LINKS)).toBe("failed");
  expect(logged).toHaveLength(1);
  expect(logged[0]).toContain("svg.transfer_failed");
  expect(logged[0]).not.toMatch(/secret|files|원고/u);
});

it("정화하는 스레드가 뜨지 않으면 거절이 아니라 failed 다", async () => {
  const { handle, sanitize } = setUp();
  sanitize.mockRejectedValue(new Error("SVG 를 정화하는 스레드가 뜨지 않았다"));
  expect(await handle(LINKS)).toBe("failed");
  expect(logged[0]).toContain("svg.sanitizer_down");
});

it("앞의 SVG 가 끝나지 않으면 정화할 22초를 남기고 비켜난다", async () => {
  setUp();
  const startedAt = performance.now();
  /** 차례가 오지 않는 정화기. */
  const occupied: SanitizeSvg = async (_bytes, { maxWaitMs = Number.POSITIVE_INFINITY } = {}) => {
    await new Promise((resolve) => {
      setTimeout(resolve, Math.min(maxWaitMs, 15_000));
    });
    return { status: "busy" };
  };
  expect(await createSvgUploadHandler(occupied)(LINKS)).toBe("busy");
  // Convex 의 30초에서 정화의 22초를 빼고, 읽고 올릴 시간도 남긴다.
  expect(performance.now() - startedAt).toBeLessThan(5000);
});
