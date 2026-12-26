import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type EpubFile, readZip, writeEpubZip } from "../src/index.js";

const text = (value: string) => new TextEncoder().encode(value);

async function collect(files: readonly EpubFile[], write = writeEpubZip): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of write(files)) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const chapter = Array.from({ length: 1000 }, (_, index) => `${index}번째 문단`).join("\n");

const book: EpubFile[] = [
  { path: "META-INF/container.xml", data: text("<container/>") },
  { path: "OEBPS/본문/1화 시작.xhtml", data: text(chapter) },
  {
    path: "OEBPS/표지.jpg",
    async *data() {
      yield text("앞");
      yield text("뒤");
    },
  },
];

/** 중앙 디렉터리를 직접 읽는다. 읽기 모듈에 기대지 않는다. */
function layout(zip: Buffer) {
  const end = zip.length - 22;
  let at = zip.readUInt32LE(end + 16);
  return Array.from({ length: zip.readUInt16LE(end + 10) }, () => {
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const entry = {
      signatures: [zip.readUInt32LE(at), zip.readUInt32LE(local)],
      name: zip.toString("utf8", at + 46, at + 46 + nameLength),
      flags: zip.readUInt16LE(at + 8),
      method: zip.readUInt16LE(at + 10),
      localMethod: zip.readUInt16LE(local + 8),
      extraLengths: [zip.readUInt16LE(at + 30), zip.readUInt16LE(local + 28)],
    };
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    return entry;
  });
}

describe("ZIP 배치", () => {
  it("mimetype 이 첫 항목이고 압축도 확장 필드도 없다", async () => {
    const zip = await collect(book);
    // OCF 가 정한 자리다. 38바이트째부터 형식 이름이 그대로 보인다.
    expect(zip.readUInt32LE(0)).toBe(0x04_03_4b_50);
    expect(zip.readUInt16LE(6)).toBe(0x8_00);
    expect(zip.readUInt16LE(8)).toBe(0);
    expect(zip.readUInt32LE(18)).toBe(20);
    expect(zip.readUInt32LE(22)).toBe(20);
    expect(zip.readUInt16LE(26)).toBe(8);
    expect(zip.readUInt16LE(28)).toBe(0);
    expect(zip.toString("latin1", 30, 58)).toBe("mimetypeapplication/epub+zip");
    expect(zip.readUInt32LE(58)).toBe(0x04_03_4b_50);
  });

  it("나머지는 준 순서대로 DEFLATE 로 담고 이름이 UTF-8 이라고 적는다", async () => {
    const entries = layout(await collect(book));
    expect(entries.map(({ name }) => name)).toEqual(["mimetype", ...book.map(({ path }) => path)]);
    expect(entries.flatMap(({ signatures }) => signatures)).toEqual(
      entries.flatMap(() => [0x02_01_4b_50, 0x04_03_4b_50]),
    );
    expect(entries.map(({ method }) => method)).toEqual([0, 8, 8, 8]);
    expect(entries.map(({ localMethod }) => localMethod)).toEqual([0, 8, 8, 8]);
    // 11번 비트가 UTF-8 이름, 3번 비트가 크기를 내용 뒤에 적었다는 표시다.
    expect(entries.map(({ flags }) => flags)).toEqual([0x8_00, 0x8_08, 0x8_08, 0x8_08]);
    expect(entries.flatMap(({ extraLengths }) => extraLengths)).toEqual(new Array(8).fill(0));
  });

  it("한글 이름과 내용이 쓰고 읽어도 그대로다. NFD 도 바꾸지 않는다", async () => {
    const nfd = "OEBPS/각주.xhtml".normalize("NFD");
    const files = await readZip(await collect([...book, { path: nfd, data: new Uint8Array() }]));
    expect([...files.keys()]).toEqual(["mimetype", ...book.map(({ path }) => path), nfd]);
    expect(Buffer.from(files.get("OEBPS/본문/1화 시작.xhtml")!).toString()).toBe(chapter);
    expect(Buffer.from(files.get("OEBPS/표지.jpg")!).toString()).toBe("앞뒤");
    expect(files.get(nfd)).toHaveLength(0);
  });
});

describe("같은 입력", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("시각과 시간대가 달라도 바이트까지 같다", async () => {
    const first = await collect(book);
    for (const [now, zone, offset] of [
      ["2031-07-01T12:34:56Z", "America/New_York", 240],
      ["2040-01-02T00:00:00Z", "Asia/Seoul", -540],
      ["2040-01-02T00:00:00Z", "Pacific/Auckland", -780],
    ] as const) {
      vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
      vi.stubEnv("TZ", zone);
      expect(new Date().getTimezoneOffset()).toBe(offset);
      vi.resetModules();
      // biome-ignore lint/performance/noAwaitInLoops: 시각과 시간대는 프로세스에 하나뿐이다.
      const fresh = await import("../src/index.js");
      expect(first.equals(await collect(book, fresh.writeEpubZip))).toBe(true);
    }
  });

  it("같은 내용을 다른 크기로 나눠 흘려도 바이트까지 같다", async () => {
    const image = randomBytes(300_000);
    const inPieces = (size: number): EpubFile => ({
      path: "a.jpg",
      async *data() {
        for (let at = 0; at < image.length; at += size) {
          yield image.subarray(at, at + size);
        }
      },
    });
    const whole = await collect([{ path: "a.jpg", data: image }]);
    expect(whole.equals(await collect([inPieces(1000)]))).toBe(true);
    expect(whole.equals(await collect([inPieces(77_777)]))).toBe(true);
  });
});

describe("흘려 넣기", () => {
  const chunk = randomBytes(64 * 1024);

  /** 이미지 `count` 개. 열고 닫은 순서와 내준 조각 수를 적는다. */
  function images(count: number, chunksEach: number) {
    const seen = { events: [] as string[], chunks: 0 };
    const files = Array.from(
      { length: count },
      (_, index): EpubFile => ({
        path: `${index}.jpg`,
        async *data() {
          seen.events.push(`open ${index}`);
          try {
            for (let sent = 0; sent < chunksEach; sent++) {
              seen.chunks += 1;
              yield chunk;
            }
          } finally {
            seen.events.push(`close ${index}`);
          }
        },
      }),
    );
    return { files, seen };
  }

  it("앞 파일을 닫은 뒤에 다음 파일을 연다", async () => {
    const { files, seen } = images(3, 4);
    await collect(files);
    expect(seen.events).toEqual(["open 0", "close 0", "open 1", "close 1", "open 2", "close 2"]);
  });

  it("받는 쪽이 멈추면 더 읽지 않고, 그만두면 연 파일을 닫는다", async () => {
    const { files, seen } = images(2, 1000);
    const output = writeEpubZip(files);
    for (let received = 0; received < 200_000; ) {
      // biome-ignore lint/performance/noAwaitInLoops: 스트림을 차례로 받는다.
      const { value } = await output.next();
      received += value!.length;
    }
    await wait(50);
    // 받은 것은 약 200 KB 이고 책은 125 MB 다.
    expect(seen.chunks).toBeLessThan(20);
    await output.return(undefined);
    await vi.waitFor(() => expect(seen.events).toEqual(["open 0", "close 0"]));
  });

  it("첫 조각만 받고 그만두면 파일을 열지 않는다", async () => {
    const { files, seen } = images(1, 1);
    const output = writeEpubZip(files);
    await output.next();
    await output.return(undefined);
    await wait(50);
    expect(seen.events).toEqual([]);
  });

  it("파일을 읽다 난 오류를 그대로 던지고 다음 파일을 열지 않는다", async () => {
    const failure = new Error("연결이 끊겼다");
    const { files, seen } = images(1, 1);
    const broken: EpubFile = {
      path: "broken.jpg",
      async *data() {
        yield chunk;
        throw failure;
      },
    };
    await expect(collect([broken, ...files])).rejects.toBe(failure);
    await wait(10);
    expect(seen.events).toEqual([]);
  });
});

describe("경로", () => {
  it.each([
    ["unsafe-path", ["../a"]],
    ["unsafe-path", ["/a"]],
    ["unsafe-path", ["a\\b"]],
    ["unsafe-path", ["a//b"]],
    ["unsafe-path", ["folder/"]],
    ["duplicate-path", ["a", "a"]],
    ["duplicate-path", ["mimetype"]],
  ])("%s: %j", async (code, paths) => {
    const files = paths.map((path) => ({ path, data: text("a") }));
    await expect(collect(files)).rejects.toMatchObject({ name: "ZipError", code });
  });
});
