import type { Infer } from "convex/values";
import { literals } from "convex-helpers/validators";

/**
 * 작업자가 알리는 하드 실패의 이유. 오류의 글에는 원고나 파일 이름이 섞일 수 있어 정해진 값만 받는다.
 *
 * `zip-`, `opf-`, `xml-` 은 `ZipError`, `OpfError`, `XmlError` 의 코드 앞에 붙인 것이다. `EpubError` 의 코드는 그대로다.
 * `EpubError` 와 `ZipError` 의 코드를 빠뜨리면 imports.test.ts 의 타입 검사가 막는다. 나머지 둘은 읽을 때 나오는 것만 있다.
 */
export const reportedErrorValidator = literals(
  "file-too-large",
  "not-epub",
  "bad-container",
  "drm-protected",
  "vertical-writing",
  "document-too-large",
  "text-too-large",
  "chapters-too-large",
  "no-chapters",
  "zip-corrupt",
  "zip-duplicate-path",
  "zip-too-compressed",
  "zip-too-large",
  "zip-too-many-entries",
  "zip-unsafe-path",
  "zip-unsupported",
  "opf-malformed",
  "opf-remote-resource",
  "opf-unsafe-path",
  "xml-malformed",
  "xml-doctype",
  "xml-entity",
  // 읽은 바이트의 ETag 가 등록한 값과 다르거나 원본을 읽지 못했다.
  "source-changed",
  "source-unreadable",
  "too-many-chapters",
  "file-quota-exceeded",
  // 위에 없는 모든 것. 작업자의 버그이거나 잠깐의 장애다.
  "internal-error",
);
export type ReportedError = Infer<typeof reportedErrorValidator>;
