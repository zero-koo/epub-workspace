// biome-ignore-all lint/correctness/noNodejsModules: 테스트에서만 쓴다.
import { Buffer } from "node:buffer";
import { crc32, deflateRawSync } from "node:zlib";

/** 쓰기 모듈이 만들 수 없는 아카이브를 적는다. 항목은 앞 항목의 내용을 함께 가리킬 수 있다. */
export interface RawEntry {
  name: string | Buffer;
  body: RawBody;
  /** 기본은 UTF-8 이름 표시다. */
  flags?: number;
  /** 중앙 디렉터리에 적는 압축 전 크기. */
  claimedSize?: number;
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

/** 같은 `body` 는 한 번만 적고 여러 항목이 가리킨다. 작은 파일로 큰 책을 흉내 낸다. */
export function rawZip(entries: readonly RawEntry[], entryCount = entries.length): Buffer {
  const parts: Buffer[] = [];
  const offsets = new Map<RawBody, number>();
  let offset = 0;
  for (const { body } of entries) {
    if (!offsets.has(body)) {
      offsets.set(body, offset);
      const header = Buffer.alloc(30);
      header.writeUInt32LE(0x04_03_4b_50, 0);
      header.writeUInt16LE(body.method, 8);
      parts.push(header, body.packed);
      offset += header.length + body.packed.length;
    }
  }
  const directory = entries.flatMap(({ name, body, flags = 0x8_00, claimedSize = body.size }) => {
    const nameBytes = Buffer.from(name);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02_01_4b_50, 0);
    header.writeUInt16LE(flags, 8);
    header.writeUInt16LE(body.method, 10);
    header.writeUInt32LE(body.crc, 16);
    header.writeUInt32LE(body.packed.length, 20);
    header.writeUInt32LE(claimedSize, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(offsets.get(body) ?? 0, 42);
    return [header, nameBytes];
  });
  const directoryBytes = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06_05_4b_50, 0);
  end.writeUInt16LE(entryCount, 8);
  end.writeUInt16LE(entryCount, 10);
  end.writeUInt32LE(directoryBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directoryBytes, end]);
}
