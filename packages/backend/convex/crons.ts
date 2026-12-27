import { cronJobs } from "convex/server";
import { internal } from "./_generated/api.js";

const crons = cronJobs();

// 정리 작업(docs/ARCHITECTURE.md §5.7). 겹치지 않게 분을 나눴다. 18시(UTC)는 한국의 새벽 3시다.
// 버려진 업로드가 파일 지우기보다 먼저 돌아, 그때 지울 것이 된 파일을 같은 시간에 지운다.
crons.hourly("abandoned uploads", { minuteUTC: 5 }, internal.cleanup.abandoned.run, {});
crons.hourly("file deletion", { minuteUTC: 15 }, internal.cleanup.files.run, {});
crons.hourly("autosave retention", { minuteUTC: 25 }, internal.cleanup.autosaves.run, {});
crons.hourly("stuck jobs", { minuteUTC: 35 }, internal.cleanup.jobs.run, {});
crons.hourly("deleted chapters", { minuteUTC: 45 }, internal.cleanup.chapters.run, {});
crons.hourly("export snapshots", { minuteUTC: 55 }, internal.cleanup.exportParts.run, {});

crons.daily("trash expiry", { hourUTC: 18, minuteUTC: 10 }, internal.cleanup.trash.run, {});
crons.daily("project purge", { hourUTC: 18, minuteUTC: 20 }, internal.cleanup.purge.run, {});
crons.daily("orphaned images", { hourUTC: 18, minuteUTC: 30 }, internal.cleanup.orphans.run, {});
crons.daily(
  "validation cache",
  { hourUTC: 18, minuteUTC: 40 },
  internal.cleanup.validation.run,
  {},
);

crons.weekly(
  "blob drift",
  { dayOfWeek: "sunday", hourUTC: 18, minuteUTC: 50 },
  internal.cleanup.drift.run,
  {},
);

export default crons;
