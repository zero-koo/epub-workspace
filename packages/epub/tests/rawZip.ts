// biome-ignore-all lint/correctness/noNodejsModules: 테스트에서만 쓴다.
import { Buffer } from "node:buffer";
import { crc32, deflateRawSync } from "node:zlib";

/** 쓰기 모듈이 만들 수 없는 아카이브를 적는다. */
export interface RawEntry {
  name: string | Buffer;
  body: RawBody;
  /** 기본은 UTF-8 이름 표시다. */
  flags?: number;
  /** 중앙 디렉터리에 적는 압축 전 크기. */
  claimedSize?: number;
  /** 내용을 적지 않고 첫 항목의 내용을 가리킨다. */
  sharesFirst?: boolean;
}

export interface RawBody {
  method: number;
  packed: Buffer;
  size: number;
  crc: number;
}

export function stored(data: Uint8Array): RawBody {
  return { method: 0, packed: Buffer.from(data), size: data.length, crc: crc32(data) };
}

export function deflated(data: Uint8Array, packed = deflateRawSync(data)): RawBody {
  return { method: 8, packed, size: data.length, crc: crc32(data) };
}

export function rawZip(entries: readonly RawEntry[], entryCount = entries.length): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const { name, body, flags = 0x8_00, claimedSize = body.size, sharesFirst } of entries) {
    const start = sharesFirst === true ? 0 : offset;
    if (sharesFirst !== true) {
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04_03_4b_50, 0);
      local.writeUInt16LE(body.method, 8);
      parts.push(local, body.packed);
      offset += local.length + body.packed.length;
    }
    const nameBytes = Buffer.from(name);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02_01_4b_50, 0);
    header.writeUInt16LE(flags, 8);
    header.writeUInt16LE(body.method, 10);
    header.writeUInt32LE(body.crc, 16);
    header.writeUInt32LE(body.packed.length, 20);
    header.writeUInt32LE(claimedSize, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(start, 42);
    directory.push(header, nameBytes);
  }
  const directoryBytes = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  end.writeUInt16LE(entryCount, 8);
  end.writeUInt16LE(entryCount, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directoryBytes, end]);
}
