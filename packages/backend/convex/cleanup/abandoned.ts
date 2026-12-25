import { internalMutation } from "../_generated/server.js";

/** 올리고 등록하지 않은 파일을 `deleting` 으로 바꾼다(docs/ARCHITECTURE.md §5.7). 아직 아무것도 하지 않는다. */
export const run = internalMutation({
  args: {},
  handler: () => null,
});
