import { defineApp } from "convex/server";
import { v } from "convex/values";

// 모두 선택이다. 필수로 적으면 값이 없는 배포가 실패한다. 값이 꼭 필요한 함수가 쓸 때 확인한다.
export default defineApp({
  env: {
    BLOB_READ_WRITE_TOKEN: v.optional(v.string()),
    FILE_DELETION_PAUSED: v.optional(v.string()),
  },
});
