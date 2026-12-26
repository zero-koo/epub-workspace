// biome-ignore-all lint/correctness/noNodejsModules: EPUB 을 읽는 작업자는 Node 에서 돈다(ADR-0021).
import { Buffer } from "node:buffer";
import { crc32, createInflateRaw } from "node:zlib";
import { type Entry, fromBufferPromise, getFileNameLowLevel } from "yauzl";
import { ZipError } from "./error.js";
import { archivePath, claimPath } from "./path.js";

// docs/REQUIREMENTS.md §7.2
const MAX_ENTRIES = 10_000;
const MAX_TOTAL_BYTES = 200_000_000;
const MAX_RATIO = 100;
/** 이보다 작게 풀리는 항목은 압축률을 보지 않는다. 같은 낱말을 되풀이한 짧은 글도 100배를 넘는다. */
const RATIO_EXEMPT_BYTES = 1_000_000;

const STORED = 0;
const DEFLATED = 8;

/**
 * 믿을 수 없는 아카이브를 푼다. 끝까지 상한 안이고 모든 경로가 안전할 때만 돌려준다. 폴더 항목은 수에만 세고 뺀다.
 * 안에 든 ZIP 은 풀지 않고 바이트로 준다. 무압축 항목은 `archive` 의 메모리를 함께 쓴다.
 */
export async function readZip(archive: Uint8Array): Promise<Map<string, Uint8Array>> {
  try {
    return await readEntries(Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength));
  } catch (error) {
    throw error instanceof ZipError ? error : new ZipError("corrupt", { cause: error });
  }
}

async function readEntries(archive: Buffer): Promise<Map<string, Uint8Array>> {
  // 이름을 yauzl 이 풀면 역슬래시를 조용히 `/` 로 바꾸고, 오류 메시지에 이름을 넣는다.
  const zip = await fromBufferPromise(archive, { decodeStrings: false });
  if (zip.entryCount > MAX_ENTRIES) {
    throw new ZipError("too-many-entries");
  }

  const files = new Map<string, Uint8Array>();
  const claimed = new Set<string>();
  let remaining = MAX_TOTAL_BYTES;
  let packedTotal = 0;
  for await (const entry of zip.eachEntry()) {
    const name = entryName(entry);
    const path = archivePath(name);
    if (name.endsWith("/")) {
      continue;
    }
    claimPath(claimed, path);
    // 여러 항목이 같은 바이트를 가리키면 빈 블록만 풀게 해 출력 없이 시간을 끝없이 쓸 수 있다.
    packedTotal += entry.compressedSize;
    if (packedTotal > archive.length) {
      throw new ZipError("corrupt");
    }
    const { fileDataStart } = await zip.readLocalFileHeaderPromise(entry, { minimal: true });
    const packed = archive.subarray(fileDataStart, fileDataStart + entry.compressedSize);
    const data = await unpack(entry, packed, remaining);
    if (data.length !== entry.uncompressedSize || crc32(data) !== entry.crc32) {
      throw new ZipError("corrupt");
    }
    remaining -= data.length;
    files.set(path, data);
  }
  return files;
}

/** EPUB 의 파일 이름은 UTF-8 이다. 표시 비트를 빠뜨리는 도구가 있어 바이트로 판단한다. */
function entryName(entry: Entry): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(entry.fileNameRaw);
  } catch {
    return getFileNameLowLevel(0, entry.fileNameRaw, entry.extraFields, true);
  }
}

async function unpack(entry: Entry, packed: Buffer, remaining: number): Promise<Buffer> {
  if (entry.isEncrypted()) {
    throw new ZipError("unsupported");
  }
  switch (entry.compressionMethod) {
    case STORED:
      if (packed.length > remaining) {
        throw new ZipError("too-large");
      }
      return packed;
    case DEFLATED:
      return await inflate(packed, remaining);
    default:
      throw new ZipError("unsupported");
  }
}

async function inflate(packed: Buffer, remaining: number): Promise<Buffer> {
  const ratioLimit = Math.max(packed.length * MAX_RATIO, RATIO_EXEMPT_BYTES);
  const limit = Math.min(ratioLimit, remaining);
  const engine = createInflateRaw();
  engine.end(packed);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of engine as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) {
      throw new ZipError(limit === ratioLimit ? "too-compressed" : "too-large");
    }
    chunks.push(chunk);
  }
  // 쓰지 않는 바이트를 덧붙여 압축률을 낮춰 보이게 한 항목이다.
  if (engine.bytesWritten !== packed.length) {
    throw new ZipError("corrupt");
  }
  return Buffer.concat(chunks, size);
}
