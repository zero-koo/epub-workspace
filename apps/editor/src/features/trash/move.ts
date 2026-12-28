import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useMutation } from "convex/react";
import { saveBook } from "../writing/session.js";

/** 책을 휴지통으로 옮긴다. 옮긴 뒤에는 저장할 곳이 없으므로 쓰던 글을 먼저 저장한다. */
export function useMoveToTrash(): (projectId: Id<"projects">) => Promise<void> {
  const move = useMutation(api.trash.move);
  return async (projectId) => {
    await saveBook(projectId);
    await move({ projectId });
  };
}
