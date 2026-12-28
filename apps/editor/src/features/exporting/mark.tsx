import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useLiveQuery } from "../../lib/liveQuery.js";
import { isRunning } from "./exportRow.js";

/** 내보내는 동안 「내보내기」 버튼에 붙는 점. 창이 닫혀 있어도 보인다. 다른 책을 열면 `key` 를 바꾼다. */
export function ExportingMark({ projectId }: { projectId: Id<"projects"> }) {
  const { value: rows } = useLiveQuery(api.exports.list, { projectId });
  return rows?.some(({ progress }) => isRunning(progress)) ? (
    <span className="inline-block size-2 shrink-0 rounded-full bg-current">
      <span className="sr-only">내보내는 중</span>
    </span>
  ) : null;
}
