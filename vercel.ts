import type { VercelConfig } from "@vercel/config/v1";

// 값은 모두 리터럴로 적는다. 템플릿 문자열이나 상수가 있으면 GitHub 연동 배포가 "Dynamic values found in static properties" 로 빌드 전에 실패한다.
export const config: VercelConfig = {
  framework: null,
  buildCommand: "sh packages/backend/scripts/vercel-build.sh",
  installCommand: "pnpm install --frozen-lockfile",
  outputDirectory: "apps/editor/dist/client",
  // 파일이 아닌 주소는 화면이 읽는다(ADR-0027). 없는 assets 까지 셸로 답하면 옛 화면이 HTML 을 스크립트로 읽는다.
  rewrites: [{ source: "/((?!assets/).*)", destination: "/_shell.html" }],
  // 나머지 CSP 는 빌드가 셸의 <meta> 에 적는다. 여기에 더 적으면 두 정책이 모두 걸려 셸의 스크립트가 막힌다.
  headers: [
    {
      source: "/(.*)",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    },
  ],
  // main 만 배포한다. SITE_URL 이 하나라 미리보기에서는 로그인할 수 없고, 계정 전체가 하루 100번을 나눠 쓴다.
  git: { deploymentEnabled: { "**": false, main: true } },
};
