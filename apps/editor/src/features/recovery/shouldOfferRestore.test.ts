import type { ChapterDoc, Mark } from "@epub/chapter";
import { expect, it } from "vitest";
import { type RestoreQuestion, shouldOfferRestore } from "./shouldOfferRestore.js";

const doc = (text: string, ...marks: Mark[]): ChapterDoc => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text, marks }] }],
});
const MINE = doc("내 글");
const THEIRS = doc("서버의 글");
const V = 7;
const ts = 1;

/** docs/ARCHITECTURE.md §9.2 의 결정표. 줄의 순서도 같다. */
const TABLE: [row: string, question: RestoreQuestion, isOffered: boolean][] = [
  [
    "남은 글이 없음",
    { localDoc: null, localVersion: null, localTs: null, serverDoc: THEIRS, serverVersion: V },
    false,
  ],
  [
    "서버가 V+1 이어도 글이 같음(답만 잃음)",
    { localDoc: MINE, localVersion: V, localTs: ts, serverDoc: doc("내 글"), serverVersion: V + 1 },
    false,
  ],
  [
    "한 번도 저장되지 않음",
    { localDoc: MINE, localVersion: null, localTs: ts, serverDoc: THEIRS, serverVersion: V },
    true,
  ],
  [
    "동기화됨",
    { localDoc: MINE, localVersion: V, localTs: ts, serverDoc: MINE, serverVersion: V },
    false,
  ],
  [
    "번호는 같고 글이 다름",
    { localDoc: MINE, localVersion: V, localTs: ts, serverDoc: THEIRS, serverVersion: V },
    true,
  ],
  [
    "서버가 앞섬",
    { localDoc: MINE, localVersion: V, localTs: ts, serverDoc: THEIRS, serverVersion: V + 3 },
    true,
  ],
  [
    "서버가 뒤로 감",
    { localDoc: MINE, localVersion: V, localTs: ts, serverDoc: THEIRS, serverVersion: V - 1 },
    true,
  ],
  [
    "서버에 챕터가 없음",
    { localDoc: MINE, localVersion: V, localTs: ts, serverDoc: null, serverVersion: null },
    true,
  ],
];

it.each(TABLE)("%s", (_, question, isOffered) => {
  expect(shouldOfferRestore(question)).toBe(isOffered);
});

it("한 번도 저장되지 않은 글도 서버와 같으면 묻지 않는다", () => {
  expect(
    shouldOfferRestore({
      ...{ localDoc: MINE, localVersion: null, localTs: ts },
      ...{ serverDoc: MINE, serverVersion: V },
    }),
  ).toBe(false);
});

it("마크의 순서만 다르면 같은 글이다", () => {
  expect(
    shouldOfferRestore({
      ...{
        localDoc: doc("글", { type: "bold" }, { type: "italic" }),
        localVersion: V,
        localTs: ts,
      },
      ...{ serverDoc: doc("글", { type: "italic" }, { type: "bold" }), serverVersion: V },
    }),
  ).toBe(false);
});
