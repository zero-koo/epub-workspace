import type { ChapterDoc } from "./document.js";
import { ChapterError } from "./error.js";

/** 어떤 버전의 문서를 바로 다음 버전으로 바꾼다. */
export type Migration = (doc: unknown) => unknown;

/** `steps[0]` 이 v1 → v2 다. 지금 버전은 사슬의 길이가 정한다. 버전은 앞으로만 간다(ADR-0015). */
export function chapterMigrations(steps: readonly Migration[]): {
  version: number;
  migrate: (doc: unknown, version: number) => ChapterDoc;
} {
  const current = steps.length + 1;
  return {
    version: current,
    migrate: (doc, version) => {
      if (!Number.isSafeInteger(version) || version < 1) {
        throw new ChapterError("invalid-schema-version");
      }
      if (version > current) {
        throw new ChapterError("newer-schema-version");
      }
      return steps
        .slice(version - 1)
        .reduce<unknown>((older, step) => step(older), doc) as ChapterDoc;
    },
  };
}

const chain = chapterMigrations([]);

export const CHAPTER_SCHEMA_VERSION = chain.version;

/**
 * 저장된 문서를 지금 버전으로 옮긴다. 저장된 본문은 이미 검사를 거쳤으므로 모양을 다시 보지 않는다.
 *
 * 아는 것보다 새 버전이면 `newer-schema-version` 이다. 화면은 새로고침하라고 안내한다.
 */
export const migrateChapter = chain.migrate;
