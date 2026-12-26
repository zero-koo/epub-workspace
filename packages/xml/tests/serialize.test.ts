// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { MAX_DEPTH, NS, type XmlElement, type XmlNode } from "../src/index.js";
import { ADAPTERS, attribute, element, errorCodeOf } from "./adapters.js";

const UNSERIALIZABLE: readonly [title: string, child: XmlNode][] = [
  ["제어 문자가 든 글", { kind: "text", text: "a\u000Bb" }],
  ["짝 없는 서로게이트가 든 글", { kind: "text", text: "\uD83D" }],
  ["제어 문자가 든 속성값", element("", "a", [attribute("b", "\u0000")])],
  ["빈칸이 든 요소 이름", element("", "a b")],
  ["접두사가 붙은 속성 이름", element("", "a", [attribute("epub:type", "toc")])],
  ["속성으로 적은 xmlns", element("", "a", [attribute("xmlns", "u")])],
  ["xmlns 이름공간의 속성", element("", "a", [attribute("b", "u", NS.xmlns)])],
  ["같은 속성 둘", element("", "a", [attribute("b", "1"), attribute("b", "2")])],
  ["URI 가 아닌 이름공간", element("a b", "a")],
  ["xml:space 의 모르는 값", element("", "a", [attribute("space", "x", NS.xml)])],
  ["parsererror 요소", element("", "parsererror")],
  ["-- 가 든 주석", { kind: "comment", text: "a--b" }],
  ["- 로 끝나는 주석", { kind: "comment", text: "a-" }],
  ["?> 가 든 처리 명령", { kind: "instruction", target: "a", data: "?>" }],
  ["이름이 xml 인 처리 명령", { kind: "instruction", target: "XML", data: "" }],
];

const nested = (depth: number) =>
  Array.from({ length: depth - 1 }).reduce<XmlElement>(
    (child) => element("", "b", [], [child]),
    element("", "b"),
  );

describe.each(ADAPTERS)("serializeXML ($platform)", ({ adapter: { parseXML, serializeXML } }) => {
  it("선언을 붙이고 속성의 순서와 NFD 글자를 그대로 쓴다", () => {
    const nfd = "글".normalize("NFD");
    const tree = element(
      NS.xhtml,
      "html",
      [attribute("lang", "ko"), attribute("id", nfd)],
      [
        element(NS.xhtml, "p", [attribute("type", "z3998:poem", NS.epub)], [nfd]),
        element(NS.xhtml, "br"),
      ],
    );
    expect(serializeXML(tree)).toBe(
      `<?xml version="1.0" encoding="UTF-8"?>\n<html xmlns="${NS.xhtml}" xmlns:epub="${NS.epub}" lang="ko" id="${nfd}"><p epub:type="z3998:poem">${nfd}</p><br/></html>`,
    );
    expect(parseXML(serializeXML(tree))).toStrictEqual(tree);
  });

  it("읽을 수 있는 깊이까지만 쓴다", () => {
    expect(parseXML(serializeXML(nested(MAX_DEPTH)))).toStrictEqual(nested(MAX_DEPTH));
    expect(errorCodeOf(() => serializeXML(nested(20_000)))).toBe("unserializable");
  });

  it.each(UNSERIALIZABLE)("깨진 XML 을 쓰지 않고 예외를 던진다: %s", (_, child) => {
    expect(errorCodeOf(() => serializeXML(element("", "p", [], [child])))).toBe("unserializable");
  });
});
