const START =
  "A-Z_a-z\\u{C0}-\\u{D6}\\u{D8}-\\u{F6}\\u{F8}-\\u{2FF}\\u{370}-\\u{37D}\\u{37F}-\\u{1FFF}\\u{200C}\\u{200D}\\u{2070}-\\u{218F}\\u{2C00}-\\u{2FEF}\\u{3001}-\\u{D7FF}\\u{F900}-\\u{FDCF}\\u{FDF0}-\\u{FFFD}\\u{10000}-\\u{EFFFF}";

const NC_NAME = new RegExp(
  `^[${START}][${START}\\-.0-9\\u{B7}\\u{300}-\\u{36F}\\u{203F}\\u{2040}]*$`,
  "u",
);

const FORBIDDEN_CHAR = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/u;

/** 콜론이 없는 XML 이름(Namespaces in XML 의 NCName). */
export const isNcName = (name: string) => NC_NAME.test(name);

/** XML 1.0 이 허락하는 글자뿐인가. 제어 문자와 짝 없는 서로게이트가 걸린다. */
export const hasOnlyXmlChars = (text: string) => !FORBIDDEN_CHAR.test(text);

/**
 * 이름공간으로 받는 URI(RFC 3986). Chrome 과 WebKit 이 URI 가 아닌 이름공간을 거절하므로 모두 거절한다.
 * 빈 글자는 이름공간이 없다는 뜻이다.
 */
const NAMESPACE_URI =
  /^(?:[A-Za-z][A-Za-z0-9+.-]*:|(?![^/?#]*:))(?:\/\/(?:[\w.~!$&'()*+,;=@-]|%[0-9A-Fa-f]{2})*(?::\d{0,5})?(?=[/?#]|$)|(?!\/\/))(?:[\w.~!$&'()*+,;=:@/?-]|%[0-9A-Fa-f]{2})*(?:#(?:[\w.~!$&'()*+,;=:@/?-]|%[0-9A-Fa-f]{2})*)?$/u;

export const isNamespaceUri = (uri: string) => NAMESPACE_URI.test(uri);
