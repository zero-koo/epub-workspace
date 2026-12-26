// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
/** 테스트가 EPUB 픽스처의 검증 결과를 `KNOWN_WARNINGS.md` 와 맞춰 본다(docs/ARCHITECTURE.md §12.1). */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ValidationOutcome } from "./validate.js";

const KNOWN_WARNINGS = join(import.meta.dirname, "../../../KNOWN_WARNINGS.md");

const HEADER = "| rule_id | fixture | reason |";
const ROW = /^\| (?<code>[^\s|]+) \| (?<fixture>[^\s|]+) \| [^\s|][^|]* \|$/u;

interface KnownWarning {
  code: string;
  fixture: string;
}

/** 표의 줄을 읽는다. 칸이 비었거나 모양이 다른 줄이 있으면 던진다. */
export async function readKnownWarnings(path = KNOWN_WARNINGS): Promise<KnownWarning[]> {
  const table = (await readFile(path, "utf8")).split("\n").filter((line) => line.startsWith("|"));
  const [header, , ...rows] = table;
  if (header !== HEADER) {
    throw new Error(`KNOWN_WARNINGS.md 의 표는 ${HEADER} 로 시작해야 한다`);
  }
  return rows.map((row) => {
    const { code, fixture } = ROW.exec(row)?.groups ?? {};
    if (code === undefined || fixture === undefined) {
      throw new Error(`KNOWN_WARNINGS.md 의 줄을 읽을 수 없다: ${row}`);
    }
    return { code, fixture };
  });
}

/** 검증이 끝나지 않았거나, 목록에서 빠진 이슈나 오류가 있거나, 이 픽스처에 적어 두지 않은 경고가 있으면 던진다. */
export function assertNoUnexpectedIssues(
  fixture: string,
  outcome: ValidationOutcome,
  known: readonly KnownWarning[],
): void {
  if (outcome.status !== "checked") {
    throw new Error(`${fixture}: 검증하지 못했다(${outcome.status})`);
  }
  // 무엇이 빠졌는지 알 수 없으므로 통과로 볼 수 없다.
  if (outcome.omittedIssues > 0) {
    throw new Error(`${fixture}: 목록에서 빠진 이슈가 ${outcome.omittedIssues}개 있다`);
  }
  const allowed = new Set(known.filter((row) => row.fixture === fixture).map(({ code }) => code));
  const unexpected = outcome.issues.filter(
    ({ severity, code }) =>
      severity === "fatal" ||
      severity === "error" ||
      (severity === "warning" && !allowed.has(code)),
  );
  if (unexpected.length > 0) {
    const list = unexpected.map(
      ({ severity, code, path, line }) => `${severity} ${code} ${path ?? ""}:${line ?? ""}`,
    );
    throw new Error(`${fixture}: 예상하지 못한 이슈\n${list.join("\n")}`);
  }
}
