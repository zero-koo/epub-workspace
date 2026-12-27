// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import { Buffer } from "node:buffer";
import { buffer } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { FILE_QUOTA_BYTES } from "@epub/backend/convex/files.js";
import { jpeg, png, pngOf, woff2 } from "@epub/backend/tests/sampleFiles.js";
import { type BookWarning, parseEpub, writeEpubZip } from "@epub/epub";
import { comparable } from "@epub/fixtures/src/comparable.js";
import {
  READABLE,
  type REFUSED,
  sanitized,
  syntheticBook,
} from "@epub/fixtures/tests/bookFiles.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bytes, type EpubParts, epub, item } from "./epubFile.js";
import { found, setUpImport } from "./importWorld.js";

const OVERSIZE = "edge/oversize-compressed.epub";

const logged: string[] = [];

beforeEach(() => {
  logged.length = 0;
  for (const level of ["debug", "error", "info", "log", "warn"] as const) {
    vi.spyOn(console, level).mockImplementation((...given: unknown[]) => {
      logged.push(given.map(String).join(" "));
    });
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const svg = (body: string) => bytes(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`);
const SQUARE = '<rect width="9" height="9" fill="green"/>';
const CLEAN_SVG = bytes(
  `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">${SQUARE}</svg>`,
);

const withPicture = async () =>
  await epub(['<p>비밀 원고</p><p><img src="a.png" alt="비밀 그림"/></p>'], {
    files: { "a.png": ["image/png", png] },
  });

const failure = (error: string) => ({
  progress: { status: "failed", error, finishedAt: expect.any(Number) },
});

describe("끝까지 가져온다", () => {
  it.each(READABLE)("%s 를 저장하고 다시 읽으면 parseEpub 의 결과와 같다", async (_, read) => {
    const file = await read();
    const world = await setUpImport();
    const { progress, warnings, omittedWarnings } = await world.runImport(file);
    expect(progress.status).toBe("done");

    const parsed = await parseEpub(file);
    const expected = await sanitized(parsed.book);
    expect(await comparable(await world.storedBook())).toEqual(await comparable(expected));
    expect(codesOf(warnings)).toEqual(await expectedCodes(world, parsed.warnings));
    expect(omittedWarnings).toBe(0);
  });

  it("단계마다 걸린 시간을 책의 글과 이름 없이 남긴다", async () => {
    const world = await setUpImport();
    await world.runImport(await withPicture());
    const measured = logged
      .map((line) => JSON.parse(line))
      .find(({ event }) => event === "import.measured");
    expect(measured).toMatchObject({ kind: "import", chapters: 1, assets: 1 });
    expect(logged.join()).not.toMatch(/비밀|a\.png|blob\.test|signature/u);
  });
});

type World = Awaited<ReturnType<typeof setUpImport>>;

const codesOf = (warnings: readonly { code: string; chapterId?: string; location?: string }[]) =>
  warnings.map(({ code, chapterId, location }) => ({ code, chapterId, location }));

/** 읽을 때의 경고에 챕터의 id 를 붙인 것. */
async function expectedCodes(world: World, warnings: readonly BookWarning[]) {
  const chapters = await world.chaptersInOrder();
  return warnings.map(({ code, chapter, path }) => ({
    code,
    chapterId: chapter === undefined ? undefined : chapters[chapter]?._id,
    location: path?.join("."),
  }));
}

const bomb = async () =>
  await buffer(writeEpubZip([{ path: "a.xhtml", data: new Uint8Array(20_000_000) }]));

/** ZIP 라이브러리는 `../` 를 적어 주지 않아 만든 파일에서 이름만 바꾼다. */
async function escaping(): Promise<Uint8Array> {
  const file = await epub(["<p>글</p>"], { extra: { "@@/비밀.xhtml": bytes("<p/>") } });
  return Buffer.from(Buffer.from(file).toString("latin1").replaceAll("@@/", "../"), "latin1");
}

/** 거절하는 픽스처가 늘면 타입 검사가 여기를 채우게 한다. 80 MB 를 넘는 것은 올리지도 못해 따로 본다. */
const FIXTURE_ERRORS: Record<Exclude<keyof typeof REFUSED, typeof OVERSIZE>, string> = {
  "edge/drm.epub": "drm-protected",
  "edge/xxe-opf.epub": "xml-doctype",
  "edge/billion-laughs.epub": "xml-doctype",
  "vertical-writing.epub": "vertical-writing",
};

describe("거절", () => {
  it.each<readonly [name: string, read: () => Promise<Uint8Array>, error: string]>([
    ...Object.entries(FIXTURE_ERRORS).map(
      ([name, error]) => [name, async () => await syntheticBook(name), error] as const,
    ),
    ["ZIP 폭탄", bomb, "zip-too-compressed"],
    ["경로 탈출", escaping, "zip-unsafe-path"],
    ["ZIP 이 아닌 파일", () => Promise.resolve(bytes("비밀 원고")), "zip-corrupt"],
    [
      "책 밖을 가리키는 매니페스트",
      async () =>
        await epub(["<p>글</p>"], { manifest: item("https://evil.example/a.png", "image/png") }),
      "opf-remote-resource",
    ],
  ])("%s: 이유를 남기고 아무것도 남기지 않는다", async (_, read, error) => {
    const world = await setUpImport();
    expect(await world.runImport(await read())).toMatchObject(failure(error));
    expect(await world.leftovers()).toBe(0);
    expect(logged.join()).not.toContain("비밀");
  });

  it("80 MB 를 넘는 파일은 올리기 전에, 속여 올려도 시작하기 전에 거절한다", async () => {
    const world = await setUpImport();
    const oversize = await syntheticBook(OVERSIZE);
    await expect(world.beginImport(oversize)).rejects.toThrow(
      expect.objectContaining({ data: { code: "file-too-large" } }),
    );
    const { importId } = await world.importing.request({
      byteSize: 80_000_000,
      requestKey: "속임",
    });
    const [file] = await world.rows("files");
    world.blob.files.set(found(file).pathname, { bytes: oversize, etag: "etag" });
    await world.importing.begin(importId);
    await world.settle();
    expect(await world.importing.get(importId)).toMatchObject(failure("file-too-large"));
    expect(world.requests).toEqual([]);
    expect(await world.leftovers()).toBe(0);
  });

  it("원본이 등록한 것과 다르거나 읽히지 않으면 구별되는 이유로 끝난다", async () => {
    for (const [answer, error] of [
      [new Response("x", { headers: { etag: "other" } }), "source-changed"],
      [new Response("x", { status: 403 }), "source-unreadable"],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: 가짜 세계는 fetch 를 하나씩 바꿔 끼운다
      const world = await setUpImport();
      world.hooks.onDownload = () => Promise.resolve(answer);
      expect(await world.runImport(await withPicture())).toMatchObject(failure(error));
      expect(await world.leftovers()).toBe(0);
    }
  });

  it("등록한 크기보다 짧게 오거나 길게 온 원본은 쓰지 않는다", async () => {
    const file = await withPicture();
    for (const body of [file.slice(1), Uint8Array.from([...file, 0])]) {
      // biome-ignore lint/performance/noAwaitInLoops: 가짜 세계는 fetch 를 하나씩 바꿔 끼운다
      const world = await setUpImport();
      world.hooks.onDownload = async () => {
        const [source] = [...world.blob.files.values()];
        return new Response(body, { headers: { etag: found(source).etag } });
      };
      expect(await world.runImport(file)).toMatchObject(failure("source-unreadable"));
    }
  });

  it("작가의 저장 한도를 넘기면 그 이유로 끝나고 아무것도 남기지 않는다", async () => {
    const world = await setUpImport();
    world.hooks.onCall = async (path) => {
      if (path === "importJob:requestAssetUploads") {
        await world.inDb(async ({ db }) => {
          const [usage] = await db.query("ownerUsage").take(1);
          await db.patch("ownerUsage", found(usage)._id, { fileBytes: FILE_QUOTA_BYTES });
        });
      }
    };
    expect(await world.runImport(await withPicture())).toMatchObject(
      failure("file-quota-exceeded"),
    );
    expect(await world.leftovers()).toBe(0);
  });

  it("챕터가 너무 많다는 답을 받으면 그 이유로 끝나고 아무것도 남기지 않는다", async () => {
    const world = await setUpImport();
    world.hooks.onCall = async (path) =>
      await Promise.resolve(
        path === "importJob:writeChapters"
          ? Response.json(
              { status: "error", errorMessage: "", errorData: { code: "too-many-chapters" } },
              { status: 560 },
            )
          : undefined,
      );
    expect(await world.runImport(await withPicture())).toMatchObject(failure("too-many-chapters"));
    expect(await world.leftovers()).toBe(0);
  });
});

describe("SVG", () => {
  it.each([
    ["edge/svg-with-script.epub", 1],
    ["edge/malicious-svg.epub", 8],
  ])("%s 는 정화본만 저장한다", async (name, count) => {
    const world = await setUpImport();
    const file = await syntheticBook(name);
    expect((await world.runImport(file)).progress.status).toBe("done");
    const { assets } = await world.storedBook();
    expect(assets).toHaveLength(count);
    const originals = (await parseEpub(file)).book.assets.map(({ data }) => textOf(data));
    const kept = [...world.blob.files.values()].map(({ bytes: data }) => textOf(data));
    // 원본 EPUB 은 그대로 보관한다. 나머지는 모두 정화본이다.
    expect(kept).toHaveLength(count + 1);
    for (const text of kept.filter((each) => !each.startsWith("PK"))) {
      expect(originals).not.toContain(text);
      expect(text).toContain(SQUARE);
      expect(text).not.toMatch(/script|alert|\bon\w+=|foreign|animate|<set|evil|@import/u);
    }
  });

  it("정화하지 못한 SVG 는 올리지 않고 대체 텍스트와 챕터의 경고를 남긴다", async () => {
    const world = await setUpImport();
    const { progress, warnings } = await world.runImport(
      await epub(
        [
          "<p>1화</p>",
          '<p>앞</p><figure><img src="bad.svg" alt="지도"/><figcaption>캡션</figcaption></figure><p><img src="ok.svg" alt=""/></p>',
        ],
        {
          files: {
            "bad.svg": ["image/svg+xml", bytes("<svg onload='alert(1)'")],
            "ok.svg": ["image/svg+xml", svg(SQUARE)],
          },
        },
      ),
    );
    expect(progress.status).toBe("done");
    const { chapters, assets } = await world.storedBook();
    expect(assets).toHaveLength(1);
    expect(chapters[1]?.doc.content).toEqual([
      say("앞"),
      {
        type: "paragraph",
        content: [
          { type: "text", text: "지도" },
          { type: "hard_break" },
          { type: "text", text: "캡션" },
        ],
      },
      { type: "image", attrs: { src: assets[0]?.id, alt: "" } },
    ]);
    const [, second] = await world.rows("chapters");
    expect(warnings).toEqual([
      expect.objectContaining({ code: "image-removed", chapterId: second?._id, location: "1" }),
    ]);
  });

  it("정화에 쓰는 시간이 다 되면 나머지 SVG 만 빼고 챕터에 알린다", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const waits: unknown[] = [];
    const world = await setUpImport({
      sanitizeBudgetMs: 100_000,
      sanitizeSvg: async (data, options) => {
        waits.push(options?.maxWaitMs);
        vi.advanceTimersByTime(60_000);
        return await Promise.resolve({ status: "sanitized", bytes: data });
      },
    });
    const names = ["1.svg", "2.svg", "3.svg", "4.png"];
    const { progress, warnings } = await world.runImport(
      await epub(
        names.map((name) => `<p><img src="${name}" alt="${name}"/></p>`),
        {
          files: {
            ...Object.fromEntries(
              names.slice(0, 3).map((name) => [name, ["image/svg+xml", CLEAN_SVG] as const]),
            ),
            "4.png": ["image/png", png],
          },
        },
      ),
    );
    expect(progress.status).toBe("done");
    expect(waits).toEqual([100_000, 40_000]);
    const { chapters } = await world.storedBook();
    expect(chapters.map(({ doc }) => doc.content?.[0]?.type)).toEqual([
      ...["image", "image", "paragraph", "image"],
    ]);
    const [, , third] = await world.chaptersInOrder();
    expect(warnings).toEqual([
      expect.objectContaining({ code: "image-removed", chapterId: third?._id }),
    ]);
  });

  it("정화하는 스레드가 뜨지 않으면 SVG 를 빼지 않고 가져오기를 실패로 끝낸다", async () => {
    const world = await setUpImport({
      sanitizeSvg: async () => await Promise.reject(new Error("뜨지 않았다")),
    });
    const file = await syntheticBook("edge/svg-with-script.epub");
    expect(await world.runImport(file)).toMatchObject(failure("internal-error"));
    expect(await world.leftovers()).toBe(0);
  });
});

const textOf = (data: unknown) => new TextDecoder().decode(data as Uint8Array);
const say = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

describe("받지 못한 파일", () => {
  it("10 MB 나 5천만 화소를 넘는 이미지만 빠지고 나머지는 남는다", async () => {
    const world = await setUpImport();
    const heavy = new Uint8Array(10_000_001);
    heavy.set(png);
    const { progress, warnings } = await world.runImport(
      await epub(
        [
          '<p><img src="heavy.png" alt="무거운 그림"/></p><p><img src="huge.png" alt=""/></p>',
          '<p><img src="ok.jpg" alt=""/></p><p><img src="huge.png" alt="큰 그림"/></p>',
        ],
        {
          files: {
            "heavy.png": ["image/png", heavy],
            "huge.png": ["image/png", pngOf(50_000_001, 1)],
            "ok.jpg": ["image/jpeg", jpeg],
            "unused.png": ["image/png", pngOf(50_000_001, 1)],
            "font.woff2": ["font/woff2", woff2],
          },
        },
      ),
    );
    expect(progress.status).toBe("done");
    const { chapters, assets } = await world.storedBook();
    expect(assets.map(({ mediaType }) => mediaType)).toEqual(["image/jpeg", "font/woff2"]);
    expect(chapters.map(({ doc }) => doc.content)).toEqual([
      [say("무거운 그림"), { type: "paragraph" }],
      [{ type: "image", attrs: { src: assets[0]?.id, alt: "" } }, say("큰 그림")],
    ]);
    const [first, second] = await world.rows("chapters");
    expect(codesOf(warnings)).toEqual([
      { code: "image-removed", chapterId: first?._id, location: "0" },
      { code: "image-removed", chapterId: second?._id, location: "1" },
      { code: "asset-skipped", chapterId: undefined, location: undefined },
    ]);
    // 쓰지 않는 파일이 남지 않는다. 원본과 저장한 둘이다.
    await world.leftovers();
    expect(await world.rows("files")).toHaveLength(3);
    expect(world.blob.files.size).toBe(3);
  });

  it("Blob 이 거절한 올리기 하나는 그 이미지만 빼고, 답만 잃은 올리기는 그대로 쓴다", async () => {
    const file = await epub(
      ['<p><img src="a.png" alt="가"/></p><p><img src="b.jpg" alt="나"/></p>'],
      { files: { "a.png": ["image/png", png], "b.jpg": ["image/jpeg", jpeg] } },
    );
    const world = await setUpImport();
    world.hooks.onUpload = (_, contentType) =>
      Promise.resolve(
        contentType === "image/png" ? new Response(null, { status: 503 }) : undefined,
      );
    expect(codesOf((await world.runImport(file)).warnings)).toMatchObject([
      { code: "image-removed", location: "0" },
    ]);
    expect((await world.storedBook()).assets).toHaveLength(1);

    const other = await setUpImport();
    let uploads = 0;
    vi.stubGlobal(
      "fetch",
      dropAnswer(globalThis.fetch, () => {
        uploads += 1;
      }),
    );
    expect((await other.runImport(file)).progress.status).toBe("done");
    expect(uploads).toBe(2);
    expect((await other.storedBook()).assets).toHaveLength(2);
  });

  it("표지가 될 수 없는 형식은 본문에 나올 때만 저장하고 표지를 비운다", async () => {
    const parts: EpubParts = {
      files: { "cover.svg": ["image/svg+xml", svg(SQUARE)] },
      cover: "cover.svg",
    };
    const shown = await setUpImport();
    const { warnings } = await shown.runImport(
      await epub(["<p>글</p>", '<p>글</p><p><img src="cover.svg" alt=""/></p>'], parts),
    );
    expect(codesOf(warnings)).toMatchObject([{ code: "cover-skipped" }]);
    const book = await shown.storedBook();
    expect(book.assets).toHaveLength(1);
    expect(book).not.toHaveProperty("coverId");

    const unshown = await setUpImport();
    const result = await unshown.runImport(await epub(["<p>글</p>"], parts));
    expect(codesOf(result.warnings)).toMatchObject([{ code: "cover-skipped" }]);
    expect((await unshown.storedBook()).assets).toEqual([]);
  });

  it("50개가 넘는 이미지를 나눠 올리고 차례를 지킨다", async () => {
    const files = Object.fromEntries(
      Array.from({ length: 120 }, (_, at) => [
        `${at}.png`,
        ["image/png", pngOf(at + 1, 1)] as const,
      ]),
    );
    const world = await setUpImport();
    const file = await epub(["<p>글</p>"], { files });
    expect((await world.runImport(file)).progress.status).toBe("done");
    expect(await comparable(await world.storedBook())).toEqual(
      await comparable((await parseEpub(file)).book),
    );
  });

  it("한 묶음의 이미지를 20개까지 함께 올린다", async () => {
    const files = Object.fromEntries(
      Array.from({ length: 50 }, (_, at) => [
        `${at}.png`,
        ["image/png", pngOf(at + 1, 1)] as const,
      ]),
    );
    const world = await setUpImport();
    let uploading = 0;
    let most = 0;
    world.hooks.onUpload = async () => {
      uploading += 1;
      most = Math.max(most, uploading);
      await sleep(5);
      uploading -= 1;
    };
    const { progress } = await world.runImport(await epub(["<p>글</p>"], { files }));
    expect(progress.status).toBe("done");
    expect(most).toBe(20);
  });

  it("Blob 이 요청이 많다고 답한 이미지는 쉬었다가 다시 올린다", async () => {
    const world = await setUpImport();
    let calls = 0;
    world.hooks.onUpload = () => {
      calls += 1;
      return Promise.resolve(calls === 1 ? new Response(null, { status: 429 }) : undefined);
    };
    const files = { "1.png": ["image/png", pngOf(1, 1)] as const };
    const { warnings } = await world.runImport(await epub(["<p>글</p>"], { files }));
    expect(warnings).toEqual([]);
    expect((await world.storedBook()).assets).toHaveLength(1);
  });

  it("한 챕터의 501번째 이미지부터는 빼고 알린다", async () => {
    const files = Object.fromEntries(
      Array.from({ length: 501 }, (_, at) => [
        `${at}.png`,
        ["image/png", pngOf(at + 1, 1)] as const,
      ]),
    );
    const world = await setUpImport();
    const body = Object.keys(files)
      .map((name) => `<p><img src="${name}" alt=""/></p>`)
      .join("");
    const { progress, warnings } = await world.runImport(await epub([body, body], { files }));
    expect(progress.status).toBe("done");
    expect(codesOf(warnings)).toMatchObject([
      { code: "image-removed", location: "500" },
      { code: "image-removed", location: "500" },
    ]);
  });
});

/** Blob 에는 올라가지만 답은 끊긴다. */
const dropAnswer =
  (fetch: typeof globalThis.fetch, onUpload: () => void): typeof globalThis.fetch =>
  async (input, init) => {
    const response = await fetch(input, init);
    if (init?.method === "PUT") {
      onUpload();
      throw new TypeError("fetch failed");
    }
    return response;
  };

describe("저장할 수 없는 책의 부분", () => {
  it("이미지의 이름을 id 로 바꿔 상한을 넘은 챕터만 비우고 알린다", async () => {
    const world = await setUpImport();
    const { progress, warnings } = await world.runImport(
      await epub(['<img src="a.png" alt=""/>'.repeat(17_000), "<p>둘째</p>"], {
        files: { "a.png": ["image/png", png] },
      }),
    );
    expect(progress.status).toBe("done");
    const { chapters } = await world.storedBook();
    expect(chapters.map(({ doc }) => doc.content)).toEqual([
      [{ type: "paragraph" }],
      [say("둘째")],
    ]);
    const [first] = await world.chaptersInOrder();
    expect(codesOf(warnings)).toEqual([
      { code: "chapter-too-large", chapterId: first?._id, location: undefined },
    ]);
  });

  it("뺀 이미지의 대체 텍스트가 글자 상한을 넘기면 글만 버리고 본문은 지킨다", async () => {
    const text = "가".repeat(249_990);
    const world = await setUpImport();
    const { warnings } = await world.runImport(
      await epub([`<p>${text}</p><p><img src="huge.png" alt="${"나".repeat(20)}"/></p>`], {
        files: { "huge.png": ["image/png", pngOf(50_000_001, 1)] },
      }),
    );
    const { chapters } = await world.storedBook();
    expect(chapters[0]?.doc.content).toEqual([say(text), { type: "paragraph" }]);
    expect(warnings).toMatchObject([{ code: "image-removed", location: "1" }]);
  });

  it("Convex 가 받지 못할 만큼 많은 주제는 받을 만큼만 보낸다", async () => {
    const world = await setUpImport();
    let sent: unknown;
    world.hooks.onCall = async (path, args) => {
      if (path === "importJob:createProject") {
        sent = args;
      }
      return await Promise.resolve(undefined);
    };
    const { warnings } = await world.runImport(
      await epub(["<p>글</p>"], { metadata: "<dc:subject>ㄱ</dc:subject>".repeat(8193) }),
    );
    expect(sent).toMatchObject({ metadata: { subjects: { length: 8192 } } });
    expect(warnings).toMatchObject([{ code: "book-field-shortened" }]);
  });

  it("8 192줄을 넘는 목차는 쓰지 않고 알린다", async () => {
    const line = '<li><a href="c0.xhtml">글</a></li>';
    const nav = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title/></head><body><nav epub:type="toc"><ol>${line.repeat(8193)}</ol></nav></body></html>`;
    const world = await setUpImport();
    const { progress, warnings } = await world.runImport(
      await epub(["<p>글</p>"], {
        manifest: item("nav.xhtml", "application/xhtml+xml", 'properties="nav"'),
        extra: { "nav.xhtml": bytes(nav) },
      }),
    );
    expect(progress.status).toBe("done");
    expect(warnings).toMatchObject([{ code: "toc-too-large" }]);
    expect(await world.rows("tocs")).toEqual([]);
  });

  it("읽을 때와 저장할 때 모두 이미지를 뺀 챕터는 한 건으로 알린다", async () => {
    const world = await setUpImport();
    const { warnings } = await world.runImport(
      await epub(
        [
          '<p><img src="https://e.example/x.png" alt="밖"/></p><p><img src="huge.png" alt="큰"/></p>',
        ],
        { files: { "huge.png": ["image/png", pngOf(50_000_001, 1)] } },
      ),
    );
    expect(warnings).toMatchObject([
      { code: "image-removed", message: expect.stringContaining("(2번)"), location: "0" },
    ]);
  });
});

describe("멈춤과 다시 부르기", () => {
  const forever = async (signal: AbortSignal | null | undefined): Promise<never> =>
    await new Promise((_, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason));
    });

  it.each([
    ["원본 읽기", { sourceTimeoutMs: 50 }, "source-unreadable", "onDownload"],
    ["올리기", { uploadTimeoutMs: 50 }, "internal-error", "onUpload"],
  ] as const)("%s 가 멈추면 제한 시간 뒤에 실패로 끝난다", async (_, options, error, hook) => {
    const world = await setUpImport(options);
    world.hooks[hook] = forever;
    expect(await world.runImport(await withPicture())).toMatchObject(failure(error));
    expect(await world.leftovers()).toBe(0);
  });

  it("쓰기가 멈추면 작업의 시간 제한에 걸려 실패로 끝난다", async () => {
    const world = await setUpImport();
    const onStuck = vi.fn();
    vi.stubGlobal("fetch", stuckAt("importJob:writeChapters", globalThis.fetch, onStuck));
    world.hooks.editRequest = (job) => ({ ...job, deadlineAt: Date.now() + 1000 });
    expect(await world.runImport(await withPicture())).toMatchObject(failure("internal-error"));
    expect(onStuck).toHaveBeenCalledTimes(1);
    expect(await world.leftovers()).toBe(0);
  });

  const stuckAt =
    (path: string, fetch: typeof globalThis.fetch, onStuck: () => void): typeof globalThis.fetch =>
    async (input, init) => {
      if (!String(init?.body).includes(`"${path}"`)) {
        return await fetch(input, init);
      }
      onStuck();
      return await forever(init?.signal);
    };

  it.each([
    "importJob:createProject",
    "importJob:requestAssetUploads",
    "importJob:registerAssets",
    "importJob:writeChapters",
    "importJob:finish",
  ])("%s 에서 끝났다는 답을 받으면 더 부르지 않는다", async (stopAt) => {
    const world = await setUpImport();
    world.hooks.onCall = async (path) => {
      if (path === stopAt) {
        await world.inDb(async ({ db }) => {
          const [row] = await db.query("imports").take(1);
          await db.patch("imports", found(row)._id, {
            progress: { status: "failed", finishedAt: 0, error: "deadline-exceeded" },
          });
        });
      }
    };
    const { progress } = await world.runImport(await withPicture());
    expect(world.called.at(-1)).toBe(stopAt);
    expect(world.called.filter((path) => path === stopAt)).toHaveLength(1);
    expect(progress).toMatchObject({ error: "deadline-exceeded" });
  });

  it("같은 파일을 두 번 올리면 뒤의 것은 원본을 읽은 뒤 멈춘다", async () => {
    const world = await setUpImport();
    const file = await withPicture();
    let second: Awaited<ReturnType<typeof world.beginImport>> | undefined;
    world.hooks.onCall = async (path) => {
      if (path === "importJob:createProject" && second === undefined) {
        second = await world.beginImport(file, "다시");
        const other = second;
        await vi.waitFor(async () => {
          expect((await world.importing.get(other)).progress.status).toBe("duplicate");
        });
      }
    };
    const first = await world.runImport(file);
    expect(first.progress.status).toBe("done");
    expect((await world.importing.get(found(second))).progress.status).toBe("duplicate");
    expect(await world.rows("projects")).toHaveLength(1);
  });

  it("쓰기 속도 한도에 걸리거나 답을 잃으면 같은 인자로 다시 불러 끝낸다", async () => {
    const world = await setUpImport();
    const seen = new Map<string, unknown[]>();
    world.hooks.onCall = async (path, args) => {
      const calls = [...(seen.get(path) ?? []), args];
      seen.set(path, calls);
      if (path === "jobs:claim" || calls.length > 2) {
        return;
      }
      if (calls.length === 2) {
        throw new TypeError("fetch failed");
      }
      return await Promise.resolve(Response.json({ code: "TooManyWrites" }, { status: 503 }));
    };
    const { progress, warnings } = await world.runImport(await withPicture());
    expect(progress.status).toBe("done");
    expect(warnings).toEqual([]);
    for (const [path, calls] of seen) {
      expect(calls, path).toEqual(new Array(path === "jobs:claim" ? 1 : 3).fill(calls[0]));
    }
    expect(await world.rows("chapters")).toHaveLength(1);
  });

  it("쓴 뒤에 답만 잃어도 챕터가 겹치지 않고, 드러낸 뒤에 잃으면 실패로 적지 않는다", async () => {
    const world = await setUpImport();
    const lost = new Set<string>();
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const response = await inner(input, init);
      const path = /importJob:\w+/u.exec(String(init?.body))?.[0];
      if (path !== undefined && !lost.has(path)) {
        lost.add(path);
        throw new TypeError("fetch failed");
      }
      return response;
    });
    expect((await world.runImport(await withPicture())).progress.status).toBe("done");
    expect(lost).toContain("importJob:finish");
    expect(world.called).not.toContain("importJob:fail");
    expect(await world.rows("chapters")).toHaveLength(1);
  });

  it("한도가 풀리지 않으면 정한 수만 부르고 실패로 끝낸다", async () => {
    const world = await setUpImport();
    world.hooks.onCall = (path) =>
      Promise.resolve(
        path === "importJob:writeChapters"
          ? Response.json({ code: "TooManyWrites" }, { status: 503 })
          : undefined,
      );
    expect(await world.runImport(await withPicture())).toMatchObject(failure("internal-error"));
    expect(world.called.filter((path) => path === "importJob:writeChapters")).toHaveLength(8);
  });
});
