// @vitest-environment jsdom
import {
  array,
  assert,
  constantFrom,
  letrec,
  oneof,
  option,
  property,
  record,
  stringMatching,
  tuple,
  uniqueArray,
} from "fast-check";
import { describe, expect, it } from "vitest";
import { NS, type XmlElement, type XmlNode } from "../src/index.js";
import { ADAPTERS } from "./adapters.js";

const RUNS = { numRuns: 500 };

/** 글을 XML 로 적는 여러 방법. 같은 글자도 날것, 숫자 참조, 이름 엔티티, CDATA 로 섞어 적는다. */
const textSource = array(
  oneof(
    constantFrom(
      " ",
      "\n",
      "\r\n",
      "\t",
      "가",
      "나".normalize("NFD"),
      "e\u0301",
      "\u0338",
      " >",
      "]",
      "'",
      "\u{1F600}",
      "&amp;",
      "&lt;",
      "&gt;",
      "&nbsp;",
      "&hellip;",
      "&#13;",
      "&#xA;",
      "&#x9;",
      "&#44032;",
    ),
    stringMatching(/^[a-z]{1,4}$/u),
  ),
  { maxLength: 6 },
).map((parts) => parts.join(""));

const cdataSource = constantFrom(
  "",
  "<b>",
  "&nbsp;",
  "]]",
  "\r\n",
  "각".normalize("NFD"),
  "<!--",
).map((text) => `<![CDATA[${text}]]>`);

const miscSource = constantFrom(
  "<!---->",
  "<!-- &nbsp; <b> -->",
  `<!--${"글".normalize("NFD")}-->`,
  "<?page?>",
  "<?page  n='1' ?>",
);

/** 접두사와 이름공간이 문서마다 다르게 묶인다. 안쪽에서 다시 묶기도 한다. */
const declarationSource = record({
  xmlns: constantFrom(undefined, "", NS.xhtml, NS.svg, NS.opf, "urn:x"),
  "xmlns:a": constantFrom(NS.epub, NS.xlink, NS.dc, NS.xhtml, "urn:x"),
  "xmlns:b": constantFrom(NS.opf, NS.dcterms, "urn:y&amp;z", "urn:w"),
});

const elementName = constantFrom(
  "p",
  "br",
  "a",
  "svg",
  "a:title",
  "b:item",
  "a:p",
  "제목",
  "template",
  "xmlns",
);

const attributesSource = uniqueArray(
  tuple(
    constantFrom("id", "class", "a:type", "b:role", "xml:lang", "Z", "제목", "href"),
    textSource,
  ),
  { selector: ([name]) => name, maxLength: 5 },
).map((entries) =>
  entries.map(([name, value]) => ` ${name}='${value.replaceAll("'", "&apos;")}'`).join(""),
);

const { root: documentSource } = letrec<{ root: string; node: string }>((tie) => {
  const elementOf = (isRoot: boolean) =>
    tuple(
      elementName,
      isRoot ? declarationSource : option(declarationSource, { nil: {} }),
      attributesSource,
      array(tie("node"), { maxLength: 4 }),
    ).map(([name, declarations, attributes, children]) => {
      const written = Object.entries(declarations)
        .filter(([, uri]) => uri !== undefined)
        .map(([key, uri]) => ` ${key}="${uri}"`)
        .join("");
      return `<${name}${written}${attributes}>${children.join("")}</${name}>`;
    });
  return {
    root: elementOf(true),
    node: oneof({ maxDepth: 4 }, textSource, cdataSource, miscSource, elementOf(false)),
  };
});

/** 속성의 순서와 유니코드 정규형만 다른 트리를 같게 만든다. 정규형이 바꾸기로 한 것이 이 둘이다. */
function modelOf(node: XmlNode): unknown {
  switch (node.kind) {
    case "element":
      return {
        ns: node.ns,
        name: node.name,
        attributes: new Map(
          node.attributes.map(({ ns, name, value }) => [`${ns} ${name}`, value.normalize("NFC")]),
        ),
        children: node.children.map(modelOf),
      };
    case "text":
    case "comment":
      return { kind: node.kind, text: node.text.normalize("NFC") };
    case "instruction":
      return { target: node.target, data: node.data.normalize("NFC") };
  }
}

const [server, browser] = ADAPTERS;

describe("아무 문서나", () => {
  it.each(ADAPTERS)(
    "parse(canon(serialize(parse(x)))) 가 parse(x) 와 같다 ($platform)",
    async ({ adapter: { parseXML, serializeXML, canonicalizeXHTML } }) => {
      await assert(
        property(documentSource, (source) => {
          const tree: XmlElement = parseXML(source);
          expect(parseXML(serializeXML(tree))).toStrictEqual(tree);
          expect(modelOf(parseXML(canonicalizeXHTML(serializeXML(tree))))).toStrictEqual(
            modelOf(tree),
          );
        }),
        RUNS,
      );
    },
  );

  it("두 어댑터의 트리가 같고 정규형이 바이트까지 같다", async () => {
    await assert(
      property(documentSource, (source) => {
        expect(browser.adapter.parseXML(source)).toStrictEqual(server.adapter.parseXML(source));
        expect(browser.adapter.canonicalizeXHTML(source)).toBe(
          server.adapter.canonicalizeXHTML(source),
        );
      }),
      RUNS,
    );
  });
});
