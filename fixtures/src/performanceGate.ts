// biome-ignore-all lint/correctness/noNodejsModules: 개발자 컴퓨터와 CI 의 Node 에서 돈다
/** 성능 예산의 게이트(docs/ARCHITECTURE.md §12.1). 화면과 내보내기가 같은 식으로 잰다. */

import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";

/** 기준선보다 이만큼 느려야 진짜로 느려진 것으로 본다. 러너의 흔들림은 이보다 작다. */
const SLOWER = 1.2;
const MIN_SAMPLES = 30;
/** 양쪽 끝에서 버리는 몫. 가운데 80% 가 남는다. */
const TRIMMED = 0.1;

export interface Budget {
  name: string;
  budgetMs: number;
}

export interface Samples {
  /** 이 코드. */
  head: readonly number[];
  /** 같은 러너에서 번갈아 잰 PR 의 base. 견줄 것을 주지 않았으면 `null` 이고 예산만 본다. */
  base: readonly number[] | null;
}

/** 견줄 base 를 체크아웃한 폴더. CI 는 꼭 준다. 빠지면 게이트가 조용히 절대값만 보게 된다. */
export function baseCheckout(): string | null {
  // biome-ignore lint/style/noProcessEnv: CI 가 폴더를 알려 주는 길이다
  const { PERFORMANCE_BASE, CI } = process.env;
  if (PERFORMANCE_BASE === undefined && CI !== undefined) {
    throw new Error("CI 에서는 PERFORMANCE_BASE 에 base 를 체크아웃한 폴더를 준다");
  }
  return PERFORMANCE_BASE === undefined ? null : resolve(PERFORMANCE_BASE);
}

interface Summary {
  count: number;
  median: number;
  p95: number;
  trimmedMean: number;
}

/** `p` 만큼의 표본이 이 값보다 크지 않다. */
const percentile = (sorted: readonly number[], p: number): number =>
  sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? Number.NaN;

export function summarize(samples: readonly number[]): Summary {
  if (samples.length < MIN_SAMPLES) {
    throw new Error(`${MIN_SAMPLES}번보다 적게 쟀다: ${samples.length}`);
  }
  const sorted = samples.toSorted((a, b) => a - b);
  const cut = Math.floor(sorted.length * TRIMMED);
  const middle = sorted.slice(cut, sorted.length - cut);
  return {
    count: sorted.length,
    median: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    trimmedMean: middle.reduce((sum, value) => sum + value, 0) / middle.length,
  };
}

/** 두 조건을 함께 어긴 때만 `false` 다. */
export function isWithinBudget({ budgetMs }: Budget, { head, base }: Samples): boolean {
  const { p95, median } = summarize(head);
  return p95 <= budgetMs || (base !== null && median <= summarize(base).median * SLOWER);
}

/** GitHub Actions 가 `variable` 로 알려 주는 파일에 적는다. 다른 곳에서는 하지 않는다. */
async function tellGithub(variable: "GITHUB_OUTPUT" | "GITHUB_STEP_SUMMARY", text: string) {
  // biome-ignore lint/style/noProcessEnv: GitHub Actions 가 파일을 알려 주는 길이다
  const file = process.env[variable];
  if (file !== undefined) {
    await appendFile(file, `${text}\n`);
  }
}

/** 잰 값을 로그와 GitHub 의 작업 요약에 적고, 두 조건을 함께 어기면 던진다. */
export async function enforce(budget: Budget, samples: Samples): Promise<void> {
  const row = (side: string, { count, median, p95, trimmedMean }: Summary) =>
    `| ${budget.name} | ${side} | ${count} | ${[trimmedMean, median, p95].map((ms) => ms.toFixed(1)).join(" | ")} | ${budget.budgetMs} |`;
  const report = [
    "| 재는 것 | 코드 | 횟수 | 절사 평균 ms | 중앙값 ms | p95 ms | 예산 ms |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    row("head", summarize(samples.head)),
    ...(samples.base === null ? [] : [row("base", summarize(samples.base))]),
    "",
  ].join("\n");
  process.stdout.write(`${report}\n`);
  await tellGithub("GITHUB_STEP_SUMMARY", report);
  if (!isWithinBudget(budget, samples)) {
    // CI 가 이것을 보고 라벨을 단다. 재지 못해 실패한 것과 가른다.
    await tellGithub("GITHUB_OUTPUT", "regressed=true");
    const slower = samples.base === null ? "" : ` 중앙값이 base 의 ${SLOWER}배를 넘는다.`;
    throw new Error(`${budget.name}: p95 가 예산을 넘는다.${slower}`);
  }
}
