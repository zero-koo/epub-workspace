/** 화면이 알리는 카운터(docs/SCREENS.md §15). 로그 한 줄만 남기고 데이터베이스에 쓰지 않는다. */

import { v } from "convex/values";
import { MAX_CHAPTERS } from "./chapters.js";
import { record as log } from "./log.js";
import { ownerMutation } from "./owner.js";

/** 숫자를 자르는 것은 화면의 버그나 지어낸 값이 합계를 망치지 않게 하려는 것이다. */
const MAX_DELAY_MS = 24 * 60 * 60 * 1000;

/** 0 부터 `max` 까지의 정수로 자른다. 숫자가 아닌 값(`NaN`)은 0 이다. */
const clamp = (value: number, max: number) => Math.round(Math.min(Math.max(value, 0), max)) || 0;

/** 정해진 이벤트와 숫자, 참거짓만 받는다. 글자를 받는 필드를 더하면 감사 테스트가 막는다. */
export const record = ownerMutation({
  args: v.union(
    v.object({
      event: v.literal("editor.saves_delayed"),
      chapters: v.number(),
      oldestMs: v.number(),
    }),
    v.object({ event: v.literal("editor.restore_offered"), serverAhead: v.boolean() }),
  ),
  handler: (ctx, given): null => {
    const userId = ctx.owner._id;
    if (given.event === "editor.saves_delayed") {
      const { event, chapters, oldestMs } = given;
      log({
        ...{ event, userId },
        chapters: clamp(chapters, MAX_CHAPTERS),
        oldestMs: clamp(oldestMs, MAX_DELAY_MS),
      });
    } else {
      const { event, serverAhead } = given;
      log({ event, userId, serverAhead });
    }
    return null;
  },
});
