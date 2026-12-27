// biome-ignore-all lint/correctness/noNodejsModules: 테스트만 부르고 Node 에서 돈다

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const DOCS = resolve(import.meta.dirname, "../../../docs");

/** 문서에서 첫 칸이 `header` 인 첫 표의 줄. 첫 줄은 제목 줄이다. 칸의 백틱은 뗀다. */
export function tableIn(file: string, header: string): string[][] {
  const lines = readFileSync(resolve(DOCS, file), "utf8")
    .split("\n")
    .map((line) => line.trim());
  const start = lines.findIndex((line) => line.startsWith(`| ${header} |`));
  if (start === -1) {
    throw new Error(`${file} 에 「${header}」 표가 없다`);
  }
  const length = lines.slice(start).findIndex((line) => !line.startsWith("|"));
  return lines
    .slice(start, start + length)
    .filter((line) => !line.startsWith("|---"))
    .map((line) =>
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.replaceAll("`", "").trim()),
    );
}
