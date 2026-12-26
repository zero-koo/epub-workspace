// biome-ignore-all lint/correctness/noNodejsModules: EPUB 을 만드는 작업자는 Node 에서 돈다(ADR-0021).
import { Buffer } from "node:buffer";
import { type PassThrough, Readable } from "node:stream";
import { ZipFile } from "yazl";
import { ZipError } from "./error.js";
import { archivePath, claimPath } from "./path.js";

export interface EpubFile {
  path: string;
  /** 큰 파일은 함수로 준다. 앞 파일을 다 읽은 뒤에 부른다. */
  data: Uint8Array | (() => AsyncIterable<Uint8Array>);
}

/** 확장 필드 없이 고정한 시각을 적는다. DOS 시각은 지역 시각이라 어느 시간대에서도 같은 바이트가 된다. */
const ENTRY_OPTIONS = { mtime: new Date(1980, 0, 1), forceDosTimestamp: true };

/** `mimetype` 을 맨 앞에 두고 `files` 를 준 순서대로 담는다. 같은 입력이면 바이트까지 같다. */
export async function* writeEpubZip(files: readonly EpubFile[]): AsyncGenerator<Uint8Array> {
  const claimed = new Set(["mimetype"]);
  for (const { path } of files) {
    if (archivePath(path) !== path) {
      throw new ZipError("unsafe-path");
    }
    claimPath(claimed, path);
  }

  const zip = new ZipFile();
  // 타입은 좁게 적혀 있지만 실제로는 PassThrough 다. 도중에 멈추려면 `destroy` 가 필요하다.
  const output = zip.outputStream as PassThrough;
  let source: Readable | undefined;
  zip.on("error", (error: Error) => output.destroy(error));
  zip.addBuffer(Buffer.from("application/epub+zip"), "mimetype", {
    ...ENTRY_OPTIONS,
    compress: false,
  });
  const add = ({ path, data }: EpubFile) => {
    zip.addReadStreamLazy(path, ENTRY_OPTIONS, (pipeIn) => {
      if (output.destroyed) {
        return;
      }
      source = Readable.from(chunksOf(data), { highWaterMark: 1 });
      source.on("error", (error) => zip.emit("error", error));
      pipeIn(null, source);
    });
  };
  for (const file of files) {
    add(file);
  }
  zip.end();

  try {
    yield* output;
  } finally {
    source?.destroy();
  }
}

async function* chunksOf(data: EpubFile["data"]): AsyncGenerator<Uint8Array> {
  if (typeof data === "function") {
    yield* data();
  } else {
    yield data;
  }
}
