/**
 * 구조 데이터의 모양(docs/ARCHITECTURE.md §5.1, ADR-0018). 시각은 모두 밀리초다.
 *
 * `ownerId` 는 프로젝트와 작가 단위 행에만 있다. 나머지는 `projectId` 로 소유자를 찾는다(ADR-0019).
 */

import { BODY_ALIGNS, SCENE_BREAKS, TITLE_ALIGNS } from "@epub/epub/book-style";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { literals } from "convex-helpers/validators";
import { BOOK_COLORS } from "./lib/bookColors.js";

export const projectMetadataValidator = v.object({
  author: v.optional(v.string()),
  publisher: v.optional(v.string()),
  isbn: v.optional(v.string()),
  description: v.optional(v.string()),
  subjects: v.array(v.string()),
  contributors: v.array(v.object({ name: v.string(), role: v.string() })),
});

export const bookColorValidator = literals(...BOOK_COLORS);

/** 범위는 `checkStyle` 이 본다. 글꼴처럼 나중에 더하는 것은 `v.optional` 로 둔다. 이미 저장된 책에는 없다. */
export const bookStyleValidator = v.object({
  body: v.object({
    lineHeight: v.number(),
    paragraphGap: v.number(),
    indent: v.number(),
    align: literals(...BODY_ALIGNS),
  }),
  title: v.object({
    align: literals(...TITLE_ALIGNS),
    size: v.number(),
    spaceAbove: v.number(),
  }),
  sceneBreak: literals(...SCENE_BREAKS),
});

export const fileKindValidator = v.union(
  v.literal("cover"),
  v.literal("image"),
  v.literal("font"),
  v.literal("source-epub"),
  v.literal("export-epub"),
);

/** epubcheck 가 알린 문제 하나. */
export const validationIssueValidator = v.object({
  severity: v.union(
    v.literal("fatal"),
    v.literal("error"),
    v.literal("warning"),
    v.literal("info"),
    v.literal("usage"),
  ),
  code: v.string(),
  message: v.string(),
  path: v.optional(v.string()),
  line: v.optional(v.number()),
  column: v.optional(v.number()),
});

/** 가져오기 경고. 에셋을 건너뛴 경고처럼 챕터가 없는 것도 있다. */
export const importWarningValidator = v.object({
  code: v.string(),
  message: v.string(),
  chapterId: v.optional(v.id("chapters")),
  location: v.optional(v.string()),
});

/**
 * 목차 항목 하나. `depth` 는 맨 위가 0 이고, 바로 앞 항목보다 한 단계까지만 깊어진다.
 *
 * 맨 위의 묶음은 부이고 `partId` 로 가리킨다. 가져온 뒤 고치지 않은 목차에는 없다(`lib/toc.ts`).
 */
export const tocEntryValidator = v.union(
  v.object({
    depth: v.number(),
    partId: v.optional(v.string()),
    chapterId: v.id("chapters"),
    // 없으면 챕터 제목이다. 챕터 이름을 바꾸면 따라간다.
    title: v.optional(v.string()),
  }),
  // 하위 항목을 묶기만 하는 제목.
  v.object({ depth: v.number(), partId: v.optional(v.string()), title: v.string() }),
);

export const exportOptionsValidator = v.object({
  includeDrafts: v.boolean(),
  validate: v.boolean(),
});

/**
 * 내보내기를 시작한 시점의 책을 나눠 담은 조각(ADR-0011). 한 문서에 담으면 챕터 제목이 모두 상한인 책이 1 MiB 를 넘는다.
 * 다루는 곳은 lib/exportSnapshot.ts 하나다.
 */
export const exportPartValidator = v.union(
  v.object({
    kind: v.literal("book"),
    // 책을 마지막으로 고친 시각. 시작한 시각을 쓰면 같은 책도 해시가 달라져 검증 캐시가 맞지 않는다.
    modifiedAt: v.number(),
    title: v.string(),
    language: v.string(),
    metadata: projectMetadataValidator,
    // 없으면 `BASIC_STYLE` 이다.
    style: v.optional(bookStyleValidator),
    coverAssetId: v.optional(v.id("assets")),
    // 폰트를 지우면 에셋은 바로 없어지고 파일은 1시간 뒤에 없어진다.
    fonts: v.array(
      v.object({ assetId: v.id("assets"), fileId: v.id("files"), contentType: v.string() }),
    ),
  }),
  // 저장한 목차가 있는 책에만 있다.
  v.object({ kind: v.literal("toc"), entries: v.array(tocEntryValidator) }),
  v.object({
    kind: v.literal("chapters"),
    // 이 조각의 첫 챕터가 책에서 몇 번째인지. 0 부터 센다.
    first: v.number(),
    chapters: v.array(
      v.object({
        chapterId: v.id("chapters"),
        versionId: v.id("chapterVersions"),
        title: v.string(),
        isDraft: v.boolean(),
      }),
    ),
  }),
);

export default defineSchema({
  // Convex Auth 의 createUser 가 만든다. 이메일 같은 인증 정보는 복사하지 않는다(ADR-0022).
  users: defineTable({}),

  projects: defineTable({
    ownerId: v.id("users"),
    title: v.string(),
    language: v.string(),
    metadata: projectMetadataValidator,
    // 작가가 고른 조판의 값. 없으면 `BASIC_STYLE` 이다(ADR-0030).
    style: v.optional(bookStyleValidator),
    coverAssetId: v.optional(v.id("assets")),
    // 지금 표지에서 고른 색. 브라우저가 계산한다. 아직 계산하지 않았거나 표지가 없으면 없다(ADR-0028).
    coverColor: v.optional(bookColorValidator),
    sourceAssetId: v.optional(v.id("assets")),
    lifecycle: v.union(
      v.object({ state: v.literal("importing") }),
      v.object({ state: v.literal("active") }),
      v.object({ state: v.literal("trashed"), deletedAt: v.number() }),
      v.object({ state: v.literal("purging") }),
    ),
  })
    .index("by_owner_and_state", ["ownerId", "lifecycle.state"])
    .index("by_state_and_deleted_at", ["lifecycle.state", "lifecycle.deletedAt"]),

  // `projects` 에 두면 저장할 때마다 그 프로젝트의 모든 구독이 다시 돈다.
  projectRevisions: defineTable({
    projectId: v.id("projects"),
    projectVersion: v.number(),
    updatedAt: v.number(),
  }).index("by_project", ["projectId"]),

  chapters: defineTable({
    projectId: v.id("projects"),
    position: v.number(),
    title: v.string(),
    isDraft: v.boolean(),
  }).index("by_project_and_position", ["projectId", "position"]),

  // 가져온 책이나 부가 있는 책의 목차. 없으면 챕터 제목으로 만든다. 영구 삭제 말고 다루는 곳은 lib/toc.ts 하나다.
  tocs: defineTable({
    projectId: v.id("projects"),
    entries: v.array(tocEntryValidator),
  }).index("by_project", ["projectId"]),

  chapterVersions: defineTable({
    projectId: v.id("projects"),
    chapterId: v.id("chapters"),
    version: v.number(),
    bodyId: v.id("chapterBodies"),
    docSchemaVersion: v.number(),
    wordCount: v.number(),
    savedAt: v.number(),
    source: v.union(
      v.literal("autosave"),
      v.literal("manual"),
      v.literal("import"),
      v.literal("pre-import-overwrite"),
      // 책 전체에서 찾아 바꾸기가 밀어낸 자동 저장.
      v.literal("pre-replace"),
    ),
    memo: v.optional(v.string()),
    // 없으면 현재 본문이다.
    supersededAt: v.optional(v.number()),
  })
    .index("by_chapter_and_version", ["chapterId", "version"])
    .index("by_project_and_superseded_at", ["projectId", "supersededAt"])
    .index("by_source_and_superseded_at", ["source", "supersededAt"])
    .index("by_chapter_and_source_and_superseded_at", ["chapterId", "source", "supersededAt"]),

  // 고치지 않고 새로 만든다.
  chapterBodies: defineTable({
    projectId: v.id("projects"),
    // ProseMirror JSON 문자열. 객체로 두면 3단 목록이 Convex 의 중첩 한도 16을 넘는다.
    doc: v.string(),
  }).index("by_project", ["projectId"]),

  // 올리기 주소보다 행이 먼저 생기고, Blob 에서 지운 뒤에 행이 없어진다(ADR-0020).
  files: defineTable({
    ownerId: v.id("users"),
    // 가져오기의 원본은 프로젝트가 생긴 뒤에 채운다.
    projectId: v.optional(v.id("projects")),
    kind: fileKindValidator,
    pathname: v.string(),
    contentType: v.string(),
    // reserved 에서는 신고한 크기, stored 부터는 확인한 크기다.
    byteSize: v.number(),
    // 서버가 계산한 값만 적는다.
    sha256: v.optional(v.string()),
    uploadExpiresAt: v.number(),
    state: v.union(
      v.object({ kind: v.literal("reserved") }),
      v.object({ kind: v.literal("stored"), etag: v.string() }),
      v.object({ kind: v.literal("deleting"), nextAttemptAt: v.number(), attempts: v.number() }),
    ),
  })
    .index("by_state_and_upload_expires_at", ["state.kind", "uploadExpiresAt"])
    .index("by_state_and_next_attempt_at", ["state.kind", "state.nextAttemptAt"])
    .index("by_project", ["projectId"]),

  assets: defineTable({
    projectId: v.id("projects"),
    kind: fileKindValidator,
    fileId: v.id("files"),
    // 브라우저가 등록할 때 넘긴 id. 정화본을 따로 두는 SVG 만 `fileId` 와 다르다.
    uploadFileId: v.id("files"),
    contentType: v.string(),
    orphanedAt: v.optional(v.number()),
  })
    .index("by_project_and_kind", ["projectId", "kind"])
    .index("by_upload_file", ["uploadFileId"])
    .index("by_orphaned_at", ["orphanedAt"]),

  assetRefs: defineTable({
    projectId: v.id("projects"),
    assetId: v.id("assets"),
    // 챕터는 현재 본문, 버전은 autosave 가 아닌 버전, 프로젝트는 표지다.
    holderId: v.union(v.id("chapters"), v.id("chapterVersions"), v.id("projects")),
  })
    .index("by_holder", ["holderId"])
    .index("by_asset", ["assetId"])
    .index("by_project", ["projectId"]),

  imports: defineTable({
    ownerId: v.id("users"),
    requestKey: v.string(),
    projectId: v.optional(v.id("projects")),
    fileId: v.optional(v.id("files")),
    sha256: v.optional(v.string()),
    progress: v.union(
      v.object({ status: v.literal("awaiting-upload") }),
      v.object({
        status: v.union(v.literal("pending"), v.literal("parsing"), v.literal("persisting")),
        tokenHash: v.optional(v.string()),
        deadlineAt: v.number(),
      }),
      v.object({ status: v.literal("done"), finishedAt: v.number() }),
      v.object({ status: v.literal("failed"), finishedAt: v.number(), error: v.string() }),
      v.object({
        status: v.literal("duplicate"),
        finishedAt: v.number(),
        duplicateOf: v.id("imports"),
      }),
    ),
    warnings: v.array(importWarningValidator),
    omittedWarnings: v.number(),
  })
    .index("by_owner_and_status", ["ownerId", "progress.status"])
    .index("by_owner_and_request_key", ["ownerId", "requestKey"])
    .index("by_owner_and_sha256", ["ownerId", "sha256"])
    .index("by_file", ["fileId"])
    .index("by_project", ["projectId"])
    .index("by_status_and_deadline_at", ["progress.status", "progress.deadlineAt"])
    .index("by_status_and_finished_at", ["progress.status", "progress.finishedAt"]),

  exports: defineTable({
    projectId: v.id("projects"),
    options: exportOptionsValidator,
    baseProjectVersion: v.number(),
    progress: v.union(
      v.object({
        status: v.union(v.literal("pending"), v.literal("packaging")),
        tokenHash: v.optional(v.string()),
        deadlineAt: v.number(),
      }),
      v.object({
        status: v.literal("validating"),
        tokenHash: v.optional(v.string()),
        deadlineAt: v.number(),
        // 작업자가 계산한 결과물의 해시. 검증 결과를 이것으로 찾는다.
        sha256: v.string(),
        // 있으면 검증하지 않는다.
        skipped: v.optional(
          v.union(v.literal("skipped-by-user"), v.literal("skipped-rate-limited")),
        ),
      }),
      v.object({
        status: v.literal("done"),
        finishedAt: v.number(),
        // 오래된 결과물을 지우면 없어진다.
        assetId: v.optional(v.id("assets")),
        validation: v.object({
          status: v.union(
            v.literal("pass"),
            v.literal("fail"),
            v.literal("failed-to-run"),
            v.literal("skipped-by-user"),
            v.literal("skipped-rate-limited"),
          ),
          issues: v.array(validationIssueValidator),
          omittedIssues: v.number(),
        }),
      }),
      v.object({ status: v.literal("failed"), finishedAt: v.number(), error: v.string() }),
      v.object({ status: v.literal("superseded"), supplantedBy: v.id("exports") }),
    ),
  })
    .index("by_project_and_status", ["projectId", "progress.status"])
    .index("by_status_and_deadline_at", ["progress.status", "progress.deadlineAt"])
    .index("by_asset", ["progress.assetId"]),

  // 작업이 끝나면 쓸 일이 없어 만든 지 1시간 뒤에 지운다.
  exportParts: defineTable({
    projectId: v.id("projects"),
    exportId: v.id("exports"),
    part: exportPartValidator,
  })
    .index("by_export", ["exportId", "part.kind", "part.first"])
    .index("by_project", ["projectId"]),

  chapterPurges: defineTable({
    projectId: v.id("projects"),
    chapterId: v.id("chapters"),
    dueAt: v.number(),
  })
    .index("by_due_at", ["dueAt"])
    .index("by_project", ["projectId"]),

  // 내부 함수만 읽는다. 공개하면 남이 같은 파일을 검증했는지 알 수 있다(ADR-0012).
  validationResults: defineTable({
    sha256: v.string(),
    issues: v.array(validationIssueValidator),
    omittedIssues: v.number(),
    ranAt: v.number(),
  })
    .index("by_sha256", ["sha256"])
    .index("by_ran_at", ["ranAt"]),

  usageDays: defineTable({
    ownerId: v.id("users"),
    // 'YYYY-MM-DD', UTC
    date: v.string(),
    exports: v.number(),
    validations: v.number(),
  }).index("by_owner_and_date", ["ownerId", "date"]),

  validationRuns: defineTable({
    projectId: v.id("projects"),
    // 'YYYY-MM-DD', UTC
    date: v.string(),
    count: v.number(),
  }).index("by_project_and_date", ["projectId", "date"]),

  ownerUsage: defineTable({
    ownerId: v.id("users"),
    fileBytes: v.number(),
  }).index("by_owner", ["ownerId"]),

  // 책이 아니라 작가의 것이다. 프로젝트를 지워도 남고, 계정을 지울 때 cleanup/clips.ts 가 지운다.
  clips: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    // 챕터 본문과 같은 문서. 이미지는 없다.
    doc: v.string(),
    docSchemaVersion: v.number(),
  }).index("by_owner", ["ownerId"]),

  // 추가만 한다. 쓰는 곳은 audit.ts 하나다.
  auditLog: defineTable({
    actor: v.union(v.literal("user"), v.literal("operator"), v.literal("system")),
    actorId: v.optional(v.string()),
    targetUserId: v.optional(v.id("users")),
    targetResource: v.string(),
    targetId: v.optional(v.string()),
    action: v.union(
      v.literal("soft-delete"),
      v.literal("restore"),
      v.literal("hard-delete"),
      v.literal("restore-from-backup"),
    ),
    // 책 제목, 챕터 제목, 본문을 넣지 않는다.
    notes: v.string(),
  }).index("by_target_user", ["targetUserId"]),
});
