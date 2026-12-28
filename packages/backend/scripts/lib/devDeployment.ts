// biome-ignore-all lint/correctness/noNodejsModules: 개발자 컴퓨터의 Node 에서 돈다
// biome-ignore-all lint/suspicious/noConsole: 결과를 터미널에 적는 것이 하는 일이다
/**
 * 개발용 배포에서 돌리는 확인 스크립트가 함께 쓰는 것. 배포 키로 부르기, 확인용 작가 만들기, 만든 것 지우기.
 *
 * 개발용 배포 키를 환경 변수 `CONVEX_DEPLOY_KEY` 로 준다. `_system/` 함수는 Convex CLI 와 대시보드가 쓰는 것이라 문서에 없다.
 */

import process from "node:process";
import { ConvexHttpClient } from "convex/browser";
import {
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  makeFunctionReference,
  type PaginationResult,
} from "convex/server";
import { internal } from "../../convex/_generated/api.js";
import type { Doc, Id, TableNames } from "../../convex/_generated/dataModel.js";

const DEPLOYMENT = "giant-jackal-479";
export const CONVEX_URL = `https://${DEPLOYMENT}.ap-southeast-2.convex.cloud`;
/** 개발용 저장소 `epub-editor-blob-dev`. 배포에 운영 토큰이 들어 있으면 여기서 멈춘다. */
const STORE_HOST = "nwwbmfuleprtrcb1.private.blob.vercel-storage.com";

const MINUTE = 60_000;
const DELETE_BATCH = 100;
const DELETE_ROUNDS = 5;
/** 한 트랜잭션은 16 MiB 까지 읽고, 배포는 1초에 4 MiB 까지 쓴다. */
const DELETE_ROWS = 500;
const DELETE_BYTES = 2_000_000;
const DAY_SECONDS = 24 * 60 * 60;
const NO_SPACES = /^\S+$/u;

// biome-ignore lint/suspicious/noExplicitAny: Convex 의 함수 참조는 인자와 결과가 any 여야 모든 함수를 받는다
type AnyFunction = FunctionReference<any, any>;

/** 배포 키로 내부 함수와 컴포넌트 함수를 부르는 길. 타입에는 없고 Convex CLI 가 쓴다. */
type AdminClient = ConvexHttpClient & {
  setAdminAuth: (key: string) => void;
  function: (ref: AnyFunction, componentPath: string | undefined, args: object) => Promise<unknown>;
};

const deployKey = () => {
  // biome-ignore lint/style/noProcessEnv: 배포 키는 명령줄에 적지 않고 환경에서만 받는다
  const key = process.env.CONVEX_DEPLOY_KEY ?? "";
  // 줄바꿈이 섞인 키를 헤더에 넣으면 오류 메시지에 키가 통째로 나온다.
  if (!(key.startsWith(`dev:${DEPLOYMENT}|`) && NO_SPACES.test(key))) {
    throw new Error(`CONVEX_DEPLOY_KEY 가 개발용 배포 ${DEPLOYMENT} 의 것이 아니다`);
  }
  return key;
};

export const admin = new ConvexHttpClient(CONVEX_URL, { logger: false }) as AdminClient;

export const runInternal = async <Ref extends AnyFunction>(
  ref: Ref,
  args: FunctionArgs<Ref>,
  componentPath?: string,
) => (await admin.function(ref, componentPath, args)) as FunctionReturnType<Ref>;

/** 지금까지의 결과. `advancedOperations` 는 Blob 의 고급 작업(올리기, 목록)이다. */
export const tally = { failures: 0, advancedOperations: 0 };

export function note(name: string, detail: string): void {
  console.log(`· ${name}: ${detail}`);
}

export function check(name: string, isExpected: boolean, detail: string): void {
  if (!isExpected) {
    tally.failures += 1;
  }
  console.log(`${isExpected ? "✔" : "✖"} ${name}: ${detail}`);
}

export function first<Item>([item]: Item[]): Item {
  if (item === undefined) {
    throw new Error("답이 비었다");
  }
  return item;
}

type Row = Record<string, unknown> & { _id: string };

export const system = {
  components: makeFunctionReference<"query", Record<string, never>, { id: string; path: string }[]>(
    "_system/frontend/components:list",
  ),
  tables: makeFunctionReference<"query", { componentId: string | null }, Record<string, string>>(
    "_system/frontend/getTableMapping",
  ),
  rows: makeFunctionReference<
    "query",
    {
      table: string;
      componentId: string | null;
      filters: null;
      paginationOpts: { cursor: string | null; numItems: number };
    },
    PaginationResult<Row>
  >("_system/frontend/paginatedTableDocuments"),
  addDocuments: makeFunctionReference<"mutation", { table: string; documents: object[] }, unknown>(
    "_system/frontend/addDocument",
  ),
  patchDocuments: makeFunctionReference<
    "mutation",
    { table: string; componentId: string | null; ids: string[]; fields: object },
    unknown
  >("_system/frontend/patchDocumentsFields"),
  deleteDocuments: makeFunctionReference<
    "mutation",
    { toDelete: { id: string; tableName: string }[]; componentId: string | null },
    unknown
  >("_system/frontend/deleteDocuments"),
};

/** 정화가 가장 오래 걸리는 입력(docs/ARCHITECTURE.md §11.1). */
export const slowestSvg = () =>
  `<svg xmlns="http://www.w3.org/2000/svg">${"<g>".repeat(248)}${"<g/>t".repeat(198_994)}${"</g>".repeat(248)}</svg>`;

export async function createAuthor(): Promise<Id<"users">> {
  const method = { name: "google" as const, profile: { id: "verify-live", emailVerified: false } };
  return await runInternal(internal.users.create, { method });
}

/** 토큰은 15분 동안 듣는다. */
export async function signIn(client: ConvexHttpClient, userId: Id<"users">): Promise<void> {
  const signInRef = makeFunctionReference<
    "mutation",
    Record<string, unknown>,
    { accessToken: string }
  >("public:_internal_dangerous_signIn");
  // 세션의 두 수명은 배포에 남는 설정이라 앱이 쓰는 기본값과 같게 준다.
  const { accessToken } = await runInternal(
    signInRef,
    {
      claims: { method: "google", profile: {} },
      componentPath: "authGoogle",
      userId,
      accessTokenTtlSeconds: 15 * 60,
      refreshInactivityTimeoutSeconds: 30 * DAY_SECONDS,
      sessionMaxLifetimeSeconds: 30 * DAY_SECONDS,
    },
    "auth",
  );
  client.setAuth(accessToken);
}

/** 확인용 작가와 이어진 행. 다른 사람이 만든 행은 남긴다. */
export async function rowsOf(userId: string) {
  const components = await admin.query(system.components, {});
  const tables = await Promise.all(
    components.map(async ({ id, path }) => {
      // 앱 자신은 id 로 부르지 못한다.
      const componentId = path === "" ? null : id;
      return Object.values(await admin.query(system.tables, { componentId }))
        .filter((tableName) => !tableName.startsWith("_"))
        .map((tableName) => ({ componentId, tableName }));
    }),
  );
  const rows = await Promise.all(
    tables.flat().map(async (table) => (await allRows(table)).map((row) => ({ ...table, row }))),
  );
  const found = rows.flat();

  // 프로젝트는 작가를, 챕터는 프로젝트를 가리킨다. 더 이어지는 것이 없을 때까지 따라간다.
  const ids = new Set<unknown>([userId]);
  let known = 0;
  while (known < ids.size) {
    known = ids.size;
    for (const { row } of found) {
      if (Object.values(row).some((value) => ids.has(value))) {
        ids.add(row._id);
      }
    }
  }
  return found.filter(({ row }) => ids.has(row._id));
}

async function allRows({
  componentId,
  tableName,
}: {
  componentId: string | null;
  tableName: string;
}) {
  const rows: Row[] = [];
  let cursor: string | null = null;
  let isDone = false;
  while (!isDone) {
    // biome-ignore lint/performance/noAwaitInLoops: 다음 쪽의 커서를 앞의 답에서 얻는다
    const page: PaginationResult<Row> = await admin.query(system.rows, {
      table: tableName,
      componentId,
      filters: null,
      paginationOpts: { cursor, numItems: 200 },
    });
    rows.push(...page.page);
    ({ continueCursor: cursor, isDone } = page);
  }
  return rows;
}

/** 앱의 표는 스키마가 행의 모양을 정한다. */
export async function appRows<Table extends TableNames>(tableName: Table): Promise<Doc<Table>[]> {
  return (await allRows({ componentId: null, tableName })) as unknown as Doc<Table>[];
}

export async function storedPathnames(): Promise<string[]> {
  const pathnames: string[] = [];
  let cursor: string | null = null;
  do {
    tally.advancedOperations += 1;
    // biome-ignore lint/performance/noAwaitInLoops: 다음 쪽의 커서를 앞의 답에서 얻는다
    const page: FunctionReturnType<typeof internal.blobStore.list> = await runInternal(
      internal.blobStore.list,
      { cursor },
    );
    pathnames.push(...page.pathnames);
    ({ cursor } = page);
  } while (cursor !== null);
  return pathnames;
}

/** 지우지 못했다고 답한 파일의 수를 준다. */
async function deletePathnames(pathnames: string[]): Promise<number> {
  const batches = Array.from({ length: Math.ceil(pathnames.length / DELETE_BATCH) }, (_, index) =>
    pathnames.slice(index * DELETE_BATCH, (index + 1) * DELETE_BATCH),
  );
  const deleted = await Promise.all(
    batches.map(async (batch) => await runInternal(internal.blobStore.del, { pathnames: batch })),
  );
  return deleted.flat().filter((isDeleted) => !isDeleted).length;
}

export async function cleanUp(userId: string, prefix?: string): Promise<void> {
  const rows = await rowsOf(userId);
  // Google 로 로그인한 적이 있으면 진짜 작가다. 확인용 작가는 그 길을 거치지 않는다.
  if (
    !rows.some(({ row, tableName }) => tableName === "users" && row._id === userId) ||
    rows.some(({ tableName }) => tableName === "accounts")
  ) {
    throw new Error("확인용 작가의 id 가 아니다");
  }
  const ownPathnames = new Set(rows.map(({ row }) => row.pathname));
  const isOwn = (pathname: string) =>
    ownPathnames.has(pathname) || (prefix !== undefined && pathname.startsWith(prefix));

  // 파일을 다 지운 뒤에 행을 지운다. 도중에 멈추면 같은 작가로 다시 지울 수 있다.
  let stored = await storedPathnames();
  const pathnames = stored.filter(isOwn);
  let rounds = 0;
  while (stored.some(isOwn) && rounds < DELETE_ROUNDS) {
    rounds += 1;
    // biome-ignore lint/performance/noAwaitInLoops: 지운 결과를 보고 다시 지운다
    const failed = await deletePathnames(stored.filter(isOwn));
    stored = await storedPathnames();
    note(
      `파일 지우기 ${rounds}번째`,
      `실패로 답한 것 ${failed}개, 지운 뒤 목록에 남은 것 ${stored.filter(isOwn).length}개`,
    );
  }
  if (stored.some(isOwn)) {
    check("정리", false, "지우지 못한 파일이 있어 행을 남겼다");
    return;
  }
  for (const componentId of new Set(rows.map((row) => row.componentId))) {
    for (const batch of batchesOf(rows.filter((row) => row.componentId === componentId))) {
      const toDelete = batch.map(({ row, tableName }) => ({ id: row._id, tableName }));
      // biome-ignore lint/performance/noAwaitInLoops: 많은 행을 지우는 mutation 을 겹치지 않는다
      await admin.mutation(system.deleteDocuments, { toDelete, componentId });
    }
  }
  const left = await rowsOf(userId);
  check(
    "정리",
    left.length === 0,
    `행 ${rows.length}개와 파일 ${pathnames.length}개를 지움. 저장소에 남은 파일 ${stored.length}개`,
  );
}

type Found = Awaited<ReturnType<typeof rowsOf>>;

function batchesOf(rows: Found): Found[] {
  const batches: Found[] = [];
  let batch: Found = [];
  let byteSize = 0;
  for (const found of rows) {
    const size = Buffer.byteLength(JSON.stringify(found.row));
    if (batch.length === DELETE_ROWS || (batch.length > 0 && byteSize + size > DELETE_BYTES)) {
      batches.push(batch);
      batch = [];
      byteSize = 0;
    }
    batch.push(found);
    byteSize += size;
  }
  return batch.length > 0 ? [...batches, batch] : batches;
}

/** 배포 키로 잇는다. 배포가 개발용 저장소를 쓰지 않으면 예외다. */
export async function connect(): Promise<void> {
  admin.setAdminAuth(deployKey());
  const urls = await runInternal(internal.blobStore.signGets, {
    pathnames: ["files/verifylive.png"],
    expiresAt: Date.now() + MINUTE,
  });
  if (new URL(first(urls)).host !== STORE_HOST) {
    throw new Error("배포의 BLOB_READ_WRITE_TOKEN 이 개발용 저장소의 것이 아니다");
  }
}

/** 하나가 멈춰도 나머지가 끝나기를 기다린다. */
export async function together(checks: Promise<void>[]): Promise<void> {
  for (const result of await Promise.allSettled(checks)) {
    if (result.status === "rejected") {
      checkFailed(result.reason);
    }
  }
}

export function checkFailed(error: unknown): void {
  check("확인 도중 멈춤", false, error instanceof Error ? error.message : "알 수 없는 오류");
}
