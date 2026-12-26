/**
 * epubcheck 의 JSON 보고서에서 이슈만 추리고 모양을 검사한다(ADR-0025).
 *
 * 보고서는 믿을 수 없는 EPUB 을 연 프로세스가 쓴다. 문구와 경로에는 EPUB 에 적힌 글자가 그대로 들어온다.
 */

/** 심각한 것부터. 백엔드의 `validationIssueValidator` 와 같은 이름이다. */
const SEVERITIES = ["fatal", "error", "warning", "info", "usage"] as const;

export interface Issue {
  severity: (typeof SEVERITIES)[number];
  /** epubcheck 의 규칙 id. `RSC-005` 같은 것. */
  code: string;
  message: string;
  /** EPUB 안의 경로. 파일 전체에 관한 이슈에는 없다. */
  path?: string;
  line?: number;
  column?: number;
}

export interface FoundIssues {
  issues: Issue[];
  omittedIssues: number;
}

/** 셋 모두 백엔드의 `storeResult` 가 저장하는 만큼이다(docs/ARCHITECTURE.md §5). */
const MAX_ISSUES = 500;
const MESSAGE_LENGTH = 500;
const PATH_LENGTH = 150;

/** 대부분 `RSC-005` 꼴이고 `HTM_058` 처럼 밑줄을 쓰는 것이 23개 있다. */
const CODE = /^[A-Z]{2,4}[-_]\d{3}[a-z]?$/u;
/** 짝을 잃은 서로게이트. Convex 는 이것이 든 문자열을 받지 않는다. */
const HALF_CHARACTERS = /\p{Surrogate}/gu;

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

const isPosition = (value: unknown): value is number | undefined =>
  value === undefined || (isCount(value) && value > 0);

const cut = (text: string, length: number) => text.slice(0, length).replace(HALF_CHARACTERS, "");

function toIssue({ severity: name, code, message, path, line, column }: Fields): Issue | null {
  const severity = SEVERITIES.find((known) => known === name);
  if (
    severity === undefined ||
    typeof code !== "string" ||
    !CODE.test(code) ||
    typeof message !== "string" ||
    !(path === undefined || typeof path === "string") ||
    !isPosition(line) ||
    !isPosition(column)
  ) {
    return null;
  }
  return {
    severity,
    code,
    message: cut(message, MESSAGE_LENGTH),
    ...(path === undefined ? {} : { path: cut(path, PATH_LENGTH) }),
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
  };
}

/**
 * 추린 이슈의 모양을 검사하고 심각한 것부터 500개를 남긴다. 어긋난 것이 하나라도 있으면 `null` 이다.
 *
 * 러너가 다른 컴퓨터에 있으면 받는 쪽이 이것으로 다시 검사한다.
 */
export function checkIssues(found: unknown): FoundIssues | null {
  if (!(isFields(found) && Array.isArray(found.issues) && isCount(found.omittedIssues))) {
    return null;
  }
  const issues: Issue[] = [];
  for (const fields of found.issues) {
    const issue = isFields(fields) ? toIssue(fields) : null;
    if (issue === null) {
      return null;
    }
    issues.push(issue);
  }
  const kept = issues
    .toSorted((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity))
    .slice(0, MAX_ISSUES);
  return { issues: kept, omittedIssues: found.omittedIssues + issues.length - kept.length };
}

/** 위치가 없으면 epubcheck 는 -1 을 적는다. */
const position = (value: unknown) => (value === -1 ? undefined : value);

/** 보고서의 `messages` 하나를 위치마다 이슈 하나로 편다. 필드의 모양은 `checkIssues` 가 본다. */
function splitByLocation(
  { ID: code, severity, message, locations }: Fields,
  epubPath: unknown,
): Fields[] | null {
  if (!(typeof severity === "string" && Array.isArray(locations) && locations.every(isFields))) {
    return null;
  }
  const issue = { severity: severity.toLowerCase(), code, message };
  if (locations.length === 0) {
    return [issue];
  }
  return locations.map(({ path, line, column }) => ({
    ...issue,
    // 파일 전체에 관한 이슈에는 러너 안의 `.epub` 경로가 적혀 있다.
    path: path === epubPath ? undefined : path,
    line: position(line),
    column: position(column),
  }));
}

/**
 * epubcheck 의 보고서에서 이슈를 추린다. 이슈는 문구와 위치의 짝마다 하나다. 보고서가 망가졌으면 `null` 이다.
 *
 * epubcheck 는 같은 문구의 위치를 25개까지만 적고 나머지는 `additionalLocations` 에 수로 남긴다.
 */
export function pickIssues(report: unknown): FoundIssues | null {
  if (!(isFields(report) && Array.isArray(report.messages) && isFields(report.checker))) {
    return null;
  }
  const issues: Fields[] = [];
  let omittedIssues = 0;
  for (const message of report.messages) {
    const split = isFields(message) ? splitByLocation(message, report.checker.path) : null;
    if (split === null || !isCount(message.additionalLocations)) {
      return null;
    }
    for (const issue of split) {
      issues.push(issue);
    }
    omittedIssues += message.additionalLocations;
  }
  return checkIssues({ issues, omittedIssues });
}
