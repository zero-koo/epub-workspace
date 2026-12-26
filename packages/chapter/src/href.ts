/**
 * `https:e.com` 은 브라우저가 고쳐 읽지만 EPUB 안에서는 책 속의 파일을 가리킨다. 그래서 `//` 까지 본다. 대괄호는 호스트가 IPv6 일
 * 때만 앞부분에 올 수 있다.
 */
const LINK =
  /^(?<start>https?:\/\/(?:[^/?#\\@[\]]*@)?(?:\[[\da-f:.]+\](?::\d*)?|[^/?#\\@[\]]+)(?=[/?#\\]|$)|mailto:(?=.))(?<rest>.*)$/isu;

/** RFC 3987 이 주소에 허락하지 않는 글자. 대괄호는 앞부분에 올 수 있어 따로 본다. */
const FORBIDDEN =
  /%(?![0-9A-Fa-f]{2})|[\s"<>\\^`{|}\p{Cc}\p{Co}\p{Noncharacter_Code_Point}\uFFF0-\uFFFD]/gu;
/** `https://.com` 처럼 빈 칸이 있는 호스트. `new URL()` 은 받아들인다. */
const EMPTY_LABEL = /^\.|\.\./u;
const BRACKET = /[[\]]/gu;

/**
 * EPUB 에 적을 수 있는 링크 주소. 링크로 쓸 수 없으면 `undefined` 다.
 *
 * `new URL()` 은 `?a[]=1` 이나 `100%` 를 받아들이지만 epubcheck 는 오류로 본다. 그런 글자는 퍼센트로 바꿔 적는다.
 */
export function writableHref(href: string): string | undefined {
  const { start, rest } = LINK.exec(href.trim())?.groups ?? {};
  if (start === undefined || rest === undefined) {
    return;
  }
  const [address = "", ...fragment] = rest.replaceAll(BRACKET, encodeURIComponent).split("#");
  const hash = fragment.length > 0 ? `#${fragment.join("%23")}` : "";
  const written = `${start}${address}${hash}`.replaceAll(FORBIDDEN, encodeURIComponent);
  return URL.canParse(written) && !EMPTY_LABEL.test(new URL(written).hostname)
    ? written
    : undefined;
}
