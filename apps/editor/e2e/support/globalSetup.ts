import { shareStack } from "./it.js";
import { startStack } from "./stack/index.js";

/** 백엔드를 한 번 띄우고, 모든 테스트가 끝나면 끈다. */
// biome-ignore lint/style/noDefaultExport: Playwright 가 기본 내보내기를 부른다
export default async function setUp(): Promise<() => Promise<void>> {
  const { stop, ...address } = await startStack();
  shareStack(address);
  return stop;
}
