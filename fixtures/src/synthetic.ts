// biome-ignore-all lint/correctness/noNodejsModules: 픽스처를 만드는 스크립트와 테스트에서만 쓴다
/**
 * 합성 픽스처(docs/ARCHITECTURE.md §12.2). 제품의 쓰기 모듈을 부르지 않고 손으로 적는다. 부르면 쓰기 모듈의 결함이 픽스처에도 들어가 왕복에서 보이지 않는다.
 */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { buffer } from "node:stream/consumers";
import { crc32 } from "node:zlib";
import { ZipFile } from "yazl";

/** 원 스펙의 `0xEPUB` 은 16진수가 아니라서 가장 비슷한 수로 적는다. */
export const FIXTURE_SEED = 0xe9_0b;
/** 픽스처의 바이트를 바꾸면 올리고, 바꾼 이유를 커밋에 적는다. 책마다 패키지 문서에 들어간다. */
export const FIXTURE_GENERATOR_VERSION = 1;

const GENERATOR = `<meta name="generator" content="@epub/fixtures ${FIXTURE_GENERATOR_VERSION}"/>`;

type Files = Record<string, string | Uint8Array>;

export interface SyntheticFixture {
  /** `synthetic/` 아래의 경로. */
  name: string;
  /** 커서 커밋하지 않고 테스트가 그때마다 만든다. `SHA256SUMS` 에는 있다. */
  isLarge?: true;
  files: () => Files;
}

const ENTRY_OPTIONS = { mtime: new Date(2000, 0, 1), forceDosTimestamp: true, compress: false };

/** 압축하지 않는다. DEFLATE 의 결과는 zlib 의 버전과 CPU 에 따라 다르다. */
export async function toEpub({ files }: SyntheticFixture): Promise<Buffer> {
  const zip = new ZipFile();
  for (const [path, data] of Object.entries({ mimetype: "application/epub+zip", ...files() })) {
    zip.addBuffer(Buffer.from(data), path, ENTRY_OPTIONS);
  }
  zip.end();
  return await buffer(zip.outputStream);
}

export const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

const CONTAINER = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`;

const page = (title: string, body: string, head = "") => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="ko" xml:lang="ko">
<head><title>${title}</title>${head}</head>
<body>
${body}
</body>
</html>
`;

const navPage = (toc: string, landmarks = "") =>
  page(
    "차례",
    `<nav epub:type="toc"><h1>차례</h1><ol>${toc}</ol></nav>${
      landmarks &&
      `
<nav epub:type="landmarks" hidden="hidden"><ol>${landmarks}</ol></nav>`
    }`,
  );

interface Item {
  href: string;
  type: string;
  properties?: string;
}

interface Package {
  identifier: string;
  title: string;
  metadata?: string;
  /** 스파인에 순서대로 놓을 문서. */
  spine: readonly string[];
  items?: readonly Item[];
}

const PAGE_TYPE = "application/xhtml+xml";

const opf = ({ identifier, title, metadata = "", spine, items = [] }: Package) => {
  const all: Item[] = [
    { href: "nav.xhtml", type: PAGE_TYPE, properties: "nav" },
    ...spine.map((href) => ({ href, type: PAGE_TYPE })),
    ...items,
  ];
  const idOf = (href: string) => `item-${all.findIndex((item) => item.href === href) + 1}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="book-id">${identifier}</dc:identifier>
<dc:title>${title}</dc:title>
<dc:language>ko</dc:language>
<meta property="dcterms:modified">2026-12-26T00:00:00Z</meta>
${GENERATOR}
${metadata}
</metadata>
<manifest>
${all
  .map(
    ({ href, type, properties }) =>
      `<item id="${idOf(href)}" href="${encodeURI(href)}" media-type="${type}"${
        properties === undefined ? "" : ` properties="${properties}"`
      }/>`,
  )
  .join("\n")}
</manifest>
<spine>
${spine.map((href) => `<itemref idref="${idOf(href)}"/>`).join("\n")}
</spine>
</package>
`;
};

const link = (href: string, title: string, children = "") =>
  `<li><a href="${encodeURI(href)}">${title}</a>${children && `<ol>${children}</ol>`}</li>`;

/** `EPUB/` 아래에 챕터만 있는 EPUB 3. */
function simpleBook(
  { title, spine, ...rest }: Omit<Package, "spine"> & { spine: Record<string, string> },
  files: Files = {},
): Files {
  const paths = Object.keys(spine);
  return {
    "META-INF/container.xml": CONTAINER,
    "EPUB/package.opf": opf({ title, spine: paths, ...rest }),
    "EPUB/nav.xhtml": navPage(paths.map((path, at) => link(path, `${at + 1}화`)).join("")),
    ...Object.fromEntries(paths.map((path) => [`EPUB/${path}`, spine[path] ?? ""])),
    ...files,
  };
}

const uuid = (tail: number) => `urn:uuid:e9000000-0000-4000-8000-${`${tail}`.padStart(12, "0")}`;

const WORDS =
  "검은 별이 바다 위로 천천히 떠올랐다 그는 칼을 쥐고 말없이 돌아섰다 겨울 산길에 눈이 내리고 등불은 오래 흔들렸다 누군가 문을 두드렸지만 아무도 대답하지 않았다".split(
    " ",
  );

/** 같은 시드면 어디서나 같은 수열. Lehmer 생성기다. */
function randomIntegers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state;
  };
}

function prose(chapter: number, paragraphs: number): string {
  const next = randomIntegers(FIXTURE_SEED * 10_000 + chapter);
  const sentence = () =>
    `${Array.from({ length: 5 + (next() % 8) }, () => WORDS[next() % WORDS.length]).join(" ")}.`;
  return Array.from({ length: paragraphs }, () => {
    const text = Array.from({ length: 1 + (next() % 5) }, sentence).join(" ");
    return next() % 4 === 0 ? `<p>“${text}”</p>` : `<p>${text}</p>`;
  }).join("\n");
}

const numbered = <T>(count: number, make: (number: number) => T): T[] =>
  Array.from({ length: count }, (_, at) => make(at + 1));

function koreanNovel(): Files {
  const chapters = numbered(24, (at) => `text/${at}화.xhtml`);
  const entry = (at: number) => link(chapters[at - 1] ?? "", `${at}화`);
  const part = (name: string, from: number, to: number) =>
    `<li><span>${name}</span><ol>${numbered(to - from + 1, (at) => entry(from + at - 1)).join("")}</ol></li>`;
  return {
    "META-INF/container.xml": CONTAINER,
    "EPUB/package.opf": opf({
      identifier: uuid(2),
      title: "검은 별 &amp; 바다",
      metadata: `<dc:identifier>urn:isbn:9788900000001</dc:identifier>
<dc:creator id="author">김하나</dc:creator>
<meta refines="#author" property="role" scheme="marc:relators">aut</meta>
<dc:contributor id="artist">이두리</dc:contributor>
<meta refines="#artist" property="role" scheme="marc:relators">ill</meta>
<dc:publisher>가상 출판사</dc:publisher>
<dc:description>첫 줄.

셋째 줄.</dc:description>
<dc:subject>무협</dc:subject>
<dc:subject>모험</dc:subject>`,
      spine: chapters,
      items: [{ href: "style.css", type: "text/css" }],
    }),
    "EPUB/style.css": "p { margin: 0; text-indent: 1em }\n.scene { text-align: center }\n",
    "EPUB/nav.xhtml": navPage(
      `${part("1부 겨울", 1, 8)}${part("2부 바다", 9, 16)}${link(
        chapters[16] ?? "",
        "3부 별",
        numbered(7, (at) => entry(17 + at)).join(""),
      )}`,
    ),
    ...Object.fromEntries(
      chapters.map((path, at) => [
        `EPUB/${path}`,
        page(
          `${at + 1}화`,
          `<h1>제${at + 1}화</h1>
${prose(at, 12)}
<hr/>
<p>그는 <strong>또렷이</strong>, 그러나 <em>낮게</em> 말했다. <a href="https://example.com/?a=1&amp;b=2">주석</a></p>
<blockquote><p>옛 노래 한 구절.<br/>다음 구절.</p></blockquote>
<ol start="3"><li><p>셋</p></li><li><p>넷</p><ul><li><p>넷의 하나</p></li></ul></li></ol>`,
          '<link rel="stylesheet" type="text/css" href="../style.css"/>',
        ),
      ]),
    ),
  };
}

const longSeries = (): Files =>
  simpleBook({
    identifier: uuid(3),
    title: "천이백 화",
    spine: Object.fromEntries(
      numbered(1200, (at) => [`c${at}.xhtml`, page(`${at}화`, prose(100 + at, 6))]),
    ),
  });

/** 색 하나로 채운 PNG. 압축 라이브러리에 기대지 않으려고 무압축 DEFLATE 블록을 적는다. */
export function png(red: number, green: number, blue: number, side = 16): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const ends = Buffer.alloc(8);
    ends.writeUInt32BE(data.length, 0);
    ends.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
  };
  const row = Buffer.from([0, ...new Array(side).fill([red, green, blue]).flat()]);
  const raw = Buffer.concat(new Array<Buffer>(side).fill(row));
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 2], 8);
  const block = Buffer.alloc(7);
  block.set([0x78, 0x01, 1]);
  block.writeUInt16LE(raw.length, 3);
  block.writeUInt16LE(0xff_ff - raw.length, 5);
  let [low, high] = [1, 0];
  for (const byte of raw) {
    low = (low + byte) % 65_521;
    high = (high + low) % 65_521;
  }
  const checksum = Buffer.alloc(4);
  checksum.writeUInt16BE(high, 0);
  checksum.writeUInt16BE(low, 2);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", Buffer.concat([block, raw, checksum])),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** 1×1 의 투명한 GIF. */
export const GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

function withImages(): Files {
  const cover = `<figure><img src="../img/%ED%91%9C%EC%A7%80.png" alt="표지"/></figure>`;
  const first = `<p>앞</p>
<figure><img src="../img/a%20b.png" alt="붉은 네모"/><figcaption>붉은 <em>네모</em></figcaption></figure>
<p>글 사이의 <img src="../img/copy.png" alt="같은 바이트, 다른 파일"/> 그림</p>`;
  const second = `<p><img src="../img/dot.gif" alt=""/></p>
<p><img src="../img/a%20b.png" alt="다시 나온 붉은 네모"/></p>`;
  return {
    "META-INF/container.xml": CONTAINER,
    "EPUB/package.opf": opf({
      identifier: uuid(4),
      title: "그림책",
      spine: ["text/cover.xhtml", "text/1.xhtml", "text/2.xhtml"],
      items: [
        { href: "img/표지.png", type: "image/png", properties: "cover-image" },
        { href: "img/a b.png", type: "image/png" },
        { href: "img/copy.png", type: "image/png" },
        { href: "img/dot.gif", type: "image/gif" },
        { href: "img/unused.png", type: "image/png" },
      ],
    }),
    "EPUB/nav.xhtml": navPage(
      link("text/cover.xhtml", "표지") + link("text/1.xhtml", "1화") + link("text/2.xhtml", "2화"),
      '<li><a epub:type="cover" href="text/cover.xhtml">표지</a></li>',
    ),
    "EPUB/text/cover.xhtml": page("표지", cover),
    "EPUB/text/1.xhtml": page("1화", first),
    "EPUB/text/2.xhtml": page("2화", second),
    "EPUB/img/표지.png": png(20, 20, 60, 32),
    "EPUB/img/a b.png": png(200, 0, 0),
    "EPUB/img/copy.png": png(200, 0, 0),
    "EPUB/img/dot.gif": GIF,
    "EPUB/img/unused.png": png(0, 200, 0),
  };
}

const withRuby = (): Files =>
  simpleBook({
    identifier: uuid(5),
    title: "<![CDATA[漢字]]>와 한글",
    spine: {
      "1.xhtml": page(
        "1화",
        `<p><ruby>漢字<rt>한자</rt></ruby>를 읽는다.</p>
<p><ruby>天<rt>천</rt>地<rt>지</rt></ruby> <ruby>各<rt>각</rt></ruby><ruby>各<rt>각</rt></ruby></p>
<p><ruby>劍<rp>(</rp><rt>검</rt><rp>)</rp></ruby>과 <strong><ruby>刀<rt>도</rt></ruby></strong>, <ruby>江<em>湖</em><rt>강호</rt></ruby></p>
<h2><ruby>武林<rt>무림</rt></ruby> 이야기</h2>`,
      ),
    },
  });

const NOTES = 120;

const footnoteChapter = () =>
  page(
    "1화",
    `${numbered(
      NOTES,
      (at) =>
        `<p>${at}번째 문장이다<a epub:type="noteref" id="r${at}" href="#n${at}">${at}</a>. 뒤에 글이 더 있다.</p>`,
    ).join("\n")}
${numbered(
  NOTES,
  (at) => `<aside epub:type="footnote" id="n${at}"><p>${at}번 각주.</p></aside>`,
).join("\n")}`,
  );

const heavyFootnotes = (): Files =>
  simpleBook({
    identifier: uuid(6),
    title: "각주가 많은 책",
    spine: {
      "1.xhtml": footnoteChapter(),
      // 같은 id 가 다른 챕터에 또 나온다.
      "2.xhtml": page(
        "2화",
        `<p>별표<a epub:type="noteref" href="#n1">*</a>와 다시 별표<a epub:type="noteref" href="#n1">*</a></p>
<aside epub:type="footnote" id="n1"><p>한 각주를 두 번 가리킨다.</p><ul><li><p>목록</p></li></ul></aside>`,
      ),
    },
  });

function legacy2(): Files {
  const doctype =
    '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">';
  const xhtml = (title: string, body: string) => `<?xml version="1.0" encoding="UTF-8"?>
${doctype}
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="ko"><head><title>${title}</title></head><body>${body}</body></html>
`;
  const point = (order: number, title: string, src: string, children = "") =>
    `<navPoint id="p${order}" playOrder="${order}"><navLabel><text>${title}</text></navLabel><content src="${src}"/>${children}</navPoint>`;
  return {
    "META-INF/container.xml": CONTAINER.replace("EPUB/package.opf", "OEBPS/content.opf"),
    "OEBPS/content.opf": `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
<dc:title>옛 책</dc:title>
<dc:creator opf:role="aut" opf:file-as="Park, Set">박셋</dc:creator>
<dc:contributor opf:role="trl">최넷</dc:contributor>
<dc:identifier id="id" opf:scheme="UUID">${uuid(7)}</dc:identifier>
<dc:identifier opf:scheme="ISBN">9788900000018</dc:identifier>
<dc:language>ko</dc:language>
<dc:date opf:event="publication">2009</dc:date>
<meta name="cover" content="cover-image"/>
${GENERATOR}
</metadata>
<manifest>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="cover" href="cover.html" media-type="application/xhtml+xml"/>
<item id="c1" href="c1.html" media-type="application/xhtml+xml"/>
<item id="c2" href="c2.html" media-type="application/xhtml+xml"/>
<item id="c3" href="c3.html" media-type="application/xhtml+xml"/>
<item id="cover-image" href="cover.png" media-type="image/png"/>
</manifest>
<spine toc="ncx"><itemref idref="cover"/><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/></spine>
<guide><reference type="cover" title="표지" href="cover.html"/></guide>
</package>
`,
    "OEBPS/toc.ncx": `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE ncx PUBLIC "-//NISO//DTD ncx 2005-1//EN" "http://www.daisy.org/z3986/2005/ncx-2005-1.dtd">
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${uuid(7)}"/><meta name="dtb:depth" content="2"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>
<docTitle><text>옛 책</text></docTitle>
<navMap>${point(1, "1부", "c1.html", point(2, "1화", "c1.html#s1") + point(3, "2화", "c2.html"))}${point(4, "3화", "c3.html")}</navMap>
</ncx>
`,
    "OEBPS/cover.html": xhtml("표지", '<div><img src="cover.png" alt="표지"/></div>'),
    "OEBPS/c1.html": xhtml(
      "1",
      '<h1 id="s1">1화</h1><p>옛 책의 <b>첫</b> 문단.</p><p>둘째<br/>줄.</p>',
    ),
    "OEBPS/c2.html": xhtml("2", '<h1>2화</h1><p style="font-style: italic">기울인 문단.</p>'),
    "OEBPS/c3.html": xhtml("3", "<h1>3화</h1><p>끝.</p>"),
    "OEBPS/cover.png": png(90, 60, 30),
  };
}

/** `wOF2` 로 시작하는 임의의 바이트. epubcheck 와 `parseEpub` 은 앞부분만 본다. 글자를 그릴 수 있는 폰트는 아니다. */
export function font(): Buffer {
  const next = randomIntegers(FIXTURE_SEED);
  return Buffer.concat([Buffer.from("wOF2"), Buffer.from(numbered(2996, () => next() % 256))]);
}

function obfuscatedFonts(): Files {
  const identifier = uuid(8);
  const key = createHash("sha1").update(identifier).digest();
  const mixed = font().map((byte, at) =>
    // biome-ignore lint/suspicious/noBitwiseOperators: 난독화가 XOR 다.
    at < 1040 ? byte ^ (key[at % key.length] ?? 0) : byte,
  );
  const css = '@font-face { font-family: "가"; src: url(font/body.woff2) }\n';
  return simpleBook(
    {
      identifier,
      title: "글꼴을 섞은 책",
      spine: {
        "1.xhtml": page(
          "1화",
          "<p>글꼴이 든 책.</p>",
          '<link rel="stylesheet" type="text/css" href="style.css"/>',
        ),
      },
      items: [
        { href: "style.css", type: "text/css" },
        { href: "font/body.woff2", type: "font/woff2" },
      ],
    },
    {
      "EPUB/style.css": css,
      "EPUB/font/body.woff2": mixed,
      "META-INF/encryption.xml": encryption(
        "http://www.idpf.org/2008/embedding",
        "EPUB/font/body.woff2",
      ),
    },
  );
}

const encryption = (algorithm: string, uri: string) => `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
<enc:EncryptedData><enc:EncryptionMethod Algorithm="${algorithm}"/><enc:CipherData><enc:CipherReference URI="${uri}"/></enc:CipherData></enc:EncryptedData>
</encryption>
`;

function crlfMixed(): Files {
  const source = page(
    "1화",
    "<p>여러 줄로\n적은 문단.</p>\n<p>둘째\n문단.</p>\n<pre>첫 줄\n둘째 줄</pre>\n<p>끝.</p>",
  );
  const breaks = ["\r\n", "\n", "\r"];
  let at = 0;
  return simpleBook({
    identifier: uuid(9),
    title: "줄 끝이 섞인 책",
    spine: {
      "1.xhtml": source.replaceAll("\n", () => {
        at += 1;
        return breaks[at % breaks.length] ?? "";
      }),
    },
  });
}

/** macOS 가 만든 책처럼 ZIP 의 이름은 NFD 이고, 그것을 가리키는 주소는 NFC 다. */
function mixedHangul(): Files {
  const nfd = (text: string) => text.normalize("NFD");
  const files = {
    "META-INF/container.xml": CONTAINER,
    "EPUB/package.opf": opf({
      identifier: uuid(10),
      title: nfd("한글 책"),
      spine: ["일화.xhtml", "이화.xhtml"],
      items: [{ href: "그림.png", type: "image/png" }],
    }),
    "EPUB/nav.xhtml": navPage(link("일화.xhtml", nfd("일화")) + link("이화.xhtml", "이화")),
    [nfd("EPUB/일화.xhtml")]: page(
      "일화",
      `<p>${nfd("각주와 한글")} 각주와 한글</p><p><img src="그림.png" alt="${nfd("그림")}"/></p>`,
    ),
    [nfd("EPUB/이화.xhtml")]: page("이화", `<p>한${nfd("글")}</p>`),
    [nfd("EPUB/그림.png")]: png(10, 120, 200),
  };
  return files;
}

const mojibakeDeclared = (): Files =>
  simpleBook({
    identifier: uuid(11),
    title: "인코딩을 잘못 적은 책",
    spine: {
      "1.xhtml": page("1화", "<p>바이트는 UTF-8 이다. 똠방각하 펲시콜라.</p>").replace(
        "UTF-8",
        "euc-kr",
      ),
    },
  });

const verticalWriting = (): Files =>
  simpleBook(
    {
      identifier: uuid(12),
      title: "세로쓰기",
      spine: {
        "1.xhtml": page(
          "1화",
          "<p>세로로 쓴 글.</p>",
          '<link rel="stylesheet" type="text/css" href="style.css"/>',
        ),
      },
      items: [{ href: "style.css", type: "text/css" }],
    },
    { "EPUB/style.css": "html { -epub-writing-mode: vertical-rl; writing-mode: vertical-rl }\n" },
  );

const plainBook = (tail: number, title: string, files: Files = {}, items: readonly Item[] = []) =>
  simpleBook(
    {
      identifier: uuid(tail),
      title,
      spine: { "1.xhtml": page("1화", "<p>본문.</p>") },
      items,
    },
    files,
  );

/** 패키지 문서에 DTD 의 내부 서브셋을 넣고 제목에서 엔티티를 쓴다. */
const withEntity = (subset: string, name: string): Files => {
  const book = plainBook(20, `&${name};`);
  const source = String(book["EPUB/package.opf"]);
  return {
    ...book,
    "EPUB/package.opf": source.replace("<package", `<!DOCTYPE package [${subset}]>\n<package`),
  };
};

const laughs = () =>
  `<!ENTITY l0 "하하하하하하하하하하">${numbered(
    9,
    (at) => `<!ENTITY l${at} "${`&l${at - 1};`.repeat(10)}">`,
  ).join("")}`;

/** PNG 의 끝 뒤에 HTML 을 붙였다. PNG 로도 HTML 로도 읽힌다. */
const polyglot = () =>
  Buffer.concat([
    png(120, 0, 120),
    Buffer.from("<!DOCTYPE html><html><body><script>alert(1)</script></body></html>"),
  ]);

const svg = (body: string, attributes = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 9 9"${attributes}>${body}</svg>`;

const SQUARE = '<rect width="9" height="9" fill="green"/>';

const XHTML_NS = 'xmlns="http://www.w3.org/1999/xhtml"';

/** SVG 로 할 수 있는 공격과, 그대로 내보내면 epubcheck 오류가 나는 것. 파일마다 초록 네모가 하나 있다. */
const MALICIOUS_SVGS: Files = {
  "event.svg": svg(`<g onclick="alert(1)">${SQUARE}</g>`, ' onload="alert(1)"'),
  "foreign-object.svg": svg(
    `<foreignObject width="9" height="9"><body ${XHTML_NS}><iframe src="javascript:alert(1)"/></body></foreignObject>${SQUARE}`,
  ),
  "link.svg": svg(
    `<a xlink:href="javascript:alert(1)">${SQUARE}</a><a href="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;"/>`,
  ),
  "smil.svg": svg(
    `<a>${SQUARE}<animate attributeName="href" values="javascript:alert(1)"/><set attributeName="xlink:href" to="javascript:alert(1)"/></a>`,
  ),
  "external.svg": `<?xml-stylesheet href="https://evil.example/x.css"?>${svg(
    `<image href="https://evil.example/pixel.png" width="1" height="1"/><use xlink:href="other.svg#a"/>${SQUARE}`,
  )}`,
  "css.svg": svg(
    `<style>@import "https://evil.example/x.css"; text { fill: url(https://evil.example/x.svg#a) }</style><g style="mask: url(other.svg#a)" filter="url(#none)"/>${SQUARE}`,
  ),
  "ids.svg": svg(
    `<linearGradient id="a"><stop/></linearGradient><g id="a"/><g id="1:2"/><use href="#1:2"/>${SQUARE}`,
  ),
  // 매니페스트에는 PNG 라고 적는다.
  "disguised.png": svg(`<script>alert(1)</script>${SQUARE}`),
};

/** SVG 마다 그것을 보여 주는 문단이 하나 있는 책. */
const svgBook = (tail: number, title: string, images: Files): Files => {
  const names = Object.keys(images);
  return simpleBook(
    {
      identifier: uuid(tail),
      title,
      spine: {
        "1.xhtml": page(
          "1화",
          names.map((name) => `<p><img src="${name}" alt="${name}"/></p>`).join("\n"),
        ),
      },
      items: names.map((href) => ({
        href,
        type: href.endsWith(".png") ? "image/png" : "image/svg+xml",
      })),
    },
    Object.fromEntries(names.map((name) => [`EPUB/${name}`, images[name] ?? ""])),
  );
};

/** 압축 업로드의 상한 80 MB(docs/REQUIREMENTS.md §7.2)를 넘는 크기. 압축하지 않으므로 파일도 이만큼 크다. */
const OVERSIZE_BYTES = 80_000_001;

export const FIXTURES: readonly SyntheticFixture[] = [
  { name: "minimal-3.epub", files: () => plainBook(1, "가장 작은 책") },
  { name: "multi-chapter-korean.epub", files: koreanNovel },
  { name: "long-series.epub", isLarge: true, files: longSeries },
  { name: "with-images.epub", files: withImages },
  { name: "with-ruby.epub", files: withRuby },
  { name: "heavy-footnotes.epub", files: heavyFootnotes },
  { name: "legacy-2.epub", files: legacy2 },
  { name: "obfuscated-fonts.epub", files: obfuscatedFonts },
  { name: "crlf-mixed.epub", files: crlfMixed },
  { name: "nfc-vs-nfd-hangul.epub", files: mixedHangul },
  { name: "mojibake-declared.epub", files: mojibakeDeclared },
  { name: "vertical-writing.epub", files: verticalWriting },
  {
    name: "edge/xxe-opf.epub",
    files: () => withEntity('<!ENTITY secret SYSTEM "file:///etc/passwd">', "secret"),
  },
  { name: "edge/billion-laughs.epub", files: () => withEntity(laughs(), "l9") },
  {
    name: "edge/drm.epub",
    files: () =>
      plainBook(21, "잠긴 책", {
        "META-INF/encryption.xml": encryption(
          "http://www.w3.org/2001/04/xmlenc#aes256-cbc",
          "EPUB/1.xhtml",
        ),
      }),
  },
  {
    name: "edge/polyglot-image.epub",
    files: () =>
      simpleBook(
        {
          identifier: uuid(22),
          title: "두 얼굴의 그림",
          spine: { "1.xhtml": page("1화", '<p><img src="a.png" alt="그림"/></p>') },
          items: [{ href: "a.png", type: "image/png" }],
        },
        { "EPUB/a.png": polyglot() },
      ),
  },
  {
    name: "edge/svg-with-script.epub",
    files: () =>
      svgBook(24, "스크립트가 든 그림", { "a.svg": svg(`<script>alert(1)</script>${SQUARE}`) }),
  },
  {
    name: "edge/malicious-svg.epub",
    files: () => svgBook(25, "나쁜 그림", MALICIOUS_SVGS),
  },
  {
    name: "edge/oversize-compressed.epub",
    isLarge: true,
    files: () =>
      plainBook(23, "너무 큰 책", { "EPUB/a.png": Buffer.alloc(OVERSIZE_BYTES) }, [
        { href: "a.png", type: "image/png" },
      ]),
  },
];

/** `sha256sum -c` 가 읽는 모양. */
export const checksumLines = (sums: readonly (readonly [name: string, sum: string])[]): string =>
  sums.map(([name, sum]) => `${sum}  ${name}\n`).join("");
