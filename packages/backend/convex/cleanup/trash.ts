import { internalMutation } from "../_generated/server.js";

/** 30일 지난 휴지통 프로젝트를 `purging` 으로 바꾼다(docs/ARCHITECTURE.md §5.7). 아직 아무것도 하지 않는다. */
export const run = internalMutation({
  args: {},
  handler: () => null,
});
