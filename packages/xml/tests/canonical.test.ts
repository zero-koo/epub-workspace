// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { NS } from "../src/index.js";
import { ADAPTERS } from "./adapters.js";

const { xhtml, epub, opf, dc, svg, xlink } = NS;
const nfd = (text: string) => text.normalize("NFD");

/** 기대값은 손으로 적었다. 두 어댑터가 똑같이 틀려도 여기서 걸린다. */
const GOLDEN: readonly [title: string, source: string, canonical: string][] = [
  [
    "속성은 이름 순서다",
    `<p title="t" id="i" class="c" xml:lang="ko" a-b="1" Z="2"/>`,
    `<p Z="2" a-b="1" class="c" id="i" title="t" xml:lang="ko"/>`,
  ],
  [
    "xmlns 선언은 속성보다 앞에 온다",
    `<a id="i" epub:type="noteref" xmlns:epub="${epub}" class="c" xmlns="${xhtml}">1</a>`,
    `<a xmlns="${xhtml}" xmlns:epub="${epub}" class="c" epub:type="noteref" id="i">1</a>`,
  ],
  [
    "글과 속성값은 NFC 다",
    `<img alt="${nfd("한글")}" src="${nfd("그림")}.png"/>`,
    `<img alt="한글" src="그림.png"/>`,
  ],
  ["NFC 로 합친 뒤에 이스케이프한다", "<p>&lt;\u0338 é</p>", "<p>\u226E é</p>"],
  [
    "빈 XHTML 요소는 br 같은 것만 스스로 닫는다",
    `<div xmlns="${xhtml}"><p/><br></br><hr /><td></td><img src="a" /><script src="b"/></div>`,
    `<div xmlns="${xhtml}"><p></p><br/><hr/><td></td><img src="a"/><script src="b"></script></div>`,
  ],
  [
    "XHTML 이 아닌 빈 요소는 스스로 닫는다",
    `<package xmlns="${opf}"><item id="a"></item><spine></spine></package>`,
    `<package xmlns="${opf}"><item id="a"/><spine/></package>`,
  ],
  [
    "글의 이스케이프",
    "<p>&amp; &lt; &gt; &quot; &apos; &nbsp; &#xD; &#10;<![CDATA[<&>]]></p>",
    `<p>&amp; &lt; &gt; " ' \u00A0 &#13; \n&lt;&amp;&gt;</p>`,
  ],
  [
    "속성값의 이스케이프",
    `<p a='&amp; &lt; &gt; " &apos; &nbsp;&#9;&#10;&#13;'/>`,
    `<p a="&amp; &lt; > &quot; ' \u00A0&#9;&#10;&#13;"/>`,
  ],
  ["공백은 그대로다", "<p>\n  <b> a </b> \r\n</p>", "<p>\n  <b> a </b> \n</p>"],
  [
    "주석과 처리 명령은 남고 루트 밖의 것은 빠진다",
    "<?xml version='1.0'?><!DOCTYPE html><!-- x --><p><!-- a --><?b  c?><?d?></p><!-- y -->",
    "<p><!-- a --><?b c?><?d?></p>",
  ],
  [
    "접두사를 관례대로 바꾸고 선언을 루트에 모은다",
    `<o:package xmlns:o="${opf}" xmlns:unused="u"><d:creator xmlns:d="${dc}" o:role="aut">김</d:creator></o:package>`,
    `<package xmlns="${opf}" xmlns:dc="${dc}" xmlns:opf="${opf}"><dc:creator opf:role="aut">김</dc:creator></package>`,
  ],
  [
    "안에 든 SVG 는 기본 이름공간을 바꿔 적는다",
    `<h:p xmlns:h="${xhtml}" xmlns:s="${svg}" xmlns:l="${xlink}"><s:svg><s:use l:href="#a"/></s:svg><h:b>c</h:b></h:p>`,
    `<p xmlns="${xhtml}" xmlns:xlink="${xlink}"><svg xmlns="${svg}"><use xlink:href="#a"/></svg><b>c</b></p>`,
  ],
  [
    "모르는 이름공간의 속성은 URI 순서로 번호를 준다",
    `<p xmlns:x="urn:b" xmlns:y="urn:a&amp;c" x:k="1" y:k="2"/>`,
    `<p xmlns:ns1="urn:a&amp;c" xmlns:ns2="urn:b" ns1:k="2" ns2:k="1"/>`,
  ],
  [
    "이름공간이 없는 요소가 안에 있으면 기본 이름공간을 비운다",
    `<p xmlns="${xhtml}"><q xmlns=""/></p>`,
    `<p xmlns="${xhtml}"><q xmlns=""/></p>`,
  ],
];

describe.each(ADAPTERS)("canonicalizeXHTML ($platform)", ({ adapter }) => {
  it.each(GOLDEN)("%s", (_, source, canonical) => {
    expect(adapter.canonicalizeXHTML(source)).toBe(canonical);
  });

  it.each(GOLDEN)("정규형의 정규형은 그대로다: %s", (_, source) => {
    const canonical = adapter.canonicalizeXHTML(source);
    expect(adapter.canonicalizeXHTML(canonical)).toBe(canonical);
  });
});
