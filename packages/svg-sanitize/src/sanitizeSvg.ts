// biome-ignore-all lint/correctness/noNodejsModules: SVG 를 정화하는 작업자는 Node 에서 돈다(ADR-0021)
import { setImmediate } from "node:timers/promises";
import { NS, XmlError } from "@epub/xml";
import { nodeXmlAdapter } from "@epub/xml/node";
import { SvgError } from "./error.js";
import { assertExpansion, assertMarkup, assertSize } from "./limits.js";
import { prune } from "./prune.js";
import { purify } from "./purify.js";
import { localize } from "./references.js";

/**
 * SVG 파일에서 스크립트와 파일 밖을 가리키는 주소를 뺀다(docs/ARCHITECTURE.md §11). Node 에서만 돈다.
 *
 * 결과는 UTF-8 로 적은 XML 이고, 다시 정화해도 바이트까지 같다. 정화할 수 없으면 `SvgError` 를 던진다.
 *
 * jsdom 이 만든 문서는 이벤트 루프가 한 번 돌아야 메모리에서 풀린다. 그래서 파일마다 한 번 돌고 시작한다.
 */
export async function sanitizeSvg(bytes: Uint8Array): Promise<Uint8Array> {
  await setImmediate();
  try {
    assertSize(bytes);
    const source = decode(bytes);
    assertMarkup(source);
    const root = nodeXmlAdapter.parseXML(source);
    if (root.ns !== NS.svg || root.name !== "svg") {
      throw new SvgError("not-svg");
    }
    const cleaned = localize(purify(prune(root)));
    assertExpansion(cleaned);
    const output = nodeXmlAdapter.serializeXML(cleaned);
    const encoded = new TextEncoder().encode(output);
    // 이스케이프로 글이 늘 수 있다. 상한을 넘은 결과는 다시 정화할 수 없다.
    assertSize(encoded);
    assertMarkup(output);
    return encoded;
  } catch (error) {
    throw toSvgError(error);
  }
}

function toSvgError(error: unknown): SvgError {
  if (error instanceof SvgError) {
    return error;
  }
  if (error instanceof XmlError) {
    return new SvgError(error.code);
  }
  // CSS 의 겹친 괄호나 규칙이 호출 스택을 넘긴 것.
  return new SvgError(error instanceof RangeError ? "too-complex" : "failed");
}

/** 바이트로 UTF-16 을 알아보고 나머지는 UTF-8 로 읽는다. 다른 인코딩은 받지 않는다. */
function decode(bytes: Uint8Array): string {
  const [first, second] = bytes;
  const isUtf16 = (first === 0xff && second === 0xfe) || (first === 0xfe && second === 0xff);
  const encoding = isUtf16 ? `utf-16${first === 0xff ? "le" : "be"}` : "utf-8";
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    // biome-ignore lint/style/useErrorCause: SvgError 는 원래 오류를 담지 않는다
    throw new SvgError("malformed");
  }
}
