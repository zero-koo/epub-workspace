import type { VercelConfig } from "@vercel/config/v1";

// 값은 모두 리터럴로 적는다(루트의 vercel.ts 와 같은 이유). 리전, 시간, 메모리는 scripts/lib/bundle.ts 에 있다.
// 루트 디렉터리(apps/worker), Node 24, 미리보기 끄기, 「Skip unaffected projects」는 Vercel 의 프로젝트 설정에만 있다.
export const config: VercelConfig = {
  framework: null,
  installCommand: "pnpm install --frozen-lockfile --filter @epub/worker...",
  buildCommand: "node scripts/bundle.ts",
  ignoreCommand: "node scripts/skip-deploy.ts",
  // main 만 배포한다. 계정 전체가 하루 100번을 나눠 쓴다. 맞는 규칙 가운데 하나라도 true 면 배포한다.
  git: { deploymentEnabled: { "**": false, main: true } },
};
