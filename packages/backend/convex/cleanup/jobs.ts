import { internalMutation } from "../_generated/server.js";

/** 마감이 지난 가져오기와 내보내기를 실패로 처리한다(docs/ARCHITECTURE.md §5.7). 아직 아무것도 하지 않는다. */
export const run = internalMutation({
  args: {},
  handler: () => null,
});
