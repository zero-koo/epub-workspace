import { internalMutation } from "../_generated/server.js";

/** 지운 챕터의 남은 버전과 본문을 지운다(docs/ARCHITECTURE.md §5.7). 아직 아무것도 하지 않는다. */
export const run = internalMutation({
  args: {},
  handler: () => null,
});
