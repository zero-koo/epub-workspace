/** 받은 `.epub` 을 화면 밖에서 읽고 검사한다. */

import process from "node:process";
import { textInCalibre } from "./calibre.js";

interface TocEntry {
  title: string;
  chapter?: number;
  children: TocEntry[];
}

/** `@epub/epub` 의 `ParsedEpub` 가운데 테스트가 보는 것. */
interface ParsedEpub {
  book: { title: string; chapters: { title: string; doc: unknown }[]; toc: TocEntry[] };
}

// 편집기의 의존성이 아니고, 정적으로 부르면 타입 검사가 이 프로젝트의 파일로 센다.
const load = async <Module>(path: string): Promise<Module> =>
  (await import(new URL(`../../../../${path}`, import.meta.url).href)) as Module;

/** 가져오기와 같은 코드로 읽는다. */
export async function parse(epub: Uint8Array): Promise<ParsedEpub> {
  const { parseEpub } = await load<{ parseEpub: (bytes: Uint8Array) => Promise<ParsedEpub> }>(
    "packages/epub/src/index.ts",
  );
  return await parseEpub(epub);
}

/** 목차의 항목마다 제목과, 가리키는 챕터의 제목. 읽는 순서대로다. */
export async function linksIn(epub: Uint8Array): Promise<(string | undefined)[][]> {
  const { chapters, toc } = (await parse(epub)).book;
  const linksOf = ({ title, chapter, children }: TocEntry): (string | undefined)[][] => [
    [title, chapter === undefined ? undefined : chapters[chapter]?.title],
    ...children.flatMap(linksOf),
  ];
  return toc.flatMap(linksOf);
}

/** 목차의 맨 위 항목마다 제목과, 바로 아래 항목의 제목. */
export const outlineIn = async (epub: Uint8Array): Promise<string[][]> =>
  (await parse(epub)).book.toc.map(({ title, children }) => [
    title,
    ...children.map((child) => child.title),
  ]);

/** 뜻이 같은 두 책이면 같은 값이다. 내보내기가 새로 짓는 이름과 순서는 견주지 않는다(`fixtures/src/comparable.ts`). */
export async function meaningOf(epub: Uint8Array): Promise<unknown> {
  const { comparable, inExportOrder } = await load<{
    comparable: (book: ParsedEpub["book"]) => Promise<unknown>;
    inExportOrder: (book: ParsedEpub["book"]) => ParsedEpub["book"];
  }>("fixtures/src/comparable.ts");
  const { book } = await parse(epub);
  return await comparable(inExportOrder(book));
}

/** 고정한 버전의 epubcheck 로 본다. 오류나 `KNOWN_WARNINGS.md` 에 없는 경고가 있으면 던진다. 처음에는 epubcheck 와 JRE 를 받는다. */
export async function expectValid(name: string, epub: Uint8Array): Promise<void> {
  const { installToolchain } = await load<{ installToolchain: () => Promise<void> }>(
    "packages/epub-validate/src/toolchain.ts",
  );
  await installToolchain();
  const { checkFixture } = await load<{
    checkFixture: (fixture: string, bytes: Uint8Array) => Promise<string[]>;
  }>("packages/epub-validate/src/testing.ts");
  await checkFixture(name, epub);
}

/** 다른 앱이 연 책의 글. Calibre 는 리눅스에서만 돌아, 개발자의 Mac 에서는 우리 코드로 읽는다. CI 는 언제나 Calibre 다. */
export const textInReader: (epub: Uint8Array) => Promise<string> =
  process.platform === "linux"
    ? textInCalibre
    : async (epub) => JSON.stringify((await parse(epub)).book);
