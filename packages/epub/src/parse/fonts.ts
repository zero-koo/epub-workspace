// biome-ignore-all lint/correctness/noNodejsModules: EPUB 을 읽는 작업자는 Node 에서 돈다(ADR-0021).
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { attributeOf, childElements } from "@epub/xml";
import { resolveHref } from "../href.js";
import type { OpfContents } from "../opf/read.js";
import { type Archive, type ArchiveFile, elementsNamed, readRequiredXml } from "./archive.js";
import { EpubError } from "./error.js";

/** 폰트의 앞부분을 책의 식별자로 만든 열쇠와 XOR 한 것. */
interface Obfuscation {
  /** 섞은 앞부분의 길이. */
  length: number;
  keyOf: (identifier: string) => Uint8Array | undefined;
}

export type ObfuscatedFiles = ReadonlyMap<ArchiveFile, Obfuscation>;

const SPACES = /[ \t\r\n]+/gu;
const UUID = /[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}$/iu;

const OBFUSCATIONS: ReadonlyMap<string | undefined, Obfuscation> = new Map([
  [
    "http://www.idpf.org/2008/embedding",
    {
      length: 1040,
      keyOf: (identifier) => createHash("sha1").update(identifier.replaceAll(SPACES, "")).digest(),
    },
  ],
  [
    "http://ns.adobe.com/pdf/enc#RC",
    {
      length: 1024,
      keyOf: (identifier) => {
        const [uuid] = UUID.exec(identifier) ?? [];
        return uuid === undefined ? undefined : Buffer.from(uuid.replaceAll("-", ""), "hex");
      },
    },
  ],
]);

/** 열쇠를 시험해 볼 식별자의 수. 실제 책에는 몇 개뿐이다. */
const MAX_IDENTIFIERS = 20;

/** 파일마다 쓴 난독화. 난독화가 아닌 암호화가 하나라도 있으면 풀려고 하지 않고 책을 거절한다(ADR-0016). */
export function findObfuscated(archive: Archive): ObfuscatedFiles {
  const obfuscated = new Map<ArchiveFile, Obfuscation>();
  const encryption = archive.find("META-INF/encryption.xml");
  if (!encryption) {
    return obfuscated;
  }
  const root = readRequiredXml(encryption);
  if (!elementsNamed("EncryptedKey", root).next().done) {
    throw new EpubError("drm-protected");
  }
  for (const encrypted of elementsNamed("EncryptedData", root)) {
    const method = childElements(encrypted).find(({ name }) => name === "EncryptionMethod");
    const obfuscation = OBFUSCATIONS.get(method && attributeOf(method, "Algorithm"));
    if (obfuscation === undefined) {
      throw new EpubError("drm-protected");
    }
    for (const reference of elementsNamed("CipherReference", encrypted)) {
      // 아카이브 루트에서 시작하는 주소다.
      const target = resolveHref("", attributeOf(reference, "URI") ?? "");
      const file = target.kind === "file" ? archive.find(target.path) : undefined;
      if (file) {
        obfuscated.set(file, obfuscation);
      }
    }
  }
  return obfuscated;
}

const SIGNATURE_LENGTH = 4;
const SIGNATURES: ReadonlyMap<string, string> = new Map([
  ["\0\u{1}\0\0", "font/ttf"],
  ["OTTO", "font/otf"],
  ["wOFF", "font/woff"],
  ["wOF2", "font/woff2"],
]);

/** 폰트의 원래 바이트와 형식. 폰트가 아니거나 맞는 열쇠가 없으면 `undefined` 다. 매니페스트에 적힌 폰트 형식은 이름이 제각각이라 보지 않는다. */
export function readFont(
  data: Uint8Array,
  obfuscation: Obfuscation | undefined,
  { uniqueIdentifier, identifiers }: Pick<OpfContents, "uniqueIdentifier" | "identifiers">,
): { data: Uint8Array; mediaType: string } | undefined {
  const plain = fontType(data);
  if (plain !== undefined) {
    return { data, mediaType: plain };
  }
  if (obfuscation === undefined) {
    return;
  }
  const candidates = [uniqueIdentifier ?? "", ...identifiers].slice(0, MAX_IDENTIFIERS);
  for (const key of candidates.map(obfuscation.keyOf)) {
    const mediaType = key && fontType(xor(data.subarray(0, SIGNATURE_LENGTH), key));
    if (key !== undefined && mediaType !== undefined) {
      // 무압축 항목은 받은 아카이브의 메모리를 함께 쓰므로 그 자리에서 고치지 않는다.
      const original = Uint8Array.from(data);
      original.set(xor(data.subarray(0, obfuscation.length), key));
      return { data: original, mediaType };
    }
  }
}

const fontType = (data: Uint8Array) =>
  SIGNATURES.get(String.fromCharCode(...data.subarray(0, SIGNATURE_LENGTH)));

const xor = (data: Uint8Array, key: Uint8Array) =>
  // biome-ignore lint/suspicious/noBitwiseOperators: 난독화가 XOR 다.
  data.map((byte, index) => byte ^ (key[index % key.length] ?? 0));
