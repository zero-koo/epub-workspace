import { browserXmlAdapter } from "../src/browser.js";
import type { XmlElement, XmlErrorCode, XmlNode } from "../src/index.js";
import { XmlError } from "../src/index.js";
import { nodeXmlAdapter } from "../src/node.js";

export const ADAPTERS = [
  { platform: "node", adapter: nodeXmlAdapter },
  { platform: "browser", adapter: browserXmlAdapter },
] as const;

export function errorCodeOf(run: () => unknown): XmlErrorCode | "no error" {
  try {
    run();
  } catch (error) {
    if (error instanceof XmlError) {
      return error.code;
    }
    throw error;
  }
  return "no error";
}

/** 기대하는 트리를 짧게 적는다. 자식으로 준 글자는 `text` 노드가 된다. */
export function element(
  ns: string,
  name: string,
  attributes: XmlElement["attributes"] = [],
  children: readonly (XmlNode | string)[] = [],
): XmlElement {
  return {
    kind: "element",
    ns,
    name,
    attributes,
    children: children.map((child) =>
      typeof child === "string" ? { kind: "text", text: child } : child,
    ),
  };
}

export const attribute = (name: string, value: string, ns = "") => ({ ns, name, value });
