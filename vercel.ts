import type { VercelConfig } from "@vercel/config/v1";

// Vercel 은 출력 폴더가 없거나 비어 있으면 빌드를 실패시킨다. 편집기 앱이 생기면(Phase 4) 이 줄은 하는 일이 없으니 지운다.
const placeholder =
  "[ -f apps/editor/package.json ] || { mkdir -p apps/editor/.output && printf 'User-agent: *\\nDisallow: /\\n' > apps/editor/.output/robots.txt; }";

export const config: VercelConfig = {
  framework: null, // we configure the editor app's framework in apps/editor in Phase 4
  buildCommand: `sh packages/backend/scripts/vercel-build.sh && { ${placeholder}; }`,
  installCommand: "pnpm install --frozen-lockfile",
  outputDirectory: "apps/editor/.output",
};
