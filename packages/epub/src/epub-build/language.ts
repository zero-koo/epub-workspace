import { OpfError } from "../opf/error.js";
import { trimSpace } from "../space.js";
import { BuildError } from "./error.js";

/** RFC 5646 §2.1 의 `langtag` 와 `privateuse`. 등록된 태그인지는 보지 않는다. */
const LANGUAGE_TAG = new RegExp(
  [
    "^(?:(?:[a-z]{2,3}(?:-[a-z]{3}){0,3}|[a-z]{4,8})",
    "(?:-[a-z]{4})?",
    "(?:-(?:[a-z]{2}|[0-9]{3}))?",
    "(?:-(?:[a-z0-9]{5,8}|[0-9][a-z0-9]{3}))*",
    "(?:-[a-wyz0-9](?:-[a-z0-9]{2,8})+)*",
    "(?:-x(?:-[a-z0-9]{1,8})+)?",
    "|x(?:-[a-z0-9]{1,8})+)$",
  ].join(""),
  "iu",
);

/** 책의 언어를 EPUB 에 적을 태그로 고친다. `ko_KR` 은 흔한 표기지만 그대로 적으면 epubcheck 의 RSC-005 오류다. */
export function languageTag(language: string): string {
  const tag = trimSpace(language).replaceAll("_", "-");
  if (tag === "") {
    throw new OpfError("missing-language");
  }
  if (!LANGUAGE_TAG.test(tag)) {
    throw new BuildError("invalid-language");
  }
  return tag;
}
