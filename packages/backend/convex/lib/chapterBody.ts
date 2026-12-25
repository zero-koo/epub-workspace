import { ConvexError } from "convex/values";

/** 지금 저장하는 본문의 ProseMirror 스키마 버전(ADR-0015). */
export const DOC_SCHEMA_VERSION = 1;

/** 새 챕터의 본문. */
export const EMPTY_BODY = '{"type":"doc","content":[{"type":"paragraph"}]}';

// 상한은 docs/REQUIREMENTS.md §7.1 의 「챕터 문서」다.
const MAX_BYTES = 1_000_000;
const MAX_CHARACTERS = 250_000;

const LONE_SURROGATE = /\p{Surrogate}/u;
const WORD = /\S+/gu;

/**
 * 저장할 수 없는 본문이면 예외를 던지고, 저장할 수 있으면 단어 수와 이미지의 `src` 를 준다. 예외에는 원고를 담지 않는다.
 *
 * 노드와 마크의 모양은 보지 않는다. `src` 가 문자열이 아닌 이미지도 지나간다. 그 검사는 Phase 2 의 `validateShape` 가 한다(docs/ARCHITECTURE.md §9.3).
 */
export function checkBody(doc: string): { wordCount: number; imageSources: ReadonlySet<string> } {
  if (new TextEncoder().encode(doc).length > MAX_BYTES) {
    throw new ConvexError({ code: "body-too-large" });
  }
  const root = parseJson(doc);
  if (hasLoneSurrogate(root)) {
    throw new ConvexError({ code: "lone-surrogate" });
  }
  const { characters, text, imageSources } = readNodes(root);
  if (characters > MAX_CHARACTERS) {
    throw new ConvexError({ code: "text-too-long" });
  }
  return { wordCount: text.match(WORD)?.length ?? 0, imageSources };
}

function parseJson(doc: string): unknown {
  try {
    return JSON.parse(doc);
  } catch {
    // biome-ignore lint/style/useErrorCause: SyntaxError 의 메시지에 원고 조각이 들어 있다
    throw new ConvexError({ code: "invalid-json" });
  }
}

// 아래 둘은 재귀하지 않는다. 1 MB 를 괄호로만 채운 본문이 호출 스택을 넘긴다.

/** `"\ud800"` 처럼 이스케이프로 적은 것은 원문에 보이지 않아 푼 값에서 찾는다. */
function hasLoneSurrogate(root: unknown): boolean {
  const pending = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value === "string" && LONE_SURROGATE.test(value)) {
      return true;
    }
    if (typeof value === "object" && value !== null) {
      for (const [key, child] of Object.entries(value)) {
        pending.push(key, child);
      }
    }
  }
  return false;
}

interface LooseNode {
  type?: unknown;
  text?: unknown;
  attrs?: { src?: unknown } | null;
  content?: unknown;
}

/** 글자 수, 이미지의 `src`, 텍스트 노드가 아닌 노드마다 띄어 쓴 텍스트. 마크가 단어를 쪼개도 한 단어로 남는다. */
function readNodes(root: unknown): {
  characters: number;
  text: string;
  imageSources: Set<string>;
} {
  let characters = 0;
  let text = "";
  const imageSources = new Set<string>();
  const pending = [root];
  while (pending.length > 0) {
    const node = pending.pop() as LooseNode | null | undefined;
    if (typeof node?.text === "string") {
      characters += Array.from(node.text).length;
      text += node.text;
    } else {
      text += " ";
    }
    if (node?.type === "image" && typeof node.attrs?.src === "string") {
      imageSources.add(node.attrs.src);
    }
    if (Array.isArray(node?.content)) {
      for (const child of node.content.toReversed()) {
        pending.push(child);
      }
    }
  }
  return { characters, text, imageSources };
}
