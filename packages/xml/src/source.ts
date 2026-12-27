import { XHTML_ENTITIES } from "./entities.js";
import { XmlError } from "./error.js";
import { hasOnlyXmlChars, isNcName } from "./names.js";

/** 받아들이는 공개 DTD. 이름만 확인하고 버린다. 뒤에 오는 주소는 읽지도 요청하지도 않는다. */
const KNOWN_DTDS: ReadonlySet<string> = new Set([
  "-//W3C//DTD XHTML 1.1//EN",
  "-//W3C//DTD XHTML 1.0 Strict//EN",
  "-//W3C//DTD XHTML 1.0 Transitional//EN",
  "-//W3C//DTD XHTML 1.0 Frameset//EN",
  "-//W3C//DTD XHTML 1.1 plus MathML 2.0//EN",
  "-//W3C//DTD XHTML 1.1 plus MathML 2.0 plus SVG 1.1//EN",
  // potrace 가 적는 SVG 1.0 의 이름.
  "-//W3C//DTD SVG 20010904//EN",
  "-//W3C//DTD SVG 1.0//EN",
  "-//W3C//DTD SVG 1.1//EN",
  "-//W3C//DTD SVG 1.1 Basic//EN",
  "-//W3C//DTD SVG 1.1 Tiny//EN",
  "-//NISO//DTD ncx 2005-1//EN",
  "+//ISBN 0-9673008-1-9//DTD OEB 1.2 Document//EN",
  "+//ISBN 0-9673008-1-9//DTD OEB 1.2 Package//EN",
]);

const LEGACY_COMPAT = "about:legacy-compat";

const BOM = /^\u{FEFF}/u;

const DECLARATION =
  /^<\?xml[ \t\r\n]+version[ \t\r\n]*=[ \t\r\n]*(?:"1\.\d+"|'1\.\d+')(?:[ \t\r\n]+encoding[ \t\r\n]*=[ \t\r\n]*(?:"[A-Za-z][\w.-]*"|'[A-Za-z][\w.-]*'))?(?:[ \t\r\n]+standalone[ \t\r\n]*=[ \t\r\n]*(?:"(?:yes|no)"|'(?:yes|no)'))?[ \t\r\n]*\?>/u;

const LINE_BREAK = /\r\n?/gu;

/**
 * 뗀 선언 자리에 두는 빈 주석. 이것이 없으면 뒤에 남은 두 번째 선언이나 BOM 이 글의 맨 앞에 와서
 * 파서가 옳은 것으로 읽는다. 루트 밖의 주석이라 트리에는 남지 않는다.
 */
const START_MARK = "<!---->";

const INSTRUCTION_TARGET = /^<\?(?<target>[^\s?]*)(?:\s|\?>)/u;

const PROLOG_MISC = /[ \t\r\n]+|<!--[\s\S]*?-->|<\?[\s\S]*?\?>/uy;

const DOCTYPE =
  /<!DOCTYPE[ \t\r\n]+(?<name>[^\s<>[\]"'&]+)(?:[ \t\r\n]+(?:PUBLIC[ \t\r\n]+(?<publicId>"[^"<>&]*"|'[^'<>&]*')[ \t\r\n]+(?:"[^"]*"|'[^']*')|SYSTEM[ \t\r\n]+(?<systemId>"[^"]*"|'[^']*')))?[ \t\r\n]*>/uy;

/**
 * 엔티티를 풀지 않는 구간(주석, CDATA, 처리 명령)과 `<!`, 이름 엔티티를 앞에서부터 하나씩 집는다.
 * 닫히지 않은 구간은 끝까지 삼킨다. 그러지 않으면 `<!--` 를 되풀이한 입력에서 시간이 제곱으로 는다.
 */
const TOKEN =
  /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<\?[\s\S]*?(?:\?>|$)|<!|&(?<entity>[A-Za-z][A-Za-z0-9]*);/gu;

const PREDEFINED: ReadonlySet<string> = new Set(["amp", "lt", "gt", "quot", "apos"]);

/**
 * 파서에 넘길 글을 만든다. XML 선언과 DOCTYPE 을 떼고 이름 엔티티를 숫자 참조로 바꾼다.
 *
 * 브라우저와 Node 의 파서가 DTD 와 이름 엔티티를 다르게 다루므로 파서가 보기 전에 여기서 끝낸다.
 * 지나간 글에는 DTD 가 없어서 엔티티 폭발과 외부 요청이 일어날 자리가 없다.
 */
export function prepareSource(source: string): string {
  if (!hasOnlyXmlChars(source)) {
    throw new XmlError("malformed");
  }
  // 글로 받았으니 이미 해독이 끝났다. 선언의 `encoding` 은 뜻이 없다.
  // WebKit 은 CDATA 속의 CR 을 LF 로 바꾸지 않아 줄바꿈도 여기서 맞춘다.
  const body = source.replace(BOM, "").replace(DECLARATION, "").replaceAll(LINE_BREAK, "\n");
  return START_MARK + resolveEntities(dropDoctype(body));
}

function dropDoctype(body: string): string {
  let at = 0;
  PROLOG_MISC.lastIndex = 0;
  while (PROLOG_MISC.test(body)) {
    at = PROLOG_MISC.lastIndex;
  }
  if (!body.startsWith("<!DOCTYPE", at)) {
    return body;
  }
  DOCTYPE.lastIndex = at;
  const groups = DOCTYPE.exec(body)?.groups;
  if (!(groups && isKnownDoctype(groups))) {
    throw new XmlError("doctype");
  }
  return body.slice(0, at) + body.slice(DOCTYPE.lastIndex);
}

function isKnownDoctype(groups: Record<string, string | undefined>): boolean {
  const { name = "", publicId, systemId } = groups;
  if (!isNcName(name)) {
    return false;
  }
  if (publicId !== undefined) {
    return KNOWN_DTDS.has(publicId.slice(1, -1).trim().replaceAll(/\s+/gu, " "));
  }
  return systemId === undefined || systemId.slice(1, -1) === LEGACY_COMPAT;
}

function resolveEntities(body: string): string {
  return body.replaceAll(TOKEN, (token, entity: string | undefined, at: number) => {
    if (entity !== undefined) {
      return resolveEntity(token, entity);
    }
    if (token === "<!" && body.startsWith("<!DOCTYPE", at)) {
      throw new XmlError("doctype");
    }
    if (!isWellFormedSection(token)) {
      throw new XmlError("malformed");
    }
    return token;
  });
}

function resolveEntity(token: string, name: string): string {
  if (PREDEFINED.has(name)) {
    return token;
  }
  const reference = XHTML_ENTITIES.get(name);
  if (reference === undefined) {
    throw new XmlError("entity");
  }
  return reference;
}

/** 주석, CDATA, 처리 명령 가운데 파서에 맡길 수 없는 것을 거른다. */
function isWellFormedSection(token: string): boolean {
  if (token.startsWith("<!--")) {
    // WebKit 의 파서는 닫지 않은 주석을 되풀이한 입력에서 시간이 제곱으로 는다.
    return token.indexOf("--", "<!--".length) === token.length - "-->".length;
  }
  if (token.startsWith("<?")) {
    // 이름에 콜론이나 물음표가 든 것은 파서마다 봐주는 정도가 다르다.
    return isNcName(INSTRUCTION_TARGET.exec(token)?.groups?.target ?? "");
  }
  return token !== "<!";
}
