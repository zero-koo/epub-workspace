import type { XmlElement } from "@epub/xml";
import { nodeXmlAdapter } from "@epub/xml/node";
import { type DecodedText, decodeText } from "./decodeText.js";
import { EpubError } from "./error.js";

export interface ArchiveFile {
  /** 아카이브에 적힌 그대로의 경로. */
  path: string;
  data: Uint8Array;
}

/**
 * 글로 읽는 파일 하나의 상한(docs/REQUIREMENTS.md §7.2). `<p/>` 만 채운 문서는 메모리에서 200배 넘게 는다.
 * 챕터 문서의 상한이 1 MB 라 마크업이 많은 책도 여기 닿지 않는다.
 */
export const MAX_DOCUMENT_BYTES = 3_000_000;

/** 푼 아카이브. macOS 에서 만든 책은 파일 이름이 NFD 이고 그것을 가리키는 `href` 는 NFC 라 맞춰서 찾는다. */
export class Archive {
  readonly #files: ReadonlyMap<string, ArchiveFile>;

  constructor(files: ReadonlyMap<string, Uint8Array>) {
    this.#files = new Map(
      Array.from(files, ([path, data]) => [path.normalize("NFC"), { path, data }]),
    );
  }

  find(path: string): ArchiveFile | undefined {
    return this.#files.get(path.normalize("NFC"));
  }
}

/** 상한보다 크면 `undefined` 다. */
export const readText = ({ data }: ArchiveFile): DecodedText | undefined =>
  data.length > MAX_DOCUMENT_BYTES ? undefined : decodeText(data);

/** 없으면 책을 읽을 수 없는 문서의 글. */
export function readRequiredText(file: ArchiveFile): string {
  const decoded = readText(file);
  if (decoded === undefined) {
    throw new EpubError("document-too-large");
  }
  return decoded.text;
}

export const readRequiredXml = (file: ArchiveFile): XmlElement =>
  nodeXmlAdapter.parseXML(readRequiredText(file));

/** `element` 와 자손 가운데 이름이 `name` 인 것을 문서 순서로 준다. 이름공간을 틀리게 적은 책이 있어 보지 않는다. */
export function* elementsNamed(name: string, element: XmlElement): Generator<XmlElement> {
  if (element.name === name) {
    yield element;
  }
  for (const child of element.children) {
    if (child.kind === "element") {
      yield* elementsNamed(name, child);
    }
  }
}
