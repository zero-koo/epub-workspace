import { expect, it } from "vitest";
import crons from "../convex/crons.js";

it("정리 작업 열한 개가 정해진 간격으로 돈다", () => {
  const jobs = Object.values(crons.crons).map(({ name, schedule }) => [name, schedule.type]);

  expect(Object.fromEntries(jobs)).toEqual({
    "cleanup/trash:run": "daily",
    "cleanup/purge:run": "daily",
    "cleanup/orphans:run": "daily",
    "cleanup/validation:run": "daily",
    "cleanup/abandoned:run": "hourly",
    "cleanup/files:run": "hourly",
    "cleanup/autosaves:run": "hourly",
    "cleanup/jobs:run": "hourly",
    "cleanup/chapters:run": "hourly",
    "cleanup/exportParts:run": "hourly",
    "cleanup/drift:run": "weekly",
  });
});
