import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import process from "node:process";
import { buffer } from "node:stream/consumers";
import type { ChapterDoc } from "@epub/chapter";
import { describe, expect, it } from "vitest";
import { BASIC_STYLE, bookStyleCss, WEB_NOVEL_STYLE } from "../src/bookStyle.js";
import {
  type Book,
  type BookAsset,
  BuildError,
  type BuildErrorCode,
  buildEpub,
  OpfError,
  readOpf,
  readToc,
  readZip,
} from "../src/index.js";
import { bookOf, doc, image, OPTIONS, PNG, png, say } from "./sampleBook.js";

const build = async (book: Book) => buffer(buildEpub(book, OPTIONS));

/** 만든 책을 다시 연다. */
async function open(book: Book) {
  const files = await readZip(await build(book));
  const text = (path: string) => Buffer.from(files.get(path)!).toString();
  const rootfile = /full-path="(?<path>[^"]+)"/u.exec(text("META-INF/container.xml"));
  const opfPath = rootfile!.groups!.path!;
  const opf = readOpf(text(opfPath), opfPath);
  const [first, ...rest] = opf.spine.map((path) => ({ path, title: "" }));
  const { toc, warnings } = readToc({ path: opf.toc!.path, xml: text(opf.toc!.path) }, [
    first!,
    ...rest,
  ]);
  return { files, text, opf, toc, warnings };
}

const chapterPath = (index: number) => `OEBPS/text/chapter-${index + 1}.xhtml`;
const link = (title: string, index: number, children: unknown[] = []) => ({
  title,
  target: { path: chapterPath(index) },
  children,
});

describe("목차", () => {
  it("없거나 쓸 항목이 없으면 챕터 제목으로 만든다", async () => {
    const expected = [link("1화", 0), link("2화", 1), link("3화", 2)];
    expect((await open(bookOf())).toc).toEqual(expected);
    const toc = [{ title: "빈 묶음", children: [{ title: "더 빈 묶음", children: [] }] }];
    expect((await open(bookOf({ toc }))).toc).toEqual(expected);
  });

  it("준 목차의 순서와 중첩을 지키고, 하위 항목이 없는 묶는 제목은 뺀다", async () => {
    const { toc, warnings } = await open(
      bookOf({
        toc: [
          { title: "3화", chapter: 2, children: [] },
          { title: "빈 묶음", children: [] },
          {
            title: "1부",
            children: [
              { title: "1화", chapter: 0, children: [{ title: "2화", chapter: 1, children: [] }] },
            ],
          },
        ],
      }),
    );
    expect(warnings).toEqual([]);
    expect(toc).toEqual([
      link("3화", 2),
      { title: "1부", children: [link("1화", 0, [link("2화", 1)])] },
    ]);
  });
});

describe("표지", () => {
  it("OPF 의 표지, 첫 스파인 문서, 랜드마크가 된다", async () => {
    const { opf, text } = await open(bookOf({ coverId: "c", assets: [png("c")] }));
    expect(opf.coverPath).toBe("OEBPS/images/image-1.png");
    expect(opf.spine[0]).toBe("OEBPS/text/cover.xhtml");
    expect(text("OEBPS/text/cover.xhtml")).toMatch(
      /<body><figure><img src="\.\.\/images\/image-1\.png" alt="검은 별"\s*\/><\/figure><\/body>/u,
    );
    expect(text(opf.toc!.path)).toMatch(
      /<a (?=[^>]*epub:type="cover")(?=[^>]*href="text\/cover.xhtml")/u,
    );
  });

  it("없는 책에는 표지 페이지도 랜드마크도 없다", async () => {
    const { opf, text } = await open(bookOf());
    expect(opf.coverPath).toBeUndefined();
    expect(opf.spine).toEqual([chapterPath(0), chapterPath(1), chapterPath(2), opf.toc!.path]);
    expect(text(opf.toc!.path)).not.toContain('"cover"');
  });
});

describe("고쳐 쓰기", () => {
  it("제목과 메타데이터에서 XML 이 받지 않는 글자를 뺀다", async () => {
    const dirty = (value: string) =>
      `${value.slice(0, 1)}\u0000\u000B\uD800\uFFFE${value.slice(1)}`;
    const { opf, toc, text } = await open(
      bookOf({
        title: dirty("제목"),
        metadata: {
          author: dirty("저자"),
          isbn: dirty("9788900000001"),
          subjects: [dirty("주제")],
          contributors: [{ name: dirty("이름"), role: dirty("ill") }],
        },
        chapters: [{ title: dirty("1화"), doc: doc(say("글")) }],
      }),
    );
    expect(opf).toMatchObject({
      title: "제목",
      metadata: {
        author: "저자",
        isbn: "9788900000001",
        subjects: ["주제"],
        contributors: [{ name: "이름", role: "ill" }],
      },
    });
    expect(toc).toEqual([link("1화", 0)]);
    expect(text(chapterPath(0))).toContain("<title>1화</title>");
  });

  it.each([
    ["ko_KR", "ko-KR"],
    [" zh_Hant_TW\n", "zh-Hant-TW"],
    ["zh-yue", "zh-yue"],
    ["de-CH-1901-u-co-phonebk-x-a", "de-CH-1901-u-co-phonebk-x-a"],
    ["x-novel", "x-novel"],
  ])("언어 %j 를 %s 로 적는다", async (language, expected) => {
    const { opf, text } = await open(bookOf({ language }));
    expect(opf.language).toBe(expected);
    expect(text(chapterPath(0))).toContain(` lang="${expected}"`);
  });

  it.each(["한국어", "ko-", "Korean", "Korean language", "k"])(
    "언어 태그가 아닌 %j 는 거절한다",
    (language) => {
      expect(() => buildEpub(bookOf({ language }), OPTIONS)).toThrow(
        new BuildError("invalid-language"),
      );
    },
  );
});

describe("만들 수 없는 책은 스트림을 주기 전에 던진다", () => {
  it.each<[BuildErrorCode, number | undefined, Partial<Book>]>([
    ["no-chapters", undefined, { chapters: [] }],
    [
      "missing-image",
      1,
      {
        chapters: [
          { title: "1화", doc: doc(image("a")) },
          { title: "2화", doc: doc({ type: "blockquote", content: [image("비밀")] }) },
        ],
        assets: [png("a")],
      },
    ],
    [
      "missing-image",
      0,
      {
        chapters: [{ title: "1화", doc: doc(image("font")) }],
        assets: [{ id: "font", mediaType: "font/woff2", data: new Uint8Array() }],
      },
    ],
    ["missing-cover", undefined, { coverId: "비밀" }],
    ["missing-chapter", undefined, { toc: [{ title: "비밀", chapter: 3, children: [] }] }],
    [
      "unsupported-asset",
      undefined,
      { assets: [{ id: "a", mediaType: "text/html", data: new Uint8Array() }] },
    ],
  ])("%s(챕터 %s)", (code, chapter, changes) => {
    const failure = catchError(() => buildEpub(bookOf(changes), OPTIONS));
    expect(failure).toBeInstanceOf(BuildError);
    expect(failure).toMatchObject({ code, chapter });
    expect(String(failure)).not.toContain("비밀");
  });

  it.each([
    ["missing-title", { title: " \u0000" }],
    ["missing-language", { language: "\u0000 " }],
  ] as const)("%s", (code, changes) => {
    expect(() => buildEpub(bookOf(changes), OPTIONS)).toThrow(new OpfError(code));
  });
});

function catchError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe("흘려 만들기", () => {
  it("에셋을 하나씩 열고 닫으며 내용을 그대로 담는다", async () => {
    const events: string[] = [];
    const contents = Array.from({ length: 3 }, () => randomBytes(200_000));
    const assets = contents.map(
      (bytes, index): BookAsset => ({
        id: `${index}`,
        mediaType: index === 2 ? "font/woff2" : "image/jpeg",
        async *data() {
          events.push(`open ${index}`);
          yield bytes.subarray(0, 100_000);
          yield bytes.subarray(100_000);
          events.push(`close ${index}`);
        },
      }),
    );
    const { files } = await open(bookOf({ assets }));
    expect(events).toEqual(["open 0", "close 0", "open 1", "close 1", "open 2", "close 2"]);
    const paths = ["images/image-1.jpg", "images/image-2.jpg", "fonts/font-3.woff2"];
    expect(
      paths.map((path) => contents.findIndex((bytes) => bytes.equals(files.get(`OEBPS/${path}`)!))),
    ).toEqual([0, 1, 2]);
  });

  it("에셋이 건 시간 제한에 걸리면 그 오류로 끝난다", async () => {
    const stalled: BookAsset = {
      id: "a",
      mediaType: "image/png",
      async *data() {
        yield PNG;
        const signal = AbortSignal.timeout(20);
        await new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        });
      },
    };
    await expect(build(bookOf({ assets: [stalled] }))).rejects.toMatchObject({
      name: "TimeoutError",
    });
  });
});

it("같은 입력이면 바이트까지 같다", async () => {
  const book = () =>
    bookOf({
      coverId: "c",
      assets: [png("c")],
      toc: [{ title: "1부", children: [{ title: "1화", chapter: 0, children: [] }] }],
    });
  const first = await build(book());
  expect(first.equals(await build(book()))).toBe(true);
});

it("스타일을 고른 책은 그 CSS 로 만든다", async () => {
  const { text } = await open(bookOf({ style: WEB_NOVEL_STYLE }));
  expect(text("OEBPS/style.css")).toBe(bookStyleCss(WEB_NOVEL_STYLE));
});

it("스타일이 없는 책의 모든 챕터가 기본 스타일을 쓴다", async () => {
  const { text } = await open(bookOf());
  expect(text("OEBPS/style.css")).toBe(bookStyleCss(BASIC_STYLE));
  expect(text(chapterPath(2))).toMatch(
    /<link (?=[^>]*rel="stylesheet")(?=[^>]*href="\.\.\/style\.css")/u,
  );
});

const WORDS = [
  "검은",
  "별이",
  "바다",
  "위로",
  "천천히",
  "떠올랐다",
  "그는",
  "칼을",
  "쥐고",
  "말없이",
  "돌아섰다",
];

/** 웹소설 한 화 길이(약 25 KB)의 챕터. */
function novelChapter(seed: number): ChapterDoc {
  let state = seed + 1;
  const word = () => {
    state = (state * 48_271) % 2_147_483_647;
    return `${WORDS[state % WORDS.length]}${state % 97}`;
  };
  const paragraphs = Array.from({ length: 80 }, () =>
    say(Array.from({ length: 30 }, word).join(" ")),
  );
  return doc(say("시작"), ...paragraphs);
}

it("1 000 챕터 책을 내보내기 예산에서 검증 몫을 뺀 14초 안에 만든다", {
  timeout: 60_000,
}, async () => {
  const chapters = Array.from({ length: 1000 }, (_, at) => ({
    title: `${at + 1}화`,
    doc: novelChapter(at),
  }));
  const before = process.cpuUsage();
  const epub = await build(bookOf({ chapters }));
  const { user, system } = process.cpuUsage(before);
  expect((await readZip(epub)).size).toBe(1005);
  expect((user + system) / 1_000_000).toBeLessThan(14);
});
