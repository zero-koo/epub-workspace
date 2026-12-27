import type { Inline, Mark } from "./document.js";
import { collapse, isBlank } from "./whitespace.js";

/** `<ruby>` 의 글자 한 묶음과 그 읽기. */
export interface Ruby {
  readonly reading: string;
  /** 읽기가 붙을 글자를 만났는가. */
  hasBase: boolean;
}

/** 줄을 이루기 전의 글자 조각. */
export interface TextPiece {
  text: string;
  marks: readonly Mark[];
  keepsWhitespace: boolean;
  ruby: Ruby | undefined;
}

export type Piece = TextPiece | "break";

/** 읽기가 붙을 글자인가. 지키는 공백도 글자다. */
export const isRubyBase = ({ text, keepsWhitespace }: TextPiece) =>
  text !== "" && (keepsWhitespace || !isBlank(text));

/** 버려도 되는 조각뿐인가. 태그 사이의 들여쓰기가 그렇다. 읽기가 붙은 공백을 버리면 읽기도 사라진다. */
export const isInvisible = (pieces: readonly Piece[]) =>
  pieces.every(
    (piece) =>
      piece !== "break" &&
      isBlank(piece.text) &&
      (isBlank(piece.ruby?.reading ?? "") || !isRubyBase(piece)),
  );

/** 조각을 브라우저가 그리는 대로 한 줄로 만든다. */
export function toInlines(pieces: readonly Piece[]): Inline[] {
  const visible = collapsePieces(pieces);
  // 줄 끝의 줄바꿈 하나는 화면에 보이지 않는다. 쓰는 쪽도 이 규칙으로 하나를 더 적는다.
  const line = visible.at(-1) === "break" ? visible.slice(0, -1) : visible;
  return joinRubies(line).flatMap(({ pieces: run, reading }) =>
    run.map((piece): Inline => {
      if (piece === "break") {
        return { type: "hard_break" };
      }
      const ruby: Mark[] = reading === "" ? [] : [{ type: "ruby", attrs: { reading } }];
      return { type: "text", marks: [...piece.marks, ...ruby], text: piece.text };
    }),
  );
}

/** 이어진 공백을 한 칸으로 합치고 줄과 루비의 양 끝에서 뺀다. 글자가 남지 않은 조각은 없앤다. */
const collapsePieces = (pieces: readonly Piece[]) => trimEnds(joinSpaces(pieces));

/** 줄의 처음과 다른 공백 뒤에 온 공백을 뺀다. */
function joinSpaces(pieces: readonly Piece[]): Piece[] {
  const joined: Piece[] = [];
  for (const piece of pieces) {
    if (piece === "break" || piece.keepsWhitespace) {
      joined.push(piece);
      continue;
    }
    const before = joined.at(-1);
    const isRepeated = isEdge(piece, before) || (endsOpen(before) && !isEdge(before, piece));
    const collapsed = collapse(piece.text);
    const text = isRepeated && collapsed.startsWith(" ") ? collapsed.slice(1) : collapsed;
    if (text !== "") {
      joined.push({ ...piece, text });
    }
  }
  return joined;
}

/** 줄 끝의 공백을 뺀다. */
const trimEnds = (pieces: readonly Piece[]) =>
  pieces.flatMap((piece, index) => {
    if (!(endsOpen(piece) && isEdge(piece, pieces[index + 1]))) {
      return [piece];
    }
    const text = piece.text.slice(0, -1);
    return text === "" ? [] : [{ ...piece, text }];
  });

/** 이웃과 만나는 자리가 줄이나 루비의 끝인가. */
const isEdge = (piece: TextPiece, neighbor: Piece | undefined) =>
  neighbor === undefined ||
  neighbor === "break" ||
  (piece.ruby !== undefined && piece.ruby !== neighbor.ruby);

/** 뒤의 공백과 합칠 수 있는 공백으로 끝나는가. */
const endsOpen = (piece: Piece | undefined): piece is TextPiece =>
  piece !== undefined && piece !== "break" && !piece.keepsWhitespace && piece.text.endsWith(" ");

interface RubyRun {
  pieces: Piece[];
  /** 루비가 아니면 비어 있다. */
  reading: string;
  source: Ruby | undefined;
}

/**
 * 읽기가 같은 루비가 맞붙으면 글자와 읽기를 함께 잇는다. 문서에서는 같은 마크가 붙은 이웃 글자가 루비 하나라서,
 * 그대로 두면 `各`(각) 둘이 `各各`(각)이 된다. 이은 읽기가 앞의 것과 다시 같아질 수 있어 되풀이한다.
 */
function joinRubies(pieces: readonly Piece[]): RubyRun[] {
  const runs: RubyRun[] = [];
  for (const piece of pieces) {
    const source = piece === "break" ? undefined : piece.ruby;
    const last = runs.at(-1);
    if (last !== undefined && last.source === source) {
      last.pieces.push(piece);
    } else {
      runs.push({ pieces: [piece], reading: source?.reading ?? "", source });
      joinLast(runs);
    }
  }
  return runs;
}

function joinLast(runs: RubyRun[]): void {
  const last = runs.at(-1);
  const before = runs.at(-2);
  if (last === undefined || before === undefined || last.reading === "") {
    return;
  }
  if (before.reading === last.reading) {
    before.pieces = [...before.pieces, ...last.pieces];
    before.reading += last.reading;
    before.source = last.source;
    runs.pop();
    joinLast(runs);
  }
}
