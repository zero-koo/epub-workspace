import type { VercelConfig } from "@vercel/config/v1";

// 값은 모두 리터럴로 적는다. 템플릿 문자열이나 상수가 있으면 GitHub 연동 배포가 "Dynamic values found in static properties" 로 빌드 전에 실패한다.
export const config: VercelConfig = {
  framework: null, // we configure the editor app's framework in apps/editor in Phase 4
  buildCommand: "sh packages/backend/scripts/vercel-build.sh",
  installCommand: "pnpm install --frozen-lockfile",
  outputDirectory: "apps/editor/.output",
};
