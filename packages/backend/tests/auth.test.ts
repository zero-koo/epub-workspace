import googleTest from "@convex-dev/auth/components/google/test";
import { sessionIdentity } from "@convex-dev/auth/test";
import {
  type FunctionArgs,
  type FunctionReference,
  getFunctionName,
  type HttpRouter,
} from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, components } from "../convex/_generated/api.js";
import { newBackend, twoAuthors } from "./fixtures.js";

const APP = "https://app.example";
const SITE = "https://backend.example/oauth/google";

type Backend = ReturnType<typeof newBackend>;
type Mutation = FunctionReference<"mutation", "public" | "internal">;

beforeEach(() => {
  // auth.ts 는 불러올 때 SITE_URL 을 읽는다.
  vi.resetModules();
  vi.stubEnv("SITE_URL", APP);
  // 컴포넌트가 보는 값이다. 배포에서는 convex.config.ts 의 `httpPrefix` 와 `env` 가 정한다.
  vi.stubEnv("CONVEX_SITE_URL", SITE);
  vi.stubEnv("CLIENT_ID", "client-id");
  vi.stubEnv("CLIENT_SECRET", "client-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const base64Url = (value: object) => {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};

/** Google 의 토큰 주소 대신 답한다. */
function answerAsGoogle(sub: string) {
  const claims = {
    iss: "https://accounts.google.com",
    aud: "client-id",
    sub,
    exp: Date.now() / 1000 + 60,
    email: `${sub}@example.com`,
    email_verified: true,
    name: "홍길동",
    picture: "https://example.com/face.png",
  };
  const idToken = `${base64Url({ alg: "none" })}.${base64Url(claims)}.`;
  vi.stubGlobal("fetch", async () => await Promise.resolve(Response.json({ id_token: idToken })));
}

/** 컴포넌트의 콜백을 부른다. `convex-test` 의 `t.fetch` 는 컴포넌트에 붙은 주소를 모른다. */
async function visitCallback(t: Backend, search: string): Promise<Response> {
  const load = googleTest.modules["../components/google/http.ts"] as () => Promise<{
    default: HttpRouter;
  }>;
  const [callback] = (await load()).default.lookup("/callback", "GET") ?? [];
  const { _handler: handle } = callback as unknown as {
    _handler: (ctx: object, request: Request) => Promise<Response>;
  };
  const provider = components.authGoogle.provider as unknown as Record<string, Mutation>;
  const runMutation = async (step: Mutation, args: FunctionArgs<Mutation>) => {
    const name = getFunctionName(step).replace("provider:", "");
    return await t.mutation(provider[name] as Mutation, args);
  };
  return await handle({ runMutation }, new Request(`${SITE}/callback${search}`));
}

/** 시작부터 끝까지 한 번 로그인한다. */
async function signIn(t: Backend, sub: string) {
  answerAsGoogle(sub);
  const { state } = await t.mutation(api.auth.startSignInWithGoogle, { redirectTo: `${APP}/in` });
  const response = await visitCallback(t, `?code=from-google&state=${state}`);
  const back = new URL(response.headers.get("Location") ?? "");
  const [code = ""] = back.searchParams.values();
  const result = await t.mutation(api.auth.completeSignInWithGoogle, { code, state });
  if (result.status !== "complete") {
    throw new Error("로그인하지 못했다");
  }
  return { tokens: result.tokens, as: t.withIdentity(sessionIdentity(result.tokens)) };
}

const allUsers = async (t: Backend) =>
  await t.run(async ({ db }) => await db.query("users").take(9));

describe("Google 로그인", () => {
  it("Google 로 보내는 주소에 클라이언트 id 와 콜백 주소가 있다", async () => {
    const { redirect } = await newBackend().mutation(api.auth.startSignInWithGoogle, {
      redirectTo: APP,
    });

    const { origin, searchParams } = new URL(redirect);
    expect(origin).toBe("https://accounts.google.com");
    expect(searchParams.get("client_id")).toBe("client-id");
    expect(searchParams.get("redirect_uri")).toBe(`${SITE}/callback`);
  });

  it("첫 로그인에 users 행이 하나 생기고 다시 로그인해도 늘지 않는다", async () => {
    const t = newBackend();

    const first = await signIn(t, "google-1");
    const again = await signIn(t, "google-1");

    const users = await allUsers(t);
    expect(users).toHaveLength(1);
    expect(await first.as.query(api.users.me, {})).toEqual(users[0]);
    expect(await again.as.query(api.users.me, {})).toEqual(users[0]);
  });

  it("Google 계정이 다르면 다른 작가다", async () => {
    const t = newBackend();

    const one = await signIn(t, "google-1");
    const other = await signIn(t, "google-2");

    expect(await allUsers(t)).toHaveLength(2);
    expect(one.tokens.userId).not.toBe(other.tokens.userId);
  });

  it("이메일, 이름, 사진을 users 에 남기지 않는다", async () => {
    const t = newBackend();
    await signIn(t, "google-1");

    const [user = {}] = await allUsers(t);

    expect(new Set(Object.keys(user))).toEqual(new Set(["_id", "_creationTime"]));
  });

  it("SITE_URL 이 아닌 곳으로는 돌려보내지 않는다", async () => {
    const start = newBackend().mutation(api.auth.startSignInWithGoogle, {
      redirectTo: "https://evil.example/in",
    });

    await expect(start).rejects.toThrow("allowedRedirectOrigins");
  });

  it("SITE_URL 이 없으면 로그인을 시작하지 못할 뿐 백엔드는 돈다", async () => {
    vi.stubEnv("SITE_URL", undefined);
    const t = newBackend();

    await expect(t.mutation(api.auth.startSignInWithGoogle, { redirectTo: APP })).rejects.toThrow(
      "allowedRedirectOrigins",
    );
    expect(await t.query(api.auth.isAuthenticated, {})).toBe(false);
  });
});

describe("users.me", () => {
  it("로그인한 작가 자신을 준다", async () => {
    const { author, stranger } = await twoAuthors();

    expect((await author.as.query(api.users.me, {}))?._id).toBe(author.id);
    expect((await stranger.as.query(api.users.me, {}))?._id).toBe(stranger.id);
  });

  it("로그아웃이면 예외 대신 null 이다", async () => {
    const { loggedOut } = await twoAuthors();

    expect(await loggedOut.query(api.users.me, {})).toBeNull();
  });

  it("로그아웃한 뒤에는 토큰이 남아 있어도 null 이다", async () => {
    const t = newBackend();
    const { tokens, as } = await signIn(t, "google-1");

    await as.mutation(api.auth.signOut, { refreshToken: tokens.refreshToken });

    expect(await as.query(api.users.me, {})).toBeNull();
    await expect(as.query(api.projects.list, {})).rejects.toMatchObject({
      data: { code: "unauthenticated" },
    });
  });
});
