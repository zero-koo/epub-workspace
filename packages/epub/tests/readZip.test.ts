import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { constants, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readZip, ZipError, type ZipErrorCode } from "../src/index.js";
import { deflated, type RawEntry, rawZip, stored } from "./rawZip.js";

const text = (value: string) => new TextEncoder().encode(value);
const hello = stored(text("안녕"));

/** 거절한 이유. 읽혔으면 `undefined` 다. */
async function refusal(archive: Uint8Array): Promise<ZipErrorCode | undefined> {
  try {
    await readZip(archive);
  } catch (error) {
    if (error instanceof ZipError) {
      return error.code;
    }
    throw error;
  }
}

/** 압축을 잘 하지 못하는 앞부분을 두어 압축률을 100배 아래로 둔 `size` 바이트. */
function bulky(size: number): Buffer {
  const data = Buffer.alloc(size);
  randomBytes(Math.ceil(size / 80)).copy(data);
  return data;
}

/** 빈 블록을 앞에 붙여 압축한 크기를 정확히 `packedSize` 로 맞춘다. */
function deflatedTo(packedSize: number, data: Buffer): Buffer | undefined {
  const emptyBlock = Buffer.from([0, 0, 0, 0xff, 0xff]);
  const body = deflateRawSync(data, { level: constants.Z_BEST_COMPRESSION });
  const padding = packedSize - body.length;
  return padding >= 0 && padding % emptyBlock.length === 0
    ? Buffer.concat([Buffer.alloc(padding, emptyBlock), body])
    : undefined;
}

describe("압축 해제 합계", () => {
  // 압축한 10 MB 하나와 압축하지 않은 10 MB 열아홉 개다. 모두 압축하면 1만 조각이 넘게 풀려 CI 에서 5초를 넘긴다.
  const tenMegabytes = bulky(10_000_000);
  const plain = stored(tenMegabytes);
  const twoHundredMegabytes: RawEntry[] = [
    { name: "deflated", body: deflated(tenMegabytes) },
    ...Array.from({ length: 19 }, (_, index) => ({ name: `${index}`, body: plain })),
  ];

  it("정확히 200 MB 는 읽는다", async () => {
    const files = await readZip(rawZip(twoHundredMegabytes));
    let total = 0;
    for (const data of files.values()) {
      total += data.length;
    }
    expect(total).toBe(200_000_000);
  });

  it.each([
    ["압축한 1바이트", deflated(text("a"))],
    ["압축하지 않은 1바이트", stored(text("a"))],
  ])("%s 가 더 있으면 거절한다", async (_, body) => {
    expect(await refusal(rawZip([...twoHundredMegabytes, { name: "last", body }]))).toBe(
      "too-large",
    );
  });

  it("200 MB 를 채운 뒤의 빈 파일은 읽는다", async () => {
    const empty = deflated(new Uint8Array());
    const files = await readZip(rawZip([...twoHundredMegabytes, { name: "empty", body: empty }]));
    expect(files.get("empty")).toHaveLength(0);
  });
});

describe("압축률", () => {
  const packedSize = Array.from({ length: 5 }, (_, index) => 10_001 + index).find(
    (size) =>
      deflatedTo(size, Buffer.alloc(size * 100)) && deflatedTo(size, Buffer.alloc(size * 100 + 1)),
  )!;
  const zeros = (size: number) => {
    const data = Buffer.alloc(size);
    return deflated(data, deflatedTo(packedSize, data));
  };

  it("정확히 100배는 읽는다", async () => {
    const body = zeros(packedSize * 100);
    expect(body.size).toBe(body.packed.length * 100);
    const files = await readZip(rawZip([{ name: "a", body }]));
    expect(files.get("a")).toHaveLength(body.size);
  });

  it("1바이트라도 넘으면 거절한다", async () => {
    const body = zeros(packedSize * 100 + 1);
    expect(body.size).toBe(body.packed.length * 100 + 1);
    expect(await refusal(rawZip([{ name: "a", body }]))).toBe("too-compressed");
  });

  it("1 MB 까지는 압축률을 보지 않는다", async () => {
    const files = await readZip(rawZip([{ name: "a", body: deflated(Buffer.alloc(1_000_000)) }]));
    expect(files.get("a")).toHaveLength(1_000_000);
    expect(await refusal(rawZip([{ name: "a", body: deflated(Buffer.alloc(1_000_001)) }]))).toBe(
      "too-compressed",
    );
  });

  it("작은 항목도 합계에는 센다", async () => {
    const body = deflated(Buffer.alloc(1_000_000));
    const entries = Array.from({ length: 201 }, (_, index) => ({ name: `${index}`, body }));
    expect(await refusal(rawZip(entries.slice(1)))).toBeUndefined();
    expect(await refusal(rawZip(entries))).toBe("too-large");
  });

  it("넘는 순간 멈춰 그 뒤의 바이트는 보지 않는다", async () => {
    const zerosThenGarbage = Buffer.concat([
      deflateRawSync(Buffer.alloc(2_000_000), { finishFlush: constants.Z_SYNC_FLUSH }),
      Buffer.alloc(100, 0xff),
    ]);
    const body = deflated(Buffer.alloc(2_000_000), zerosThenGarbage);
    expect(await refusal(rawZip([{ name: "a", body }]))).toBe("too-compressed");
  });

  it("뒤에 쓰지 않는 바이트를 붙여 압축률을 낮춘 항목을 거절한다", async () => {
    const data = Buffer.alloc(1_000_000);
    const packed = Buffer.concat([deflateRawSync(data), randomBytes(50_000)]);
    expect(await refusal(rawZip([{ name: "a", body: deflated(data, packed) }]))).toBe("corrupt");
  });
});

describe("항목 수", () => {
  const entries = (count: number): RawEntry[] =>
    Array.from({ length: count }, (_, index) => ({ name: `${index}`, body: hello }));

  it("10 000개는 읽는다", async () => {
    await expect(readZip(rawZip(entries(10_000)))).resolves.toHaveProperty("size", 10_000);
  });

  it("10 001개는 거절한다. 폴더도 센다", async () => {
    expect(await refusal(rawZip(entries(10_001)))).toBe("too-many-entries");
    expect(await refusal(rawZip([...entries(10_000), { name: "folder/", body: hello }]))).toBe(
      "too-many-entries",
    );
  });

  it("끝 레코드가 수를 줄여 적으면 적힌 만큼만 읽는다", async () => {
    await expect(readZip(rawZip(entries(10_001), 3))).resolves.toHaveProperty("size", 3);
  });
});

describe("속인 헤더와 폭탄", () => {
  it("크기를 작게 적은 폭탄은 실제로 나온 바이트에서 걸린다", async () => {
    const body = deflated(Buffer.alloc(50_000_000));
    expect(await refusal(rawZip([{ name: "a", body, claimedSize: 10 }]))).toBe("too-compressed");
  });

  it("압축률은 상한 안이고 크기를 작게 적은 200 MB 도 실제 바이트에서 걸린다", async () => {
    const tenMegabytes = deflateRawSync(bulky(10_000_000), {
      finishFlush: constants.Z_SYNC_FLUSH,
    });
    const packed = Buffer.concat([
      ...Array.from({ length: 20 }, () => tenMegabytes),
      deflateRawSync(text("a")),
    ]);
    const body = { ...deflated(text("a")), packed };
    expect(await refusal(rawZip([{ name: "a", body }]))).toBe("too-large");
  });

  it.each([1, 100_000_000])(
    "상한 안이라도 적힌 크기 %i 가 틀리면 거절한다",
    async (claimedSize) => {
      const body = deflated(text("가나다"));
      expect(await refusal(rawZip([{ name: "a", body, claimedSize }]))).toBe("corrupt");
    },
  );

  it("출력 없는 내용을 여러 항목이 함께 가리켜 시간만 쓰게 하는 아카이브를 거절한다", async () => {
    const emptyBlocks = Buffer.alloc(100_000, Buffer.from([0, 0, 0, 0xff, 0xff]));
    const body = deflated(
      new Uint8Array(),
      Buffer.concat([emptyBlocks, deflateRawSync(new Uint8Array())]),
    );
    expect(await refusal(rawZip([{ name: "a", body }]))).toBeUndefined();
    const shared = { name: "b", body, sharesFirst: true };
    expect(await refusal(rawZip([{ name: "a", body }, shared]))).toBe("corrupt");
  });

  it("여러 겹 ZIP 은 안쪽을 풀지 않고, 안쪽을 따로 읽어도 상한에 걸린다", async () => {
    const bomb = rawZip([{ name: "0", body: deflated(Buffer.alloc(50_000_000)) }]);
    const middle = rawZip(
      Array.from({ length: 16 }, (_, index) => ({ name: `${index}.zip`, body: stored(bomb) })),
    );
    const outer = await readZip(rawZip([{ name: "book.zip", body: stored(middle) }]));
    expect(middle.equals(outer.get("book.zip")!)).toBe(true);
    const inner = await readZip(outer.get("book.zip")!);
    expect(bomb.equals(inner.get("0.zip")!)).toBe(true);
    expect(await refusal(inner.get("0.zip")!)).toBe("too-compressed");
  });
});

describe("경로", () => {
  it.each([
    "../a",
    "OEBPS/../../a",
    "OEBPS/..",
    "../",
    "/etc/passwd",
    "C:/a",
    "./C:/a",
    "..\\a",
    "OEBPS\\a",
    ".",
    "",
  ])("%j 를 거절한다", async (name) => {
    expect(await refusal(rawZip([{ name, body: hello }]))).toBe("unsafe-path");
  });

  it("UTF-8 표시가 없는 역슬래시 이름도 거절한다", async () => {
    expect(await refusal(rawZip([{ name: "OEBPS\\a", body: hello, flags: 0 }]))).toBe(
      "unsafe-path",
    );
  });

  it("UTF-8 이 아닌 이름의 역슬래시도 거절한다", async () => {
    const name = Buffer.from([0xb0, 0xa1, 0x5c, 0x61]);
    expect(await refusal(rawZip([{ name, body: hello, flags: 0 }]))).toBe("unsafe-path");
  });

  it.each([
    ["같은 이름", "a/b", "a/b"],
    ["정리하면 같은 이름", "a/b", "a/.//b"],
    ["NFC 와 NFD", "가.xhtml".normalize("NFC"), "가.xhtml".normalize("NFD")],
  ])("%s 이 겹치면 거절한다", async (_, first, second) => {
    const entries = [first, second].map((name) => ({ name, body: hello }));
    expect(await refusal(rawZip(entries))).toBe("duplicate-path");
  });

  it("점이 든 평범한 이름을 읽고 폴더 항목은 뺀다", async () => {
    const names = ["OEBPS/", "./OEBPS/a..b.xhtml", "OEBPS/..c", "__proto__", "\u{FEFF}a"];
    const files = await readZip(rawZip(names.map((name) => ({ name, body: hello }))));
    expect([...files.keys()]).toEqual(["OEBPS/a..b.xhtml", "OEBPS/..c", "__proto__", "\u{FEFF}a"]);
  });

  it("UTF-8 표시가 없는 한글 이름을 그대로 읽는다", async () => {
    const files = await readZip(rawZip([{ name: "본문/1화.xhtml", body: hello, flags: 0 }]));
    expect([...files.keys()]).toEqual(["본문/1화.xhtml"]);
  });

  it("UTF-8 이 아닌 이름이 하나 있어도 책을 읽는다", async () => {
    const eucKr = Buffer.from([0xb0, 0xa1]);
    const files = await readZip(
      rawZip([
        { name: eucKr, body: hello, flags: 0 },
        { name: "a", body: hello },
      ]),
    );
    expect(files.size).toBe(2);
    expect(files.has("a")).toBe(true);
  });
});

describe("망가진 아카이브", () => {
  it("암호를 건 항목과 모르는 압축 방식은 지원하지 않는다고 알린다", async () => {
    expect(await refusal(rawZip([{ name: "a", body: deflated(text("a")), flags: 1 }]))).toBe(
      "unsupported",
    );
    expect(await refusal(rawZip([{ name: "a", body: { ...hello, method: 12 } }]))).toBe(
      "unsupported",
    );
  });

  it("ZIP 이 아니거나 잘린 파일, 내용이 바뀐 파일을 거절한다", async () => {
    const good = rawZip([{ name: "a", body: deflated(text("원고 ".repeat(100))) }]);
    expect(await refusal(new Uint8Array())).toBe("corrupt");
    expect(await refusal(text("not a zip"))).toBe("corrupt");
    expect(await refusal(good.subarray(0, -5))).toBe("corrupt");
    expect(await refusal(rawZip([{ name: "a", body: { ...hello, crc: 1 } }]))).toBe("corrupt");
  });

  it("아무 바이트나 바뀌어도 읽거나 ZipError 로 끝난다", async () => {
    const good = rawZip([
      { name: "a", body: deflated(text("원고 ".repeat(20))) },
      { name: "b", body: hello },
    ]);
    const outcomes = await Promise.all(
      Array.from(good, (byte, index) =>
        [0, 0xff, (byte + 1) % 256].map(async (changed) => {
          const broken = Buffer.from(good);
          broken[index] = changed;
          return await readZip(broken).then(
            () => "read",
            (error: Error) => error.name,
          );
        }),
      ).flat(),
    );
    expect(new Set(outcomes)).toEqual(new Set(["read", "ZipError"]));
  });

  it("오류에 파일 이름과 내용을 담지 않는다", async () => {
    const secret = "비밀원고";
    const archives = [
      rawZip([{ name: `../${secret}`, body: hello }]),
      rawZip([{ name: `\\${secret}`, body: hello, flags: 0 }]),
      rawZip([{ name: secret, body: { ...stored(text(secret)), crc: 1 } }]),
      rawZip([{ name: secret, body: { ...stored(text(secret)), method: 8 } }]),
      rawZip([{ name: secret, body: stored(text(secret)), claimedSize: 1 }]),
    ];
    for (const archive of archives) {
      // biome-ignore lint/performance/noAwaitInLoops: 실패한 아카이브를 바로 알 수 있게 차례로 본다.
      const error: Error = await readZip(archive).then(
        () => expect.unreachable(),
        (reason) => reason,
      );
      expect(`${error.stack} ${String(error.cause)}`).not.toContain(secret);
    }
  });
});
