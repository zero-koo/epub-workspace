import { toEpub } from "@epub/fixtures/src/synthetic.js";

export const bytes = (text: string) => new TextEncoder().encode(text);

const CONTAINER = `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

const page = (body: string) =>
  `<html xmlns="http://www.w3.org/1999/xhtml"><head><title/></head><body>${body}</body></html>`;

export const item = (href: string, mediaType: string, attributes = "") =>
  `<item id="${href}" href="${href}" media-type="${mediaType}" ${attributes}/>`;

export interface EpubParts {
  /** 파일 이름마다 이미지나 폰트의 형식과 바이트. */
  files?: Record<string, readonly [mediaType: string, data: Uint8Array]>;
  /** 표지로 적을 `files` 의 이름. */
  cover?: string;
  /** `<metadata>` 에 더 적을 것. */
  metadata?: string;
  /** 매니페스트에 더 적을 항목. */
  manifest?: string;
  /** 매니페스트에 적지 않고 넣을 파일. */
  extra?: Record<string, Uint8Array>;
}

/** 챕터의 `<body>` 안을 차례로 적은 책. */
export async function epub(
  bodies: readonly string[],
  { files = {}, cover, metadata = "", manifest = "", extra = {} }: EpubParts = {},
): Promise<Uint8Array> {
  const chapters = bodies.map((body, at) => [`c${at}.xhtml`, body] as const);
  const items = [
    ...chapters.map(([name]) => item(name, "application/xhtml+xml")),
    ...Object.entries(files).map(([name, [mediaType]]) =>
      item(name, mediaType, name === cover ? 'properties="cover-image"' : ""),
    ),
  ];
  return await toEpub({
    name: "",
    files: () => ({
      "META-INF/container.xml": CONTAINER,
      "book.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>비밀 제목</dc:title><dc:language>ko</dc:language>${metadata}</metadata>
        <manifest>${items.join("")}${manifest}</manifest>
        <spine>${chapters.map(([name]) => `<itemref idref="${name}"/>`).join("")}</spine>
      </package>`,
      ...Object.fromEntries(chapters.map(([name, body]) => [name, page(body)])),
      ...Object.fromEntries(Object.entries(files).map(([name, [, data]]) => [name, data])),
      ...extra,
    }),
  });
}
