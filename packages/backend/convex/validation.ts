/**
 * 검증(epubcheck)의 하루 횟수와 결과 캐시(ADR-0012). 내보내기만 쓴다.
 *
 * 모두 내부 함수다. 해시로 읽는 공개 함수가 있으면 남이 같은 파일을 가졌는지 알 수 있다.
 */

import { type Infer, v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server.js";
import { unloggedArgs } from "./lib/unloggedArgs.js";
import { validationIssueValidator } from "./schema.js";

/** 하루 한도(docs/REQUIREMENTS.md §7). */
const PROJECT_RUNS_PER_DAY = 50;
const OWNER_RUNS_PER_DAY = 50;

const STORED_ISSUES = 500;
/** 글자는 UTF-8 로 3바이트까지다. 500개가 모두 이 길이여도 문서 한도 1 MiB 안에 든다. */
const MESSAGE_LENGTH = 500;
const PATH_LENGTH = 150;

type Issue = Infer<typeof validationIssueValidator>;

const SEVERITY_RANK: Record<Issue["severity"], number> = {
  fatal: 0,
  error: 1,
  warning: 2,
  info: 3,
  usage: 4,
};

/** 문구와 경로에는 EPUB 에 적힌 글자가 그대로 들어와 얼마든지 길 수 있다. */
const shorten = ({ path, ...issue }: Issue): Issue => ({
  ...issue,
  message: cut(issue.message, MESSAGE_LENGTH),
  ...(path === undefined ? {} : { path: cut(path, PATH_LENGTH) }),
});

/** 이모지 가운데를 자르면 남는 반쪽. Convex 는 이것이 든 문자열을 받지 않는다. */
const HALF_CHARACTER = /[\uD800-\uDBFF]$/u;

const cut = (text: string, length: number) => text.slice(0, length).replace(HALF_CHARACTER, "");

/** 하루 카운터의 날짜. UTC 다. */
export const today = () => new Date().toISOString().slice(0, "YYYY-MM-DD".length);

/** 오늘(UTC)의 실행 한 번을 프로젝트와 작가 앞으로 센다. 한도에 걸리면 아무것도 세지 않고 `false` 다. */
export const claimRun = internalMutation({
  args: { projectId: v.id("projects") },
  returns: v.boolean(),
  handler: async ({ db }, { projectId }) => {
    const project = await db.get("projects", projectId);
    if (project === null) {
      throw new Error(`프로젝트가 없다: ${projectId}`);
    }
    const { ownerId } = project;
    const date = today();

    const projectDay = await db
      .query("validationRuns")
      .withIndex("by_project_and_date", (q) => q.eq("projectId", projectId).eq("date", date))
      .unique();
    const ownerDay = await db
      .query("usageDays")
      .withIndex("by_owner_and_date", (q) => q.eq("ownerId", ownerId).eq("date", date))
      .unique();
    const count = projectDay?.count ?? 0;
    const validations = ownerDay?.validations ?? 0;
    if (count >= PROJECT_RUNS_PER_DAY || validations >= OWNER_RUNS_PER_DAY) {
      return false;
    }

    if (projectDay === null) {
      await db.insert("validationRuns", { projectId, date, count: 1 });
    } else {
      await db.patch("validationRuns", projectDay._id, { count: count + 1 });
    }
    if (ownerDay === null) {
      await db.insert("usageDays", { ownerId, date, exports: 0, validations: 1 });
    } else {
      await db.patch("usageDays", ownerDay._id, { validations: validations + 1 });
    }
    return true;
  },
});

const resultFields = {
  issues: v.array(validationIssueValidator),
  omittedIssues: v.number(),
};

export const cachedResult = internalQuery({
  args: { sha256: v.string() },
  returns: v.union(v.object(resultFields), v.null()),
  handler: async ({ db }, { sha256 }) => {
    const cached = await db
      .query("validationResults")
      .withIndex("by_sha256", (q) => q.eq("sha256", sha256))
      .unique();
    return cached && { issues: cached.issues, omittedIssues: cached.omittedIssues };
  },
});

/**
 * 심각한 문제부터 500개를 남긴다. 순서대로 자르면 경고 뒤의 오류가 빠져, 캐시만 보고는 통과로 읽힌다.
 *
 * Convex 는 원소가 8 192개를 넘는 배열을 인자로 받지 않는다. 그보다 많으면 부르는 쪽이 같은 순서로 먼저 자르고
 * 그 수를 `omittedIssues` 로 넘긴다.
 *
 * 문구에 원고가 들어올 수 있어 어긋난 인자를 로그에 남기지 않는다.
 */
export const storeResult = unloggedArgs(internalMutation)({
  args: { sha256: v.string(), ...resultFields },
  returns: v.null(),
  handler: async ({ db }, { sha256, issues, omittedIssues }) => {
    const kept = issues
      .toSorted((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
      .slice(0, STORED_ISSUES)
      .map(shorten);
    const result = {
      sha256,
      issues: kept,
      omittedIssues: omittedIssues + issues.length - kept.length,
      ranAt: Date.now(),
    };

    const cached = await db
      .query("validationResults")
      .withIndex("by_sha256", (q) => q.eq("sha256", sha256))
      .unique();
    if (cached === null) {
      await db.insert("validationResults", result);
    } else {
      await db.replace("validationResults", cached._id, result);
    }
    return null;
  },
});
