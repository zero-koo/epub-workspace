// biome-ignore-all lint/correctness/noNodejsModules: EPUB 을 읽는 작업자는 Node 에서 돈다(ADR-0021).
import { Buffer } from "node:buffer";
import type { BookAsset } from "../book.js";
import type { ManifestItem } from "../opf/packageFiles.js";
import type { OpfContents } from "../opf/read.js";
import type { Archive } from "./archive.js";
import { type ObfuscatedFiles, readWoff2 } from "./fonts.js";
import type { BookWarning } from "./warnings.js";

const SVG = "image/svg+xml";

/** docs/ARCHITECTURE.md §8.1 의 이미지 형식. 뒤의 것은 틀린 이름이지만 흔하다. */
const IMAGES: ReadonlyMap<string, string> = new Map([
  ...["image/png", "image/jpeg", "image/webp", "image/gif", SVG].map(
    (type) => [type, type] as const,
  ),
  ["image/jpg", "image/jpeg"],
]);

/** 형식마다 파일이 시작하는 바이트를 16진수로 적은 것. */
const SIGNATURES: readonly (readonly [mediaType: string, start: RegExp])[] = [
  ["image/png", /^89504e470d0a1a0a/u],
  ["image/jpeg", /^ffd8ff/u],
  ["image/webp", /^52494646.{8}57454250/u],
  ["image/gif", /^474946383[79]61/u],
];

/** SVG 의 `<svg` 가 나와야 하는 범위. 앞에 XML 선언, DOCTYPE, 주석이 올 수 있다. */
const SVG_HEAD_BYTES = 4096;
const SVG_HEAD = /^\s*<(?:.*<)?(?:\w+:)?svg[\s>]/su;

/**
 * 매니페스트의 형식보다 바이트를 먼저 믿는다. JPEG 을 `.png` 로 적은 책이 있고, SVG 를 `.png` 로 적으면 정화를 비켜 간다.
 * 바이트가 어느 형식도 아니면 `undefined` 다. 남기면 내보낸 책이 epubcheck 오류를 낸다. SVG 라고 적힌 것은 글이라 그대로 둔다.
 */
function imageType(data: Uint8Array, declared: string): string | undefined {
  const start = Buffer.from(data.subarray(0, 12)).toString("hex");
  const raster = SIGNATURES.find(([, signature]) => signature.test(start))?.[0];
  if (raster !== undefined || declared === SVG) {
    return raster ?? SVG;
  }
  const head = new TextDecoder().decode(data.subarray(0, SVG_HEAD_BYTES));
  return SVG_HEAD.test(head) ? SVG : undefined;
}

const DOCUMENTS: ReadonlySet<string> = new Set([
  "application/xhtml+xml",
  "application/x-dtbook+xml",
  "text/html",
  "text/x-oeb1-document",
]);

/** 에셋이 아니라 빠져도 알리지 않는 것. 스크립트와 낭독은 쓰는 챕터에서 알리고, 스타일은 모든 책에 있어 알리지 않는다. */
const SILENT: ReadonlySet<string> = new Set([
  "text/css",
  "application/x-dtbncx+xml",
  "application/smil+xml",
  "text/javascript",
  "application/javascript",
  "application/x-javascript",
  "application/ecmascript",
  "application/oebps-page-map+xml",
  "application/vnd.adobe-page-template+xml",
]);

/** 매니페스트에서 이미지와 폰트를 꺼낸다. 챕터는 스파인에서 따로 읽는다. */
export function readAssets(archive: Archive, opf: OpfContents, obfuscated: ObfuscatedFiles) {
  // 같은 파일을 되풀이해 적은 매니페스트가 폰트를 그만큼 복사하게 두지 않는다. NFC 와 NFD 로 다르게 적은 것도 같은 파일이다.
  const storedPath = (path: string) => archive.find(path)?.path ?? path;
  const readingOrder = new Set([...opf.spine, opf.toc?.path ?? ""].map(storedPath));
  const manifest = [
    ...new Map(
      opf.manifest.map(({ path, mediaType }) => {
        const stored = storedPath(path);
        return [stored, { path: stored, mediaType }] as const;
      }),
    ).values(),
  ];
  const documents = manifest.filter(({ mediaType }) => DOCUMENTS.has(mediaType));
  const others = manifest.filter(
    ({ mediaType }) => !(DOCUMENTS.has(mediaType) || SILENT.has(mediaType)),
  );

  const readAsset = ({
    path,
    mediaType,
  }: Pick<ManifestItem, "path" | "mediaType">): BookAsset | undefined => {
    const file = archive.find(path);
    if (!file) {
      return;
    }
    const declared = IMAGES.get(mediaType);
    if (declared !== undefined) {
      const { data } = file;
      const image = imageType(data, declared);
      if (image === undefined) {
        return;
      }
      return {
        id: file.path,
        data,
        mediaType: image,
        ...(image === SVG && { isUnsanitizedSvg: true }),
      };
    }
    const font = readWoff2(file.data, obfuscated.get(file), opf);
    return font && { id: file.path, data: font, mediaType: "font/woff2" };
  };
  const found = others.map(readAsset);
  const warnings: BookWarning[] = [
    {
      code: "document-skipped",
      count: documents.filter(({ path }) => !readingOrder.has(path)).length,
    },
    { code: "asset-skipped", count: found.filter((asset) => asset === undefined).length },
  ];
  return {
    assets: new Map(found.flatMap((asset) => (asset ? [[asset.id, asset] as const] : []))),
    warnings,
  };
}
