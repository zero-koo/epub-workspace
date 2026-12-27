import type { VercelConfig } from "@vercel/config/v1";

// 값은 모두 리터럴로 적는다(루트의 vercel.ts 와 같은 이유). CSP 의 뜻은 ADR-0013 에 있다.
// 루트 디렉터리(apps/preview)와 Node 24 는 Vercel 의 프로젝트 설정에만 있다.
export const config: VercelConfig = {
  framework: null,
  installCommand: "pnpm install --frozen-lockfile --filter @epub/preview...",
  buildCommand: "pnpm run build",
  outputDirectory: "dist",
  // main 만 배포한다. 계정 전체가 하루 100번을 나눠 쓴다.
  git: { deploymentEnabled: { "**": false, main: true } },
  headers: [
    {
      source: "/(.*)",
      headers: [
        {
          key: "Content-Security-Policy",
          value:
            "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src https://vnvgt6tsgaakr9dd.private.blob.vercel-storage.com; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors https://epub-editor-eight.vercel.app",
        },
        { key: "X-Content-Type-Options", value: "nosniff" },
      ],
    },
  ],
};
