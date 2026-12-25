import { internalMutation } from "../_generated/server.js";

/** 단계별 보존을 벗어난 자동 저장을 지운다(docs/ARCHITECTURE.md §5.7). 아직 아무것도 하지 않는다. */
export const run = internalMutation({
  args: {},
  handler: () => null,
});
