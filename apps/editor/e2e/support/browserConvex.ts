// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import type { Page } from "@playwright/test";
import type { ConvexClient } from "convex/browser";
import {
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  getFunctionName,
} from "convex/server";
import { ConvexError } from "convex/values";

type Kind = "action" | "mutation" | "query";
type Call<K extends Kind> = <Ref extends FunctionReference<K>>(
  ref: Ref,
  args: FunctionArgs<Ref>,
) => Promise<FunctionReturnType<Ref>>;

/** 페이지 안에서 도는 Convex 클라이언트. 앱의 출처와 CSP 를 그대로 받고, `localStorage` 의 토큰으로 로그인한다. */
export interface BrowserConvex {
  query: Call<"query">;
  mutation: Call<"mutation">;
  action: Call<"action">;
  /** 서명 주소로 올리고 HTTP 상태를 준다. */
  upload: (url: string, bytes: Uint8Array) => Promise<number>;
  download: (url: string) => Promise<{ status: number; bytes: Uint8Array }>;
  /** 구독이 이어져 있는지. */
  isConnected: () => Promise<boolean>;
}

/** 페이지의 전역에 두는 것. */
interface PageGlobals {
  convex: typeof import("convex/browser");
  testClient: ConvexClient;
}

const BUNDLE = createRequire(import.meta.url)
  .resolve("convex/browser")
  .replace(/dist\/.*$/u, "dist/browser.bundle.js");

/** 앱을 연 뒤에 부른다. 다른 주소로 옮기면 다시 부른다. */
export async function browserConvex(page: Page, convexUrl: string): Promise<BrowserConvex> {
  await page.evaluate(`${await readFile(BUNDLE, "utf8")}\nglobalThis.convex = convex;`);
  await page.evaluate((url) => {
    const token = Object.entries(localStorage).find(([key]) => key.startsWith("__convexAuthJWT_"));
    const globals = globalThis as unknown as PageGlobals;
    globals.testClient = new globals.convex.ConvexClient(url);
    globals.testClient.setAuth(() => Promise.resolve(token?.[1]));
  }, convexUrl);

  const call =
    (kind: Kind) =>
    async (ref: FunctionReference<Kind>, args: object): Promise<never> => {
      const answer = await page.evaluate(
        async ([functionKind, name, given]) => {
          try {
            const { testClient } = globalThis as unknown as {
              testClient: Record<Kind, (name: string, args: object) => Promise<unknown>>;
            };
            return { value: await testClient[functionKind](name, given) };
          } catch (error) {
            // 오류의 글에는 함수의 인자가 섞일 수 있어 코드만 옮긴다.
            return { failure: error instanceof Error && "data" in error && error.data };
          }
        },
        [kind, getFunctionName(ref), args] as const,
      );
      if ("failure" in answer) {
        throw answer.failure
          ? new ConvexError(answer.failure as { code: string })
          : new Error(`${getFunctionName(ref)} 가 실패했다`);
      }
      return answer.value as never;
    };

  return {
    query: call("query"),
    mutation: call("mutation"),
    action: call("action"),
    isConnected: async () =>
      await page.evaluate(
        () =>
          (globalThis as unknown as PageGlobals).testClient.client.connectionState()
            .isWebSocketConnected,
      ),
    upload: async (url, bytes) =>
      await page.evaluate(
        async ([to, body]) =>
          (await fetch(to, { method: "PUT", body: Uint8Array.from(body) })).status,
        [url, [...bytes]] as const,
      ),
    download: async (url) => {
      const { status, bytes } = await page.evaluate(async (from) => {
        const response = await fetch(from);
        return {
          status: response.status,
          bytes: [...new Uint8Array(await response.arrayBuffer())],
        };
      }, url);
      return { status, bytes: Uint8Array.from(bytes) };
    },
  };
}
