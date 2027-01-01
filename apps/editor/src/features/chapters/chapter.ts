import type { Doc } from "@epub/backend/convex/_generated/dataModel.js";

export type Chapter = Doc<"chapters">;

/** 챕터나 부의 이름. */
export const titleOf = ({ title }: Pick<Chapter, "title">): string => title || "제목 없음";
