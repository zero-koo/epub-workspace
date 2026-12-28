// biome-ignore-all lint/correctness/noNodejsModules: 개발자 컴퓨터의 Node 에서 돈다
// biome-ignore-all lint/style/noProcessEnv: 비밀 값은 명령줄에 적지 않고 환경에서만 받는다
/**
 * 개발용 배포에서 가져오기와 내보내기가 끝까지 되는지 확인한다(docs/ARCHITECTURE.md §12.1).
 *
 *   pnpm --filter @epub/worker verify-jobs                `onRequest` 인 묶음을 뺀 모두
 *   pnpm --filter @epub/worker verify-jobs books large    고른 것만. 이름은 `groups` 에 있다
 *   pnpm --filter @epub/worker verify-jobs --clean <id>   도중에 죽은 실행이 남긴 것 지우기. id 는 처음에 출력한 작가의 것이다
 *
 * `large` 의 이미지는 50장이고 `VERIFY_IMAGES=500` 처럼 바꾼다. 한 장이 고급 작업 하나다. Hobby 의 한도는 한 달 2 000번이다.
 * 개발용 배포 키를 환경 변수 `CONVEX_DEPLOY_KEY` 로 준다. `LOCAL_WORKER_URL` 과 `LOCAL_WORKER_SECRET` 을 주면 배포된
 * 작업자 대신 그 작업자에게 맡긴다. 책의 제목, 주소, 토큰은 출력하지 않는다. 만든 것은 끝날 때 지운다.
 */

import { createHash, randomBytes } from "node:crypto";
import process from "node:process";
import { buffer } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { crc32, deflateSync } from "node:zlib";
import { api, internal } from "@epub/backend/convex/_generated/api.js";
import type { Doc, Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { JobId } from "@epub/backend/convex/jobAccess.js";
import {
  admin,
  appRows,
  CONVEX_URL,
  check,
  checkFailed,
  cleanUp,
  connect,
  createAuthor,
  first,
  note,
  rowsOf,
  runInternal,
  signIn,
  slowestSvg,
  storedPathnames,
  system,
  tally,
  together,
} from "@epub/backend/scripts/lib/devDeployment.js";
import { parseEpub, writeEpubZip } from "@epub/epub";
import { checkFixture } from "@epub/epub-validate/testing";
import { comparable, inExportOrder } from "@epub/fixtures/src/comparable.js";
import { png, toEpub } from "@epub/fixtures/src/synthetic.js";
import { READABLE, sanitized, syntheticBook } from "@epub/fixtures/tests/bookFiles.js";
import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const MB = 1_000_000;
/** 작업의 마감(15분)보다 길다. */
const SETTLE_MS = 17 * MINUTE;
const LANES = 3;
const CHAPTERS = 1000;
const LARGE_IMAGES = Number(process.env.VERIFY_IMAGES ?? 50);

interface Author {
  client: ConvexHttpClient;
  userId: Id<"users">;
}

// --- 작업 맡기기

type JobTable = "exports" | "imports";

const localWorker = {
  url: process.env.LOCAL_WORKER_URL ?? "",
  secret: process.env.LOCAL_WORKER_SECRET ?? "",
};

async function rowOf<Table extends JobTable>(table: Table, jobId: JobId): Promise<Doc<Table>> {
  const rows = await appRows(table);
  const row = rows.find(({ _id }) => _id === jobId);
  if (row === undefined) {
    throw new Error("작업의 행이 없다");
  }
  return row;
}

/**
 * 행의 토큰을 바꿔 작업을 넘겨받는다. 배포된 작업자가 이미 잡았어도 그 토큰은 더 듣지 않아 거기서 멈춘다. 끝난 작업이면 예외다.
 * 개발용 작업자가 옛 코드일 때와, 작업자가 죽은 것처럼 굴 때 쓴다.
 */
async function takeOver(table: JobTable, jobId: JobId) {
  const { progress } = await rowOf(table, jobId);
  if (!("deadlineAt" in progress)) {
    throw new Error(`넘겨받기 전에 ${progress.status} 로 끝났다`);
  }
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const { deadlineAt } = progress;
  await setPending(table, jobId, { deadlineAt, tokenHash });
  return { jobId, token, deadlineAt, convexUrl: CONVEX_URL };
}

/** 작업자가 잡을 때까지 본다. */
async function claimed<Table extends JobTable>(table: Table, jobId: JobId): Promise<Doc<Table>> {
  const row = await rowOf(table, jobId);
  return row.progress.status === "pending" ? await claimed(table, jobId) : row;
}

async function setPending(
  table: JobTable,
  jobId: JobId,
  { deadlineAt, tokenHash }: { deadlineAt: number; tokenHash: string },
): Promise<void> {
  await admin.mutation(system.patchDocuments, {
    ...{ table, componentId: null, ids: [jobId] },
    fields: { progress: { status: "pending", deadlineAt, tokenHash } },
  });
}

/** 로컬 작업자를 쓰지 않으면 아무것도 하지 않는다. Convex 가 배포된 작업자를 이미 불렀다. */
async function handOver(kind: "export" | "import", jobId: JobId): Promise<void> {
  if (localWorker.url === "") {
    return;
  }
  const request = await takeOver(`${kind}s`, jobId);
  const { status } = await fetch(`${localWorker.url}/jobs/${kind}`, {
    method: "POST",
    headers: { authorization: `Bearer ${localWorker.secret}` },
    body: JSON.stringify(request),
  });
  if (status !== 202) {
    throw new Error(`로컬 작업자가 ${status} 로 답했다`);
  }
}

async function put(url: string, body: Uint8Array): Promise<void> {
  tally.advancedOperations += 1;
  const { ok, status } = await fetch(url, { method: "PUT", body: body as Uint8Array<ArrayBuffer> });
  if (!ok) {
    throw new Error(`올리기가 ${status} 로 거절됐다`);
  }
}

/** 배포 전체의 초당 쓰기 한도에 걸린 호출은 아무것도 쓰지 않았다. 쉬었다가 다시 부르고 걸린 것을 알린다. */
async function untilWritable<Value>(call: () => Promise<Value>, attempts = 8): Promise<Value> {
  try {
    return await call();
  } catch (error) {
    if (attempts === 1 || !(error instanceof Error && error.message.includes("Too many writes"))) {
      throw error;
    }
    note("쓰기 한도", "4 MiB/초에 걸려 다시 부른다");
    await sleep(SECOND);
    return await untilWritable(call, attempts - 1);
  }
}

async function uploadSource({ client }: Author, epub: Uint8Array): Promise<Id<"imports">> {
  const { importId, uploadUrl } = await client.action(api.imports.requestUpload, {
    byteSize: epub.length,
    requestKey: randomBytes(16).toString("hex"),
  });
  await put(uploadUrl ?? "", epub);
  return importId;
}

async function beginImport({ client }: Author, importId: Id<"imports">): Promise<void> {
  await untilWritable(async () => await client.action(api.imports.begin, { importId }));
  await handOver("import", importId);
}

const RUNNING: ReadonlySet<string> = new Set([
  "awaiting-upload",
  "packaging",
  "parsing",
  "pending",
  "persisting",
  "validating",
]);

async function settled<View extends { progress: { status: string } }>(
  read: () => Promise<View>,
): Promise<View> {
  const until = Date.now() + SETTLE_MS;
  let view = await read();
  while (RUNNING.has(view.progress.status)) {
    if (Date.now() > until) {
      throw new Error(`마감이 지나도 ${view.progress.status} 다`);
    }
    // biome-ignore lint/performance/noAwaitInLoops: 끝날 때까지 되풀이해 본다
    await sleep(SECOND / 2);
    view = await read();
  }
  return view;
}

const importOf = async ({ client }: Author, importId: Id<"imports">) =>
  await settled(async () => await client.query(api.imports.get, { importId }));

const exportOf = async ({ client }: Author, exportId: Id<"exports">) =>
  await settled(async () => await client.query(api.exports.get, { exportId }));

async function importBook(author: Author, epub: Uint8Array) {
  const importId = await uploadSource(author, epub);
  const startedAt = performance.now();
  await beginImport(author, importId);
  const view = await importOf(author, importId);
  return { ...view, importId, seconds: secondsSince(startedAt) };
}

async function importedProject(author: Author, epub: Uint8Array) {
  const { progress, warnings, seconds } = await importBook(author, epub);
  if (progress.status !== "done") {
    throw new Error(`가져오기가 ${describe(progress)} 로 끝났다`);
  }
  const { projectId } = progress;
  const assets = await assetsIn(projectId);
  tally.advancedOperations += assets.length;
  return { projectId, warnings, seconds };
}

const describe = (progress: { status: string }) =>
  "error" in progress ? `${progress.status} ${progress.error}` : progress.status;

const secondsSince = (startedAt: number) => ((performance.now() - startedAt) / SECOND).toFixed(1);

async function assetsIn(projectId: Id<"projects">): Promise<Doc<"assets">[]> {
  const rows = await appRows("assets");
  return rows.filter((row) => row.projectId === projectId);
}

async function beginExport(
  { client }: Author,
  projectId: Id<"projects">,
  validate = true,
): Promise<Id<"exports">> {
  const options = { includeDrafts: false, validate };
  const exportId = await untilWritable(
    async () => await client.mutation(api.exports.begin, { projectId, options }),
  );
  await handOver("export", exportId);
  return exportId;
}

async function exportBook(author: Author, projectId: Id<"projects">, validate = true) {
  const startedAt = performance.now();
  const exportId = await beginExport(author, projectId, validate);
  const { progress } = await exportOf(author, exportId);
  if (progress.status !== "done") {
    throw new Error(`내보내기가 ${describe(progress)} 로 끝났다`);
  }
  tally.advancedOperations += 1;
  const seconds = secondsSince(startedAt);
  const url = await author.client.action(api.exports.getDownloadUrl, { exportId });
  const epub = new Uint8Array(await (await fetch(url)).arrayBuffer());
  return { epub, validation: progress.validation, seconds };
}

// --- 확인할 것

/** 가져오기는 원본을 읽는 답의 ETag 가 `head()` 의 것과 글자까지 같아야 한다. */
async function checkEtag(author: Author): Promise<void> {
  const importId = await uploadSource(author, await syntheticBook("minimal-3.epub"));
  const { fileId } = await rowOf("imports", importId);
  const files = await appRows("files");
  const { pathname } = first(files.filter(({ _id }) => _id === fileId));
  const [head] = await runInternal(internal.blobStore.heads, { pathnames: [pathname] });
  const urls = await runInternal(internal.blobStore.signGets, {
    pathnames: [pathname],
    expiresAt: Date.now() + MINUTE,
  });
  const { headers, body } = await fetch(first(urls));
  await body?.cancel();
  const etag = headers.get("etag");
  check(
    "읽기 답의 ETag 와 head() 의 값",
    etag !== null && etag === head?.etag,
    etag === head?.etag ? "같음" : "다름",
  );
}

/** 책마다 가져오고, 내보내고, 내보낸 파일을 다시 가져와 내보낸다. */
async function checkRoundTrip(
  author: Author,
  name: string,
  read: () => Promise<Uint8Array>,
): Promise<void> {
  const original = await read();
  const { book } = await parseEpub(original);
  const expected = await comparable(inExportOrder(await sanitized(book)));
  const isSame = async (epub: Uint8Array) =>
    isDeepStrictEqual(await comparable(await sanitized((await parseEpub(epub)).book)), expected);

  const imported = await importedProject(author, original);
  const exported = await exportBook(author, imported.projectId);
  // 문제가 있으면 던진다.
  await checkFixture(name, exported.epub);
  const again = await importedProject(author, exported.epub);
  const last = await exportBook(author, again.projectId, false);

  const { status, issues } = exported.validation;
  const results = {
    "Sandbox 의 epubcheck": status === "pass",
    "내보낸 책이 원본과 같음": await isSame(exported.epub),
    "다시 가져올 때 경고 없음": again.warnings.length === 0,
    "다시 가져온 책이 원본과 같음": await isSame(last.epub),
  };
  const failed = Object.entries(results).flatMap(([result, isTrue]) => (isTrue ? [] : [result]));
  check(
    `왕복 ${name}`,
    failed.length === 0,
    failed.length === 0
      ? `가져오기 ${imported.seconds}초, 내보내기 ${exported.seconds}초, 이슈 ${issues.length}개`
      : `아닌 것: ${failed.join(", ")}`,
  );
}

const inLanes = (lane: number) => READABLE.filter((_, at) => at % LANES === lane);

async function checkLane(author: Author, lane: number): Promise<void> {
  for (const [name, read] of inLanes(lane)) {
    // biome-ignore lint/performance/noAwaitInLoops: 작가 한 명이 함께 가져올 수 있는 것은 셋까지다
    await together([checkRoundTrip(author, name, read)]);
  }
}

const bytesOf = (text: string) => new TextEncoder().encode(text);

const REFUSED: readonly (readonly [
  name: string,
  read: () => Promise<Uint8Array>,
  error: string,
])[] = [
  ["DRM", async () => await syntheticBook("edge/drm.epub"), "drm-protected"],
  ["DOCTYPE", async () => await syntheticBook("edge/xxe-opf.epub"), "xml-doctype"],
  ["세로쓰기", async () => await syntheticBook("vertical-writing.epub"), "vertical-writing"],
  [
    "ZIP 폭탄",
    async () => await buffer(writeEpubZip([{ path: "a.xhtml", data: new Uint8Array(20 * MB) }])),
    "zip-too-compressed",
  ],
];

async function checkRefused(author: Author): Promise<void> {
  const tooLarge = await codeThrownBy(
    author.client.action(api.imports.requestUpload, {
      byteSize: 80 * MB + 1,
      requestKey: "too-large",
    }),
  );
  check("80 MB 를 넘는 파일", tooLarge === "file-too-large", tooLarge);
  for (const [name, read, error] of REFUSED) {
    // biome-ignore lint/performance/noAwaitInLoops: 작가 한 명이 함께 가져올 수 있는 것은 셋까지다
    const { progress } = await importBook(author, await read());
    check(name, progress.status === "failed" && progress.error === error, describe(progress));
  }
  await checkNothingLeft(author);
}

async function codeThrownBy(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return "거절되지 않음";
  } catch (error) {
    return error instanceof ConvexError ? String(error.data.code) : "다른 오류";
  }
}

/** 보이는 프로젝트가 없고, 남은 파일은 모두 지울 차례를 기다린다. */
async function checkNothingLeft({ client, userId }: Author): Promise<void> {
  const visible = await client.query(api.projects.list, {});
  const hidden = (await appRows("projects")).filter(({ ownerId }) => ownerId === userId);
  const projects = [
    ...visible,
    ...hidden.filter(({ lifecycle }) => lifecycle.state === "importing"),
  ];
  const files = (await rowsOf(userId)).filter(({ tableName }) => tableName === "files");
  const kept = files.filter(({ row }) => (row.state as Doc<"files">["state"]).kind !== "deleting");
  check(
    "실패한 가져오기가 남긴 것",
    projects.length === 0 && kept.length === 0,
    `프로젝트 ${projects.length}개, 지우지 않을 파일 ${kept.length}개, 지울 파일 ${files.length}개`,
  );
}

const ACTIVE = /<script|\son[a-z]+\s*=|javascript:|<foreignObject|https?:\/\/(?!www\.w3\.org\/)/iu;

async function downloadText(url: string): Promise<string> {
  const response = await fetch(url);
  const body = await response.text();
  if (!(response.ok && body.includes("<svg"))) {
    throw new Error(`SVG 를 읽지 못했다: ${response.status}`);
  }
  return body;
}

async function checkMaliciousSvg(author: Author): Promise<void> {
  for (const [name, expected] of [
    ["edge/malicious-svg.epub", 8],
    ["edge/svg-with-script.epub", 1],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: 결과를 책마다 차례로 적는다
    const { projectId } = await importedProject(author, await syntheticBook(name));
    const svgs = (await assetsIn(projectId)).filter(
      ({ contentType }) => contentType === "image/svg+xml",
    );
    const urls = await author.client.action(api.assets.getUrls, {
      assetIds: svgs.map(({ _id }) => _id),
    });
    const bodies = await Promise.all(urls.map(downloadText));
    const active = bodies.filter((body) => ACTIVE.test(body)).length;
    check(
      `악성 SVG ${name}`,
      bodies.length === expected && active === 0,
      `저장한 SVG ${bodies.length}개, 스크립트나 바깥 주소가 남은 것 ${active}개`,
    );
  }
}

async function checkDuplicate(author: Author): Promise<void> {
  const epub = await largeBook({ chapters: 200, images: 0 });
  const [a, b] = [await uploadSource(author, epub), await uploadSource(author, epub)];
  await Promise.all([beginImport(author, a), beginImport(author, b)]);
  const views = await Promise.all([importOf(author, a), importOf(author, b)]);
  const statuses = views
    .map(({ progress }) => progress.status)
    .toSorted((x, y) => x.localeCompare(y));
  const duplicate = views.find(({ progress }) => progress.status === "duplicate")?.progress;
  const projects = await author.client.query(api.projects.list, {});
  check(
    "같은 파일을 함께 두 번 가져오기",
    isDeepStrictEqual(statuses, ["done", "duplicate"]) &&
      duplicate?.status === "duplicate" &&
      [a, b].includes(duplicate.duplicateOf) &&
      projects.length === 1,
    `${statuses.join(", ")}, 프로젝트 ${projects.length}개`,
  );
}

async function checkSuperseded(author: Author): Promise<void> {
  const { projectId } = await importedProject(
    author,
    await largeBook({ chapters: 200, images: 3 }),
  );
  const older = await beginExport(author, projectId);
  await claimed("exports", older);
  await author.client.mutation(api.chapters.create, { projectId, title: "새 챕터" });
  const newer = await beginExport(author, projectId);
  const [superseded, latest] = await Promise.all([
    exportOf(author, older),
    exportOf(author, newer),
  ]);
  // 밀려난 작업자가 늦게 무엇을 적는지 보려고 기다린다.
  await sleep(20 * SECOND);
  const files = await appRows("files");
  const kept = files.filter(
    (file) =>
      file.projectId === projectId && file.kind === "export-epub" && file.state.kind !== "deleting",
  ).length;
  check(
    "내보내는 중에 고치고 다시 내보내기",
    superseded.progress.status === "superseded" &&
      superseded.progress.supplantedBy === newer &&
      latest.progress.status === "done" &&
      kept === 1,
    `${describe(superseded.progress)}, ${describe(latest.progress)}, 내보낸 EPUB ${kept}개`,
  );
  const same = await beginExport(author, projectId, false);
  const repeated = await author.client.mutation(api.exports.begin, {
    projectId,
    options: { includeDrafts: false, validate: false },
  });
  check(
    "고치지 않고 두 번 누르기",
    same === repeated,
    same === repeated ? "같은 작업" : "다른 작업",
  );
  await exportOf(author, same);
}

/** 작업자가 잡자마자 멈추게 하고 행을 아직 잡히지 않은 것으로 되돌린다. Convex 는 75초 뒤에 부른 것을 잃었다고 보고 다시 부른다. */
async function checkRecalled(author: Author): Promise<void> {
  const importId = await uploadSource(author, await largeBook({ chapters: 200, images: 0 }));
  await untilWritable(async () => await author.client.action(api.imports.begin, { importId }));
  const { progress } = await claimed("imports", importId);
  if (!("tokenHash" in progress)) {
    throw new Error(`되돌리기 전에 ${progress.status} 로 끝났다`);
  }
  const { deadlineAt, tokenHash } = progress;
  await takeOver("imports", importId);
  await sleep(5 * SECOND);
  await setPending("imports", importId, { deadlineAt, tokenHash });
  const startedAt = performance.now();
  const recalled = await importOf(author, importId);
  // 멈추지 않은 첫 작업자가 끝냈다면 몇 초면 된다.
  check(
    "부른 것을 잃으면 다시 부른다",
    recalled.progress.status === "done" && performance.now() - startedAt > MINUTE,
    `${describe(recalled.progress)}, 잃은 뒤 ${secondsSince(startedAt)}초`,
  );
}

/** 작업자가 가져오기를 하다가, 다른 작업자는 내보낸 EPUB 을 올리고 죽은 것처럼 답을 끊는다. */
async function checkAbandoned(author: Author): Promise<void> {
  // 배포된 작업자가 끝내기 전에 넘겨받을 만큼 크다.
  const { projectId } = await importedProject(
    author,
    await largeBook({ chapters: 200, images: 0 }),
  );
  const exportId = await author.client.mutation(api.exports.begin, {
    projectId,
    options: { includeDrafts: false, validate: true },
  });
  const exporting = await takeOver("exports", exportId);
  const importId = await uploadSource(author, await syntheticBook("with-images.epub"));
  await author.client.action(api.imports.begin, { importId });
  const importing = await takeOver("imports", importId);
  const worker = new ConvexHttpClient(CONVEX_URL, { logger: false });
  const { jobId, token } = importing;
  const job = { jobId, token };
  const exportJob = { jobId: exporting.jobId, token: exporting.token };
  await worker.mutation(api.jobs.claim, exportJob);
  const epub = await syntheticBook("minimal-3.epub");
  const upload = await worker.action(api.exportJob.requestUpload, {
    ...exportJob,
    byteSize: epub.length,
  });
  if (upload.ended) {
    throw new Error("내보낸 EPUB 의 주소를 받지 못했다");
  }
  await put(upload.value.uploadUrl, epub);
  await worker.mutation(api.jobs.claim, job);
  const sha256 = createHash("sha256").update("abandoned").digest("hex");
  await worker.mutation(api.importJob.recordHash, { ...job, sha256 });
  await worker.mutation(api.importJob.createProject, {
    ...job,
    ...{ title: "확인", language: "ko" },
    metadata: { subjects: [], contributors: [] },
  });
  const image = png(1, 2, 3);
  const uploads = await worker.action(api.importJob.requestAssetUploads, {
    ...job,
    uploads: Array.from({ length: 2 }, () => ({
      ...{ kind: "image" as const, contentType: "image/png", byteSize: image.length },
    })),
  });
  const [registered, unregistered] = (uploads.ended ? [] : uploads.value).flatMap((answer) =>
    "error" in answer ? [] : [answer],
  );
  if (registered === undefined || unregistered === undefined) {
    throw new Error("올리기 주소를 받지 못했다");
  }
  await put(registered.uploadUrl, image);
  await put(unregistered.uploadUrl, image);
  await worker.action(api.importJob.registerAssets, { ...job, fileIds: [registered.fileId] });
  const doc = JSON.stringify({ type: "doc", content: [{ type: "paragraph" }] });
  await worker.mutation(api.importJob.writeChapters, {
    ...job,
    first: 0,
    chapters: [{ title: "확인", doc }],
  });

  const [imported, exported] = await Promise.all([
    importOf(author, importId),
    exportOf(author, exportId),
  ]);
  for (const [name, { progress }] of [
    ["가져오다 죽은 작업자", imported],
    ["내보내다 죽은 작업자", exported],
  ] as const) {
    check(
      name,
      progress.status === "failed" && progress.error === "deadline-exceeded",
      describe(progress),
    );
  }
  const visible = await author.client.query(api.projects.list, {});
  check(
    "만들다 만 프로젝트는 보이지 않는다",
    visible.length === 1,
    `보이는 것 ${visible.length}개`,
  );

  await checkSweep(author, projectId);
}

/**
 * 죽은 작업이 남긴 것을 정리가 모두 지우는지 본다. 정리는 올리기 주소가 죽고 1시간 뒤에 파일을, 하루에 한 번 프로젝트를
 * 지운다. 행의 시각을 앞당기고 그 정리를 직접 부른다. 정리는 배포 전체에서 때가 된 것을 지운다.
 */
async function checkSweep({ userId }: Author, projectId: Id<"projects">): Promise<void> {
  const leftFiles = async () =>
    (await appRows("files")).filter(
      (file) =>
        file.ownerId === userId && !(file.projectId === projectId && file.state.kind === "stored"),
    );
  const leftProjects = async () =>
    (await appRows("projects")).filter(
      ({ _id, ownerId }) => ownerId === userId && _id !== projectId,
    );
  const patchFile = async (fileId: Id<"files">, fields: Partial<Doc<"files">>) =>
    await admin.mutation(system.patchDocuments, {
      ...{ table: "files", componentId: null, ids: [fileId] },
      fields,
    });

  const files = await leftFiles();
  const projects = await leftProjects();
  const reserved = files.filter(({ state }) => state.kind === "reserved");
  await Promise.all(
    reserved.map(({ _id }) => patchFile(_id, { uploadExpiresAt: Date.now() - 2 * HOUR })),
  );
  await runInternal(internal.cleanup.abandoned.run, {});
  await Promise.all(
    (await leftFiles()).map(({ _id, state }) =>
      state.kind === "deleting"
        ? patchFile(_id, { state: { ...state, nextAttemptAt: Date.now() } })
        : undefined,
    ),
  );
  await runInternal(internal.cleanup.files.run, {});
  await untilEmpty(leftFiles);
  await runInternal(internal.cleanup.purge.run, {});
  await untilEmpty(leftProjects);

  const kinds = files.map(({ kind }) => kind).toSorted((x, y) => x.localeCompare(y));
  const inBlob = new Set(await storedPathnames());
  const kept = files.filter(({ pathname }) => inBlob.has(pathname));
  const rows = [...(await leftFiles()), ...(await leftProjects())];
  check(
    "죽은 작업이 남긴 파일과 프로젝트를 정리가 지운다",
    isDeepStrictEqual(kinds, ["export-epub", "image", "image", "source-epub"]) &&
      projects.length === 1 &&
      kept.length === 0 &&
      rows.length === 0,
    `지울 것 ${kinds.join(", ")} 와 프로젝트 ${projects.length}개, 저장소에 남은 파일 ${kept.length}개, 남은 행 ${rows.length}개`,
  );
}

async function untilEmpty(rows: () => Promise<unknown[]>, attempts = 30): Promise<void> {
  if (attempts > 0 && (await rows()).length > 0) {
    await sleep(2 * SECOND);
    await untilEmpty(rows, attempts - 1);
  }
}

interface LargeBook {
  chapters: number;
  images: number;
  imageBytes?: number;
  slowSvgs?: number;
}

/** 챕터의 본문은 JSON 으로 약 25 KB 다. */
async function largeBook({ chapters, images, imageBytes = 100_000, slowSvgs = 0 }: LargeBook) {
  const sentence = "검은 별이 바다 위로 천천히 떠올랐고 그는 말없이 돌아섰다. ".repeat(4);
  const names = [
    ...Array.from({ length: images }, (_, at) => `i${at}.png`),
    ...Array.from({ length: slowSvgs }, (_, at) => `s${at}.svg`),
  ];
  const pageOf = (at: number) => {
    const image = names[at] === undefined ? "" : `<p><img src="${names[at]}" alt="그림"/></p>`;
    const body = Array.from({ length: 65 }, (_, line) => `<p>${at}.${line} ${sentence}</p>`);
    return `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${at}</title></head><body>${image}${body.join("")}</body></html>`;
  };
  const pages = Array.from({ length: chapters }, (_, at) => [`c${at}.xhtml`, pageOf(at)] as const);
  const files = names.map((name) =>
    name.endsWith(".svg")
      ? ([name, "image/svg+xml", bytesOf(slowestSvg())] as const)
      : ([name, "image/png", noisyPng(imageBytes)] as const),
  );
  const item = (name: string, type: string) =>
    `<item id="${name}" href="${name}" media-type="${type}"/>`;
  return await toEpub({
    name: "",
    files: () => ({
      "META-INF/container.xml": `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
      "book.opf": `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>확인</dc:title><dc:language>ko</dc:language></metadata><manifest>${pages.map(([name]) => item(name, "application/xhtml+xml")).join("")}${files.map(([name, type]) => item(name, type)).join("")}</manifest><spine>${pages.map(([name]) => `<itemref idref="${name}"/>`).join("")}</spine></package>`,
      ...Object.fromEntries(pages),
      ...Object.fromEntries(files.map(([name, , data]) => [name, data])),
    }),
  });
}

/** 무작위 화소라 압축되지 않는 회색 PNG. */
function noisyPng(byteSize: number): Uint8Array {
  const side = Math.floor(Math.sqrt(byteSize));
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const pixels = randomBytes((side + 1) * side);
  for (let row = 0; row < side; row++) {
    pixels[row * (side + 1)] = 0;
  }
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, checksum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, checksum]);
  };
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels, { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** 시간과 메모리는 작업자의 로그에서 읽는다. 여기서는 작가가 기다린 시간을 적는다. */
async function checkLarge(author: Author): Promise<void> {
  const images = LARGE_IMAGES;
  const epub = await largeBook({ chapters: CHAPTERS, images });
  const { projectId, seconds, warnings } = await importedProject(author, epub);
  const chapters = await author.client.query(api.chapters.list, { projectId });
  const assets = (await assetsIn(projectId)).filter(({ kind }) => kind === "image");
  check(
    `${CHAPTERS}챕터, 이미지 ${images}장 가져오기`,
    chapters.length === CHAPTERS && assets.length === images && warnings.length === 0,
    `${(epub.length / MB).toFixed(0)} MB, ${seconds}초, 챕터 ${chapters.length}개, 이미지 ${assets.length}장`,
  );
  const exported = await exportBook(author, projectId);
  check(
    `${CHAPTERS}챕터, 이미지 ${images}장 내보내기`,
    exported.validation.status === "pass",
    `${(exported.epub.length / MB).toFixed(0)} MB, ${exported.seconds}초, 검증 ${exported.validation.status}`,
  );
}

/** 상한에 가까운 책 하나를 가져온다. 가장 오래 걸리는 SVG 둘이 들었다. */
async function checkHeavy(author: Author): Promise<void> {
  const epub = await largeBook({
    ...{ chapters: CHAPTERS, images: 5, imageBytes: 9 * MB, slowSvgs: 2 },
  });
  const { progress, seconds, warnings } = await importBook(author, epub);
  check(
    "상한에 가까운 책 가져오기",
    progress.status === "done",
    `${(epub.length / MB).toFixed(0)} MB, ${describe(progress)}, ${seconds}초, 경고 ${warnings.length}건`,
  );
}

type Check = (author: Author) => Promise<void>;
interface Group {
  checks: Check[];
  /** 오래 걸리거나 고급 작업을 많이 써서 이름을 적어야 돈다. */
  onRequest?: true;
}

/** 묶음마다 작가를 새로 만든다. 한 묶음 안의 확인은 함께 돈다. */
const groups: Record<string, Group> = {
  etag: { checks: [checkEtag] },
  books: {
    checks: Array.from(
      { length: LANES },
      (_, lane) => async (author) => await checkLane(author, lane),
    ),
  },
  safety: { checks: [checkRefused, checkMaliciousSvg] },
  repeats: { checks: [checkDuplicate, checkSuperseded, checkRecalled] },
  abandoned: { checks: [checkAbandoned], onRequest: true },
  large: { checks: [checkLarge], onRequest: true },
  heavy: { checks: [checkHeavy], onRequest: true },
};

async function withAuthor(run: Check): Promise<void> {
  const userId = await createAuthor();
  note("확인용 작가", userId);
  const author = { userId, client: new ConvexHttpClient(CONVEX_URL, { logger: false }) };
  const renewal = setInterval(() => {
    signIn(author.client, userId).catch(checkFailed);
  }, 10 * MINUTE);
  try {
    await signIn(author.client, userId);
    await run(author);
  } catch (error) {
    checkFailed(error);
  } finally {
    clearInterval(renewal);
    await cleanUp(userId);
  }
}

async function main(): Promise<void> {
  await connect();
  const [, , ...names] = process.argv;
  if (names[0] === "--clean") {
    await cleanUp(names[1] ?? "");
    return;
  }
  if (!Number.isInteger(LARGE_IMAGES)) {
    throw new Error("VERIFY_IMAGES 는 정수다");
  }
  const unknown = names.filter((name) => !Object.hasOwn(groups, name));
  if (unknown.length > 0) {
    throw new Error(
      `없는 이름: ${unknown.join(", ")}. ${Object.keys(groups).join(", ")} 가운데 고른다`,
    );
  }
  for (const [name, { checks, onRequest }] of Object.entries(groups)) {
    if (names.length === 0 ? !onRequest : names.includes(name)) {
      // biome-ignore lint/performance/noAwaitInLoops: 묶음끼리 작업자의 시간을 나눠 쓰지 않는다
      await together(checks.map(withAuthor));
    }
  }
  note("고급 작업", `약 ${tally.advancedOperations}번`);
}

await main();
process.exitCode = tally.failures === 0 ? 0 : 1;
