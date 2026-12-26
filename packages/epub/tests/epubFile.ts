// biome-ignore-all lint/correctness/noNodejsModules: 테스트에서만 쓴다.
import { buffer } from "node:stream/consumers";
import { writeEpubZip } from "../src/index.js";

export const bytes = (text: string) => new TextEncoder().encode(text);

export const CONTAINER = `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

export const item = (href: string, mediaType: string, attributes = "") =>
  `<item id="${href}" href="${href}" media-type="${mediaType}" ${attributes}/>`;

export const page = (body: string, head = "<title/>", html = "") =>
  `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" ${html}><head>${head}</head><body>${body}</body></html>`;

export interface EpubParts {
  /** 언어를 적지 않으면 한국어 책이다. */
  metadata?: string;
  /** 챕터가 아닌 매니페스트 항목. */
  manifest?: string;
  /** 챕터 항목의 `itemref` 와 `item` 에 더 적을 속성. */
  itemref?: string;
  chapterItem?: string;
  spine?: string;
  /** `spine` 요소의 속성. */
  spineAttributes?: string;
  guide?: string;
  /** `OEBPS/` 아래의 스파인 문서. */
  chapters?: Record<string, string | Uint8Array>;
  /** 아카이브 루트에서 시작하는 나머지 파일. 앞의 것을 덮어쓴다. */
  files?: Record<string, string | Uint8Array>;
}

/** OPF 와 챕터를 손으로 적은 EPUB. 쓰기 모듈이 만들지 않는 모양을 시험한다. */
export async function epub({
  metadata = "<dc:title>책</dc:title>",
  manifest = "",
  itemref = "",
  chapterItem = "",
  chapters = { "c1.xhtml": page("<p>본문</p>") },
  spine = Object.keys(chapters)
    .map((name) => `<itemref idref="${name}" ${itemref}/>`)
    .join(""),
  spineAttributes = "",
  guide = "",
  files = {},
}: EpubParts = {}): Promise<Uint8Array> {
  const language = metadata.includes("<dc:language>") ? "" : "<dc:language>ko</dc:language>";
  const items = Object.keys(chapters).map((name) =>
    item(name, "application/xhtml+xml", chapterItem),
  );
  const contents = {
    "META-INF/container.xml": CONTAINER,
    "OEBPS/content.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
      <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">${metadata}${language}</metadata>
      <manifest>${items.join("")}${manifest}</manifest>
      <spine ${spineAttributes}>${spine}</spine>${guide}
    </package>`,
    ...Object.fromEntries(Object.entries(chapters).map(([name, text]) => [`OEBPS/${name}`, text])),
    ...files,
  };
  return await zip(contents);
}

export async function zip(files: Record<string, string | Uint8Array>): Promise<Uint8Array> {
  return await buffer(
    writeEpubZip(
      Object.entries(files).map(([path, data]) => ({
        path,
        data: typeof data === "string" ? bytes(data) : data,
      })),
    ),
  );
}
