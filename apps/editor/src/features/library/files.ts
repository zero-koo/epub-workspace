import { codeMessage, importFailureMessage } from "../../lib/messages.js";

/** 한 번에 시작하는 가져오기(docs/REQUIREMENTS.md §7.1). */
const MAX_IMPORTS = 3;
const MAX_BYTES = 80_000_000;
const EPUB = /\.epub$/iu;

export interface ChosenFiles {
  accepted: File[];
  /** 시작하지 않은 까닭. 같은 까닭은 한 번만 적고 파일 이름을 모은다. */
  refused: ReadonlyMap<string, string[]>;
}

/** 작가가 놓거나 고른 파일에서 가져올 것을 셋까지 고른다. */
export function chooseFiles(files: readonly File[]): ChosenFiles {
  const accepted: File[] = [];
  const refused = new Map<string, string[]>();
  for (const file of files) {
    const reason =
      problemOf(file) ??
      (accepted.length === MAX_IMPORTS ? codeMessage("import-limit-reached") : null);
    if (reason === null) {
      accepted.push(file);
    } else {
      refused.set(reason, [...(refused.get(reason) ?? []), file.name]);
    }
  }
  return { accepted, refused };
}

function problemOf({ name, size }: File): string | null {
  if (!EPUB.test(name)) {
    return importFailureMessage("not-epub");
  }
  if (size === 0) {
    return importFailureMessage("file-empty");
  }
  return size > MAX_BYTES ? importFailureMessage("file-too-large") : null;
}
