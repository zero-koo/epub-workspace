import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { useCallback, useSyncExternalStore } from "react";
import { countCharacters } from "../../lib/format.js";

/** 원고에서 읽은 값. 값이 달라질 때만 다시 그린다. `read` 는 같은 문서에 같은 값을 줘야 한다. */
export function useDocValue<Value>(
  editor: Editor | null,
  read: (doc: Node) => Value,
): Value | null {
  const subscribe = useCallback(
    (listener: () => void) => {
      editor?.on("update", listener);
      return () => {
        editor?.off("update", listener);
      };
    },
    [editor],
  );
  return useSyncExternalStore(subscribe, () => (editor === null ? null : read(editor.state.doc)));
}

/** ProseMirror 는 바뀌지 않은 노드를 그대로 쓴다. 문단마다 센 것을 두면 친 문단만 다시 센다. */
const counts = new WeakMap<Node, number>();

/** 공백을 포함한 글자 수(docs/SCREENS.md §9.9). 서버와 같이 텍스트 노드의 코드 포인트만 센다. */
export function charactersOf(node: Node): number {
  if (node.isText) {
    return countCharacters(node.text ?? "");
  }
  let count = counts.get(node);
  if (count === undefined) {
    count = node.children.reduce((sum, child) => sum + charactersOf(child), 0);
    counts.set(node, count);
  }
  return count;
}
