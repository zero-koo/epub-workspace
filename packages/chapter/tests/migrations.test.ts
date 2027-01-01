import { describe, expect, it } from "vitest";
import { CHAPTER_SCHEMA_VERSION, ChapterError, migrateChapter } from "../src/index.js";
import { chapterMigrations } from "../src/migrations.js";

const doc = { type: "doc", content: [{ type: "paragraph" }] };

const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof ChapterError ? error.code : error;
  }
};

describe("지금의 사슬", () => {
  it("백엔드가 저장하는 버전 2 다", () => {
    expect(CHAPTER_SCHEMA_VERSION).toBe(2);
  });

  it("v1 의 문서는 그대로 v2 의 문서다", () => {
    expect(migrateChapter(doc, 1)).toBe(doc);
  });

  it("지금 버전은 그대로 돌려준다", () => {
    expect(migrateChapter(doc, CHAPTER_SCHEMA_VERSION)).toBe(doc);
  });

  it("아는 것보다 새 버전은 구별되는 오류로 거절한다", () => {
    expect(codeOf(() => migrateChapter(doc, CHAPTER_SCHEMA_VERSION + 1))).toBe(
      "newer-schema-version",
    );
  });

  it.each([0, -1, 1.5, Number.NaN])("버전이 아닌 %s 는 거절한다", (version) => {
    expect(codeOf(() => migrateChapter(doc, version))).toBe("invalid-schema-version");
  });
});

describe("가짜 v2, v3 을 가진 사슬", () => {
  const step = (name: string) => (older: unknown) => ({ ...(older as object), [name]: true });
  const { version, migrate } = chapterMigrations([step("v2"), step("v3")]);

  it("단계의 수가 지금 버전을 정한다", () => {
    expect(version).toBe(3);
  });

  it("문서의 버전부터 차례로 지나간다", () => {
    expect(Object.keys(migrate(doc, 1) as object)).toEqual(["type", "content", "v2", "v3"]);
    expect(Object.keys(migrate(doc, 2) as object)).toEqual(["type", "content", "v3"]);
    expect(migrate(doc, 3)).toBe(doc);
  });

  it("받은 문서를 고치지 않는다", () => {
    migrate(doc, 1);
    expect(doc).toEqual({ type: "doc", content: [{ type: "paragraph" }] });
  });

  it("v4 는 거절한다", () => {
    expect(codeOf(() => migrate(doc, 4))).toBe("newer-schema-version");
  });
});
