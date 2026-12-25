import { internalMutation } from "../_generated/server.js";

/** 30일 지난 고아 이미지를 지운다(docs/ARCHITECTURE.md §5.7). 아직 아무것도 하지 않는다. */
export const run = internalMutation({
  args: {},
  handler: () => null,
});
