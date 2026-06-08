import { type VercelConfig } from "@vercel/config/v1";

export const config: VercelConfig = {
  framework: null, // we configure the editor app's framework in apps/editor in Phase 4
  buildCommand: "pnpm build",
  installCommand: "pnpm install --frozen-lockfile",
  outputDirectory: "apps/editor/.output",
};
