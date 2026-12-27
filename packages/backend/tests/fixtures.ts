import googleTest from "@convex-dev/auth/components/google/test";
import authTest, { sessionIdentity } from "@convex-dev/auth/test";
import { convexTest, type TestConvex } from "convex-test";
import { components } from "../convex/_generated/api.js";
import type { Doc, Id } from "../convex/_generated/dataModel.js";
import schema from "../convex/schema.js";

const backend = import.meta.glob("../convex/**/*.*s");

/**
 * 작가 둘(`author`, `stranger`)과 로그아웃한 사람(`loggedOut`)이 있는 새 백엔드.
 *
 * `extraModules` 는 테스트에서만 있는 함수 파일이다. 키는 `../convex/파일.ts` 모양으로 적는다.
 */
export async function twoAuthors(extraModules: Record<string, () => Promise<unknown>> = {}) {
  const t = newBackend(extraModules);

  const newAuthor = async () => {
    const id = await t.run(async (ctx) => await ctx.db.insert("users", {}));
    return { id, as: t.withIdentity(await identityOf(t, id)) };
  };

  return { t, author: await newAuthor(), stranger: await newAuthor(), loggedOut: t };
}

/** 로그인 컴포넌트까지 있는 빈 백엔드. */
export function newBackend(extraModules: Record<string, () => Promise<unknown>> = {}) {
  const t = convexTest(schema, { ...backend, ...extraModules });
  authTest.registerCore(t);
  googleTest.registerGoogleOauth(t);
  return t;
}

/** `userId` 로 로그인해 세션을 만들고, 그 세션의 신원을 준다. */
async function identityOf(t: TestConvex<typeof schema>, userId: Id<"users">) {
  const tokens = await t.mutation(components.auth.public._internal_dangerous_signIn, {
    claims: { method: "google", profile: {} },
    componentPath: "authGoogle",
    userId,
    accessTokenTtlSeconds: 60,
    refreshInactivityTimeoutSeconds: 3600,
    sessionMaxLifetimeSeconds: 3600,
  });
  return sessionIdentity(tokens);
}

/** `ownerId` 의 프로젝트 하나와 거기 딸린 문서를 테이블마다 하나씩 만든다. */
export async function seedBook(
  t: TestConvex<typeof schema>,
  ownerId: Id<"users">,
  lifecycle: Doc<"projects">["lifecycle"] = { state: "active" },
) {
  return await t.run(async ({ db }) => {
    const metadata = { subjects: [], contributors: [] };
    const book = { title: "첫 책", language: "ko", metadata };
    const projects = await db.insert("projects", { ...book, ownerId, lifecycle });
    await db.insert("projectRevisions", { projectId: projects, projectVersion: 1, updatedAt: 0 });
    const chapters = await db.insert("chapters", {
      projectId: projects,
      position: 1024,
      title: "1화",
      isDraft: false,
    });
    const chapterBodies = await db.insert("chapterBodies", {
      projectId: projects,
      doc: '{"type":"doc","content":[{"type":"paragraph"}]}',
    });
    const chapterVersions = await db.insert("chapterVersions", {
      projectId: projects,
      chapterId: chapters,
      version: 1,
      bodyId: chapterBodies,
      docSchemaVersion: 1,
      wordCount: 0,
      savedAt: 0,
      source: "manual",
    });
    const files = await db.insert("files", {
      ownerId,
      projectId: projects,
      kind: "image",
      pathname: "files/seed.png",
      contentType: "image/png",
      byteSize: 1,
      uploadExpiresAt: 0,
      state: { kind: "stored", etag: "seed" },
    });
    const assets = await db.insert("assets", {
      projectId: projects,
      kind: "image",
      fileId: files,
      uploadFileId: files,
      contentType: "image/png",
    });
    const exports = await db.insert("exports", {
      projectId: projects,
      options: { includeDrafts: false, validate: false },
      baseProjectVersion: 1,
      progress: { status: "pending", deadlineAt: 0 },
    });
    const addPart = async (part: Doc<"exportParts">["part"]) =>
      await db.insert("exportParts", { projectId: projects, exportId: exports, part });
    await addPart({ kind: "book", modifiedAt: 0, ...book, fonts: [] });
    await addPart({
      ...{ kind: "chapters", first: 0 },
      chapters: [{ chapterId: chapters, versionId: chapterVersions, title: "1화", isDraft: false }],
    });
    const imports = await db.insert("imports", {
      ownerId,
      requestKey: "seed",
      projectId: projects,
      progress: { status: "pending", deadlineAt: 0 },
      warnings: [],
      omittedWarnings: 0,
    });
    return {
      projects,
      chapters,
      chapterBodies,
      chapterVersions,
      files,
      assets,
      exports,
      imports,
    };
  });
}
