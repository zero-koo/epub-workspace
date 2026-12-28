import { PROJECT_LIMIT } from "../../lib/limits.js";
import { errorCode, errorMessage } from "../../lib/messages.js";

/** 되살리지 못한 까닭. 자리가 없을 때의 문구는 새로 만들 때와 다르다(docs/SCREENS.md §6). */
export const restoreFailure = (error: unknown): string =>
  errorCode(error) === "project-limit-reached"
    ? `책은 ${PROJECT_LIMIT}권까지 둘 수 있습니다. 다른 책을 휴지통으로 옮긴 뒤 되살려 주세요.`
    : errorMessage(error);
