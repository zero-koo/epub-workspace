import { ChapterError } from "./error.js";

/** 어떤 버전의 문서를 바로 다음 버전으로 바꾼다. */
export type Migration = (doc: unknown) => unknown;

/** `steps[0]` 이 v1 → v2 다. 지금 버전은 사슬의 길이가 정한다. 버전은 앞으로만 간다(ADR-0015). */
export function chapterMigrations(steps: readonly Migration[]): {
  version: number;
  migrate: (doc: unknown, version: number) => unknown;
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
      return steps.slice(version - 1).reduce((older, step) => step(older), doc);
    },
  };
}

const chain = chapterMigrations([
  // v2 는 정렬과 첨자를 더했다. v1 의 문서는 그대로 v2 의 문서다. 버전을 올려야 먼저 열어 둔 옛 화면이 새로고침을 안내한다.
  (doc) => doc,
]);

export const CHAPTER_SCHEMA_VERSION = chain.version;

/**
 * 저장된 문서를 지금 버전으로 옮긴다. 모양은 보지 않는다. 저장된 본문은 `JSON.parse`, `migrateChapter`, `validateShape` 순서로
 * 읽는다. 검사는 지금 버전의 모양만 알아 옛 문서를 먼저 검사하면 거절할 수 있다.
 *
 * 아는 것보다 새 버전이면 `newer-schema-version` 이다. 화면은 새로고침하라고 안내한다.
 */
export const migrateChapter = chain.migrate;
