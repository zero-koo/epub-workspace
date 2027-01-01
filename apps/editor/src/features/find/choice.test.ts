// @vitest-environment jsdom
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { array, assert, boolean, constantFrom, integer, property } from "fast-check";
import { describe, expect, it } from "vitest";
import { open } from "../formatting/testEditor.js";
import { createPicker, type Excluded, excludedIn, NONE_EXCLUDED, toggled } from "./choice.js";
import { blocksIn, type Place, placesIn } from "./places.js";
import { replaceInEditor } from "./replace.js";

const chapterId = "chapter" as Id<"chapters">;
const openLines = (lines: string[]) =>
  open(...lines.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })));
type Opened = ReturnType<typeof open>;
const placesOf = ({ state }: Opened): Place[] => placesIn(blocksIn(state.doc), "서윤");
/** 서버에서 다시 받은 것처럼 글만 같고 객체는 다르다. */
const reread = ({ state }: Opened): Place[] =>
  placesIn(blocksIn(state.schema.nodeFromJSON(state.doc.toJSON())), "서윤");
const without = (places: readonly Place[], ...indexes: number[]): Excluded =>
  indexes.reduce(
    (excluded, index) => toggled(excluded, chapterId, { places, index }),
    NONE_EXCLUDED,
  );
const left = (excluded: Excluded, places: readonly Place[]) => [
  ...excludedIn(excluded, chapterId, places),
];

describe("글이 바뀐 뒤에도 뺀 자리를 지킨다", () => {
  it("이웃한 자리를 바꿔도 뺀 자리는 다시 골라지지 않는다", () => {
    for (const lines of [["서윤과 서윤"], ["서윤아", "서윤아"], ["서윤 그리고", "서윤아"]]) {
      const editor = openLines(lines);
      const places = placesOf(editor);
      const excluded = without(places, 1);
      replaceInEditor(editor, createPicker("서연", excluded)(chapterId, places), "서연");
      expect(left(excluded, placesOf(editor))).toEqual([0]);
      expect(left(excluded, reread(editor))).toEqual([0]);
    }
  });

  it("똑같은 줄이 여럿일 때 앞줄을 지워도 뺀 줄을 안다. 다시 받아 알 수 없으면 둘 다 뺀다", () => {
    const editor = openLines(["서윤아", "서윤아", "서윤아"]);
    const excluded = without(placesOf(editor), 1);
    editor.commands.deleteRange({ from: 0, to: 5 });
    expect(left(excluded, placesOf(editor))).toEqual([0]);
    expect(left(excluded, reread(editor))).toEqual([0, 1]);
  });

  it("먼 데를 고치거나 새 줄이 생겨도 다른 자리까지 빠지지 않는다", () => {
    const editor = openLines(["서윤은 섰다", "서윤은 앉았다", "서윤은 갔다"]);
    const excluded = without(placesOf(editor), 1);
    editor.commands.insertContentAt(1, "그때 ");
    expect(left(excluded, placesOf(editor))).toEqual([1]);
    expect(left(excluded, reread(editor))).toEqual([1]);
    editor.commands.insertContentAt(0, {
      type: "paragraph",
      content: [{ type: "text", text: "서윤이 왔다" }],
    });
    expect(left(excluded, placesOf(editor))).toEqual(expect.arrayContaining([2]));
  });

  it("한 번 더 누르면 다시 고른다", () => {
    const places = placesOf(openLines(["서윤", "서윤"]));
    expect(left(toggled(without(places, 1), chapterId, { places, index: 1 }), places)).toEqual([]);
  });

  it("어떻게 빼고 바꾸거나 지워도 뺀 자리가 골라지지 않는다", async () => {
    const line = constantFrom("서윤아", "서윤과 서윤", "서윤 서윤 서윤", "그리고 서윤", "없다");
    await assert(
      property(
        array(line, { minLength: 1, maxLength: 5 }),
        array(boolean(), { minLength: 15, maxLength: 15 }),
        integer({ min: 0, max: 4 }),
        boolean(),
        (lines, choices, gone, isReread) => {
          const editor = openLines(lines);
          const places = placesOf(editor);
          const out = places.flatMap((_, index) => (choices[index] ? [index] : []));
          const excluded = without(places, ...out);
          const lineAt = places.map(({ start }) => editor.state.doc.resolve(start).index(0));
          const picked = createPicker("김하늘", excluded)(chapterId, places);
          replaceInEditor(editor, picked, "김하늘");
          const isDeleted = gone < lines.length && lines.length > 1;
          if (isDeleted) {
            const above = Array.from({ length: gone }, (_, index) => editor.state.doc.child(index));
            const at = above.reduce((sum, { nodeSize }) => sum + nodeSize, 0);
            editor.view.dispatch(
              editor.state.tr.delete(at, at + editor.state.doc.child(gone).nodeSize),
            );
          }
          // 바꾼 뒤에 남은 것은 모두 작가가 뺀 것이다.
          const survivors = out.filter((index) => !(isDeleted && lineAt[index] === gone));
          const after = isReread ? reread(editor) : placesOf(editor);
          expect(after).toHaveLength(survivors.length);
          expect(createPicker("김하늘", excluded)(chapterId, after)).toEqual([]);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
