/** 올리기 전에 아는 거절. 서버는 하나라도 어긋나면 묶음을 모두 거절하므로 먼저 골라낸다(docs/ARCHITECTURE.md §8.1). */

import type { ErrorCode } from "../../lib/messages.js";

/** 서버의 `UPLOAD_RULES.image` 와 같다. 서버의 파일은 브라우저에서 읽을 수 없어 테스트가 견준다. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"];
export const MAX_IMAGE_BYTES = 10_000_000;
/** 한 번에 예약하고 등록하는 수. */
export const MAX_FILES = 50;

export function refusalOf({ type, size }: Pick<File, "size" | "type">): ErrorCode | null {
  if (!IMAGE_TYPES.includes(type)) {
    return "file-type-not-allowed";
  }
  if (size === 0) {
    return "file-empty";
  }
  return size > MAX_IMAGE_BYTES ? "file-too-large" : null;
}

const PERMANENT: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  "file-type-not-allowed",
  "file-empty",
  "invalid-file-size",
  "file-too-large",
  "file-type-mismatch",
  "image-size-unknown",
  "image-too-many-pixels",
  "svg-rejected",
  "too-many-files",
]);

/** 같은 파일로 다시 해도 답이 같다. */
export const isPermanent = (code: ErrorCode): boolean => PERMANENT.has(code);
