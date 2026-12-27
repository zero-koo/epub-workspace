import authGoogle from "@convex-dev/auth/components/google/convex.config.js";
import auth from "@convex-dev/auth/convex.config.js";
import { defineApp } from "convex/server";
import { v } from "convex/values";
import { env } from "./_generated/server.js";

// `env` 의 타입이 이 파일에서 나온다. 타입을 적지 않으면 서로를 참조한다.
const hasGoogleClient: boolean =
  env.AUTH_GOOGLE_CLIENT_ID !== undefined && env.AUTH_GOOGLE_CLIENT_SECRET !== undefined;

// Google 컴포넌트의 변수는 필수이고, Convex 는 필수 변수에 선택 변수를 잇지 못하게 한다. 그래서 값이 있는 배포에서만
// 필수로 적는다. 값을 바로 넘기면 비밀 값이 `convex deploy --verbose` 의 출력에 남는다.
const googleVariable = hasGoogleClient ? v.string() : v.optional(v.string());

// 모두 선택이다. 필수로 적으면 값이 없는 배포가 실패한다. 값이 꼭 필요한 함수가 쓸 때 확인한다.
const app = defineApp({
  env: {
    AUTH_GOOGLE_CLIENT_ID: googleVariable,
    AUTH_GOOGLE_CLIENT_SECRET: googleVariable,
    BLOB_READ_WRITE_TOKEN: v.optional(v.string()),
    FILE_DELETION_PAUSED: v.optional(v.string()),
    SITE_URL: v.optional(v.string()),
    WORKER_SECRET: v.optional(v.string()),
    WORKER_URL: v.optional(v.string()),
  },
});

/** 값이 있으면 위에서 필수로 적었지만 타입에는 선택으로 남는다. */
const required = <Ref>(ref: Ref) => ref as Ref & { __envVarType: string };

app.use(auth);
app.use(authGoogle, {
  // Google 에 등록하는 콜백 주소가 여기서 정해진다: `<배포의 .convex.site 주소>/oauth/google/callback`
  httpPrefix: "/oauth/google",
  env: hasGoogleClient
    ? {
        CLIENT_ID: required(app.env.AUTH_GOOGLE_CLIENT_ID),
        CLIENT_SECRET: required(app.env.AUTH_GOOGLE_CLIENT_SECRET),
      }
    : // 로그인하면 Google 로 가는 주소에 `client_id=not-set` 이 보인다.
      { CLIENT_ID: "not-set", CLIENT_SECRET: "not-set" },
});

export default app;
