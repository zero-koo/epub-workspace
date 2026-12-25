import { internalMutation } from "../_generated/server.js";

/** 시각이 된 `deleting` 파일을 Blob 에서 지운다(docs/ARCHITECTURE.md §5.7). 아직 아무것도 하지 않는다. */
export const run = internalMutation({
  args: {},
  handler: () => null,
});
