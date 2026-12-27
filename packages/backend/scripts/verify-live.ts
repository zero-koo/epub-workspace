// biome-ignore-all lint/correctness/noNodejsModules: 개발자 컴퓨터의 Node 에서 돈다
// biome-ignore-all lint/suspicious/noConsole: 결과를 터미널에 적는 것이 하는 일이다
/**
 * 개발용 배포와 개발용 저장소가 설계대로 움직이는지 확인한다(ADR-0020, docs/ARCHITECTURE.md §12.1).
 *
 *   node scripts/verify-live.ts                 모두
 *   node scripts/verify-live.ts links saving    고른 것만. 이름은 `groups` 에 있다
 *   node scripts/verify-live.ts --clean <id>    도중에 죽은 실행이 남긴 것 지우기. id 는 처음에 출력한 작가의 것이다
 *
 * 개발용 배포 키를 환경 변수 `CONVEX_DEPLOY_KEY` 로 준다. 모두 돌리면 고급 작업을 80번쯤 쓴다. Hobby 의 한도는 계정
 * 전체에서 한 달 2 000번이다. 만든 것은 끝날 때 지운다. 서로의 파일을 지우므로 둘을 동시에 돌리지 않는다.
 * 주소, 경로, 토큰은 출력하지 않는다. `_system/` 함수는 Convex CLI 와 대시보드가 쓰는 것이라 문서에 없다.
 */

import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createReadStream, openAsBlob } from "node:fs";
import { mkdtemp, open, rm } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { ConvexHttpClient } from "convex/browser";
import {
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  makeFunctionReference,
  type PaginationResult,
} from "convex/server";
import { ConvexError } from "convex/values";
import { api, internal } from "../convex/_generated/api.js";
import type { Id } from "../convex/_generated/dataModel.js";

const DEPLOYMENT = "giant-jackal-479";
const CONVEX_URL = `https://${DEPLOYMENT}.ap-southeast-2.convex.cloud`;
/** 개발용 저장소 `epub-editor-blob-dev`. 배포에 운영 토큰이 들어 있으면 여기서 멈춘다. */
const STORE_HOST = "nwwbmfuleprtrcb1.private.blob.vercel-storage.com";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const MB = 1_000_000;
const DELETE_BATCH = 100;
const DELETE_ROUNDS = 5;
const DAY_SECONDS = 24 * 60 * 60;
const CHAPTERS = 1000;
const IMAGES = 50;
const SVGS = 10;
const NESTED = 248;
const SLOWEST_MARKUP = 198_994;
const TIMING_RUNS = 5;
/** 행 없이 올리는 파일의 앞 글자. 정리할 때 이것으로 찾는다. */
const PREFIX = "files/verifylive";
const SLOW_STEPS = 20;
const MIN_LEFT_SECONDS = 5;
const NO_SPACES = /^\S+$/u;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAcAAAADCAIAAADQoYKSAAAAG0lEQVR4nGM8IafBgAGYGBgYLB5dRxNlxKoWAKXiBBKVoRLgAAAAAElFTkSuQmCC",
  "base64",
);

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

const admin = new ConvexHttpClient(CONVEX_URL, { logger: false }) as AdminClient;
const owner = new ConvexHttpClient(CONVEX_URL, { logger: false });

const runInternal = async <Ref extends AnyFunction>(
  ref: Ref,
  args: FunctionArgs<Ref>,
  componentPath?: string,
) => (await admin.function(ref, componentPath, args)) as FunctionReturnType<Ref>;

let failures = 0;
let advancedOperations = 0;

function note(name: string, detail: string): void {
  console.log(`· ${name}: ${detail}`);
}

function check(name: string, isExpected: boolean, detail: string): void {
  if (!isExpected) {
    failures += 1;
  }
  console.log(`${isExpected ? "✔" : "✖"} ${name}: ${detail}`);
}

// --- Blob

const newPathname = (extension: string) =>
  `${PREFIX}${randomBytes(12).toString("hex")}.${extension}`;

interface PutLimits {
  contentType: FunctionArgs<typeof internal.blobStore.signPuts>["puts"][number]["contentType"];
  maxBytes: number;
  ttl: number;
}

async function signPut(pathname: string, limits: Partial<PutLimits> = {}): Promise<string> {
  const { contentType = "image/png", maxBytes = PNG.length, ttl = 10 * MINUTE } = limits;
  const puts = [{ pathname, contentType, maxBytes, expiresAt: Date.now() + ttl }];
  return first(await runInternal(internal.blobStore.signPuts, { puts }));
}

async function signGet(pathname: string, ttl = 15 * MINUTE): Promise<string> {
  const args = { pathnames: [pathname], expiresAt: Date.now() + ttl };
  return first(await runInternal(internal.blobStore.signGets, args));
}

const headOf = async (pathname: string) =>
  first(await runInternal(internal.blobStore.heads, { pathnames: [pathname] }));

function first<Item>([item]: Item[]): Item {
  if (item === undefined) {
    throw new Error("답이 비었다");
  }
  return item;
}

interface Answer {
  status: number;
  /** Blob 이 준 오류 종류. 메시지에는 경로가 들어갈 수 있어 읽지 않는다. */
  code: string;
}

const isStored = ({ status }: Answer) => status === 200;
const isForbidden = ({ status }: Answer) => status === 403;
const shown = ({ status, code }: Answer) => `${status} ${code}`.trim();

function errorCode(body: string): string {
  try {
    const { error } = JSON.parse(body) as { error?: { code?: string } };
    return error?.code ?? "";
  } catch {
    return "";
  }
}

async function put(url: string, body: BodyInit, headers: HeadersInit = {}): Promise<Answer> {
  advancedOperations += 1;
  // `duplex` 는 Node 가 스트림을 보낼 때 요구하는데 DOM 의 타입에는 없다.
  const init = { method: "PUT", body, headers, duplex: "half" };
  const response = await fetch(url, init);
  return { status: response.status, code: errorCode(await response.text()) };
}

/** 크기를 먼저 알리고 `duration` 동안 고르게 나눠 보낸다. `connectedAt` 은 요청을 보내기 시작한 때다. */
async function putSlowly(
  url: string,
  bytes: Buffer,
  duration: number,
): Promise<Answer & { connectedAt: number }> {
  advancedOperations += 1;
  const upload = request(url, {
    method: "PUT",
    headers: { "content-length": bytes.length },
    agent: false,
  });
  // 답을 먼저 주고 연결을 끊어도 정리까지 가야 한다. 답이 오기 전의 오류는 아래 `once` 가 던진다.
  upload.on("error", () => upload.destroy());
  const answered = once(upload, "response") as Promise<[IncomingMessage]>;
  const send = async () => {
    const [socket] = (await once(upload, "socket")) as [Socket];
    await once(socket, "secureConnect");
    const connectedAt = Date.now();
    const size = Math.ceil(bytes.length / SLOW_STEPS);
    for (let step = 0; step < SLOW_STEPS && !upload.destroyed; step++) {
      upload.write(bytes.subarray(step * size, (step + 1) * size));
      // biome-ignore lint/performance/noAwaitInLoops: 일부러 천천히 보낸다
      await sleep(duration / SLOW_STEPS);
    }
    upload.end();
    return connectedAt;
  };
  const [[response], connectedAt] = await Promise.all([answered, send()]);
  const status = response.statusCode ?? 0;
  return { status, code: errorCode(await text(response)), connectedAt };
}

async function get(url: string, headers: HeadersInit = {}): Promise<Answer> {
  const response = await fetch(url, { headers });
  return { status: response.status, code: errorCode(await response.text()) };
}

function withParam(url: string, name: string, value: string): string {
  const changed = new URL(url);
  if (!changed.searchParams.has(name)) {
    throw new Error(`주소에 ${name} 이 없다`);
  }
  changed.searchParams.set(name, value);
  return changed.href;
}

/** 서명의 첫 글자를 바꾼다. 마지막 글자는 base64 에서 버려지는 비트만 바뀔 수 있다. */
function withBrokenSignature(url: string): string {
  const signature = new URL(url).searchParams.get("vercel-blob-signature") ?? "";
  const letter = signature.startsWith("A") ? "B" : "A";
  return withParam(url, "vercel-blob-signature", letter + signature.slice(1));
}

// --- 확인할 것

/** 1 000 000바이트짜리 본문. 글자 수 한도(25만 자) 안에서 한글로 채우고 나머지는 글자로 세지 않는 링크 주소로 맞춘다. */
function largestBody(): string {
  const paragraph = {
    type: "paragraph",
    content: [{ type: "text", text: "가나다라 ".repeat(200) }],
  };
  const content = Array.from({ length: 200 }, () => paragraph);
  const linked = (pad: string) => ({
    type: "paragraph",
    content: [
      {
        type: "text",
        marks: [{ type: "link", attrs: { href: `https://example.com/${pad}` } }],
        text: "링크",
      },
    ],
  });
  const bodyOf = (pad: string) =>
    JSON.stringify({ type: "doc", content: [...content, linked(pad)] });
  return bodyOf("x".repeat(MB - Buffer.byteLength(bodyOf(""))));
}

async function checkSavingLimits(projectId: Id<"projects">): Promise<void> {
  const chapterId = await owner.mutation(api.chapters.create, { projectId, title: "확인" });
  const doc = largestBody();
  await owner.mutation(api.chapters.save, { chapterId, doc, baseVersion: 1 });
  const saved = await owner.query(api.chapters.getBody, { chapterId });
  check(
    "본문 1 000 000바이트",
    Buffer.byteLength(doc) === MB && saved.doc === doc && saved.version === 2,
    `${Buffer.byteLength(saved.doc)}바이트를 다시 읽음`,
  );

  const tooLarge = await codeThrownBy(
    owner.mutation(api.chapters.save, { chapterId, doc: `${doc} `, baseVersion: 2 }),
  );
  check("본문 1 000 001바이트", tooLarge === "body-too-large", tooLarge);

  const documents = Array.from({ length: CHAPTERS - 1 }, (_, index) => ({
    projectId,
    position: (index + 2) * 1024,
    title: `${index + 2}화`,
    isDraft: false,
  }));
  await admin.mutation(system.addDocuments, { table: "chapters", documents });
  const startedAt = performance.now();
  const chapters = await owner.query(api.chapters.list, { projectId });
  const elapsed = performance.now() - startedAt;
  const isOrdered = chapters.every(({ position }, index) => position === (index + 1) * 1024);
  check(
    `챕터 ${CHAPTERS}개 목록`,
    chapters.length === CHAPTERS && isOrdered,
    `${chapters.length}개, ${elapsed.toFixed(0)}ms`,
  );
}

async function codeThrownBy(call: Promise<unknown>): Promise<string> {
  try {
    await call;
    return "거절되지 않음";
  } catch (error) {
    return error instanceof ConvexError ? String(error.data.code) : "다른 오류";
  }
}

async function uploadAssets(
  projectId: Id<"projects">,
  images: Buffer<ArrayBuffer>[],
  contentType = "image/png",
) {
  const reserved = await owner.action(api.assets.requestUploads, {
    projectId,
    uploads: images.map((bytes) => ({
      kind: "image" as const,
      contentType,
      byteSize: bytes.length,
    })),
  });
  // 하나가 실패해도 나머지가 끝나기를 기다린다. 정리한 뒤에 올라온 파일은 아무도 지우지 않는다.
  const answers = await Promise.allSettled(
    images.map(async (bytes, index) => await put(reserved[index]?.uploadUrl ?? "", bytes)),
  );
  const failed = answers.flatMap((answer) => {
    if (answer.status === "rejected") {
      return ["답 없음"];
    }
    return isStored(answer.value) ? [] : [shown(answer.value)];
  });
  if (failed.length > 0) {
    throw new Error(
      `이미지 ${failed.length}개를 올리지 못했다: ${[...new Set(failed)].join(", ")}`,
    );
  }
  const fileIds = reserved.map(({ fileId }) => fileId);
  return await owner.action(api.assets.register, { projectId, fileIds });
}

/** 편집기가 쓰는 공개 함수로 올리고 등록한 뒤, 주소를 받는 시간을 잰다. 다른 확인과 겹치지 않게 먼저 돈다. */
async function checkImages(projectId: Id<"projects">): Promise<void> {
  const notImage = Buffer.from("<!doctype html><script>alert(1)</script>");
  const images = Array.from({ length: IMAGES }, () => PNG);
  const registered = await uploadAssets(projectId, images);
  const assetIds = registered.flatMap((result) => ("assetId" in result ? [result.assetId] : []));
  check(
    `이미지 ${IMAGES}개를 한 번에 예약하고 등록하기`,
    assetIds.length === IMAGES,
    `${assetIds.length}개`,
  );
  const mixed = await uploadAssets(projectId, [notImage, PNG]);
  const [mismatch, accepted] = mixed.map((result) => ("error" in result ? result.error : "등록됨"));
  check(
    "PNG 라고 신고한 HTML 과 PNG 를 함께 등록",
    mismatch === "file-type-mismatch" && accepted === "등록됨",
    `HTML ${mismatch}, PNG ${accepted}`,
  );

  const urls = await owner.action(api.assets.getUrls, { assetIds });
  const answers = await Promise.all(urls.map(async (url) => await get(url)));
  check(
    `이미지 ${IMAGES}개 읽기`,
    answers.filter(isStored).length === IMAGES,
    `${answers.filter(isStored).length}개`,
  );

  await reportTime("로그인 확인 쿼리", async () => await owner.query(api.users.me, {}));
  await reportTime(
    "이미지 1개의 주소",
    async () => await owner.action(api.assets.getUrls, { assetIds: assetIds.slice(0, 1) }),
  );
  await reportTime(
    `이미지 ${IMAGES}개의 주소`,
    async () => await owner.action(api.assets.getUrls, { assetIds }),
  );
}

const svg = (body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`);

/** 등록이 배포된 작업자에게 정화를 맡긴다. 개발용 작업자가 먼저 배포되어 있어야 한다. */
async function checkSvgs(projectId: Id<"projects">): Promise<void> {
  const malicious = svg('<script>alert(1)</script><path d="M0 0h1" onclick="alert(2)"/>');
  const [clean, broken] = await uploadAssets(
    projectId,
    [malicious, Buffer.from("<html/>")],
    "image/svg+xml",
  );
  const assetIds = clean !== undefined && "assetId" in clean ? [clean.assetId] : [];
  const [url = ""] = await owner.action(api.assets.getUrls, { assetIds });
  const body = url === "" ? "" : await (await fetch(url)).text();
  check(
    "스크립트가 든 SVG 는 정화본만 에셋이 된다",
    body.includes('d="M0 0h1"') && !(body.includes("alert") || body.includes("script")),
    `${body.length}바이트`,
  );
  const reason = broken !== undefined && "error" in broken ? broken.error : "거절되지 않음";
  check("SVG 라고 신고한 HTML", reason === "svg-rejected", reason);

  const startedAt = performance.now();
  const many = await uploadAssets(
    projectId,
    Array.from({ length: SVGS }, () => malicious),
    "image/svg+xml",
  );
  const done = many.filter((result) => "assetId" in result).length;
  const seconds = ((performance.now() - startedAt) / SECOND).toFixed(1);
  check(`SVG ${SVGS}개를 한 번에 올리고 등록하기`, done === SVGS, `${done}개, ${seconds}초`);

  // §11.1 의 최악의 입력.
  const slowest = svg(
    `${"<g>".repeat(NESTED)}${"<g/>t".repeat(SLOWEST_MARKUP)}${"</g>".repeat(NESTED)}`,
  );
  const slowStartedAt = performance.now();
  const [slow] = await uploadAssets(projectId, [slowest], "image/svg+xml");
  const slowSeconds = ((performance.now() - slowStartedAt) / SECOND).toFixed(1);
  check(
    "가장 오래 걸리는 SVG",
    slow !== undefined && "assetId" in slow,
    `${slow !== undefined && "error" in slow ? slow.error : "등록됨"}, ${slowSeconds}초`,
  );
}

async function reportTime(name: string, call: () => Promise<unknown>): Promise<void> {
  const times: number[] = [];
  for (let run = 0; run < TIMING_RUNS; run++) {
    const startedAt = performance.now();
    // biome-ignore lint/performance/noAwaitInLoops: 겹쳐 부르면 서로의 시간을 늘린다
    await call();
    times.push(performance.now() - startedAt);
  }
  times.sort((a, b) => a - b);
  const [fastest, median, slowest] = [0, Math.floor(TIMING_RUNS / 2), TIMING_RUNS - 1].map(
    (index) => times[index]?.toFixed(0),
  );
  note(name, `중앙값 ${median}ms (${fastest}~${slowest}ms, ${TIMING_RUNS}번)`);
}

async function checkLargeFile(directory: string, megabytes: number): Promise<void> {
  const path = join(directory, `${megabytes}.epub`);
  const file = await open(path, "wx");
  for (let written = 0; written < megabytes; written++) {
    // biome-ignore lint/performance/noAwaitInLoops: 파일에 차례로 이어 쓴다
    await file.write(randomBytes(MB));
  }
  await file.close();

  const pathname = newPathname("epub");
  const contentType = "application/epub+zip";
  const maxBytes = megabytes * MB;
  const uploadUrl = await signPut(pathname, { contentType, maxBytes });
  const startedAt = performance.now();
  const answer = await put(uploadUrl, await openAsBlob(path));
  const seconds = ((performance.now() - startedAt) / SECOND).toFixed(0);

  const response = await fetch(await signGet(pathname));
  const downloaded = createHash("sha256");
  for await (const chunk of response.body ?? []) {
    downloaded.update(chunk);
  }
  const original = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    original.update(chunk);
  }
  check(
    `${megabytes} MB 를 단일 PUT 으로 올리고 받기`,
    isStored(answer) && downloaded.digest("hex") === original.digest("hex"),
    `올리기 ${shown(answer)} (${seconds}초), 받기 ${response.status}, sha256 비교`,
  );
}

/** 올리기가 거절되고 파일도 생기지 않았는지 본다. */
async function checkRejectedPut(
  name: string,
  upload: (pathname: string) => Promise<Answer>,
): Promise<void> {
  const pathname = newPathname("png");
  const answer = await upload(pathname);
  const isAbsent = (await headOf(pathname)) === null;
  check(
    name,
    isForbidden(answer) && isAbsent,
    `${shown(answer)}, 파일 ${isAbsent ? "없음" : "있음"}`,
  );
}

function rejectedPuts(): Promise<void>[] {
  const oneMore = Buffer.concat([PNG, Buffer.from([0])]);
  return [
    checkRejectedPut("만료된 올리기 주소", async (pathname) => {
      const url = await signPut(pathname, { ttl: 5 * SECOND });
      await sleep(6 * SECOND);
      return await put(url, PNG);
    }),
    checkRejectedPut(
      "경로를 바꾼 올리기 주소",
      async (pathname) =>
        await put(withParam(await signPut(newPathname("png")), "pathname", pathname), PNG),
    ),
    checkRejectedPut(
      "서명을 바꾼 올리기 주소",
      async (pathname) => await put(withBrokenSignature(await signPut(pathname)), PNG),
    ),
    checkRejectedPut("크기 상한을 바꾼 올리기 주소", async (pathname) => {
      const url = await signPut(pathname);
      const changed = withParam(url, "vercel-blob-maximum-size-in-bytes", String(oneMore.length));
      return await put(changed, oneMore);
    }),
    checkRejectedPut(
      "신고보다 1바이트 큰 파일",
      async (pathname) => await put(await signPut(pathname), oneMore),
    ),
    checkRejectedPut(
      "크기를 알리지 않고 신고보다 크게 보낸 파일",
      async (pathname) => await put(await signPut(pathname), new Blob([oneMore]).stream()),
    ),
    checkRejectedPut(
      "x-content-type 으로 다른 형식을 말한 파일",
      async (pathname) =>
        await put(await signPut(pathname), PNG, { "x-content-type": "text/html" }),
    ),
  ];
}

/** Blob 은 형식을 경로의 확장자로 정하고 `content-type` 헤더를 보지 않는다. */
async function checkContentType(): Promise<void> {
  const pathname = newPathname("png");
  const answer = await put(await signPut(pathname), PNG, { "content-type": "text/html" });
  const response = await fetch(await signGet(pathname));
  const contentType = response.headers.get("content-type") ?? "없음";
  check(
    "content-type 으로 다른 형식을 말해도 확장자의 형식으로 남기",
    isStored(answer) && contentType === "image/png",
    `${shown(answer)}, ${contentType}`,
  );
}

async function checkOverwrite(): Promise<void> {
  const pathname = newPathname("png");
  const url = await signPut(pathname);
  const created = await put(url, PNG);
  const before = await headOf(pathname);
  const other = Buffer.from(PNG).fill(0, 60);
  const again = await put(url, other);
  const forced = await put(url, other, { "x-allow-overwrite": "1" });
  const fresh = await put(await signPut(pathname), other);
  const after = await headOf(pathname);
  check(
    "이미 있는 경로에 다시 올리기",
    isStored(created) &&
      [again, forced, fresh].every(({ status }) => status === 400) &&
      before?.etag === after?.etag,
    `같은 주소 ${shown(again)}, 덮어쓰기 헤더 ${shown(forced)}, 새 주소 ${shown(fresh)}`,
  );
}

/** `content-disposition` 에 경로에서 나온 파일 이름이 들어 있다. */
const FILENAME = /; filename=.*/u;
const HEADERS = [
  "content-type",
  "x-content-type-options",
  "content-security-policy",
  "access-control-allow-origin",
  "cross-origin-resource-policy",
  "content-disposition",
  "cache-control",
];

async function checkReading(): Promise<void> {
  const pathname = newPathname("png");
  const other = newPathname("png");
  const uploads = [await put(await signPut(pathname), PNG), await put(await signPut(other), PNG)];

  const ttl = 8 * SECOND;
  const shortUrl = await signGet(pathname, ttl);
  const inTime = await get(shortUrl);
  await sleep(ttl);
  const expired = await get(shortUrl);
  check(
    "만료된 읽기 주소",
    isStored(inTime) && isForbidden(expired),
    `만료 전 ${shown(inTime)}, 만료 뒤 ${shown(expired)}`,
  );

  const url = await signGet(pathname);
  const moved = new URL(url);
  moved.pathname = `/${other}`;
  const unsigned = new URL(url);
  unsigned.search = "";
  const answers = await Promise.all([
    get(moved.href),
    get(withBrokenSignature(url)),
    get(unsigned.href),
  ]);
  const [path, signature, none] = answers.map(shown);
  check(
    "경로나 서명을 바꾼 읽기 주소",
    uploads.every(isStored) && answers.every(isForbidden),
    `경로 ${path}, 서명 ${signature}, 서명 없음 ${none}`,
  );
}

async function reportHeaders(
  extension: string,
  contentType: PutLimits["contentType"],
): Promise<void> {
  const pathname = newPathname(extension);
  const uploaded = await put(await signPut(pathname, { contentType }), PNG);
  // `sandbox` iframe 의 출처는 `null` 이다.
  const { headers, status } = await fetch(await signGet(pathname), { headers: { origin: "null" } });
  for (const name of HEADERS) {
    note(`${extension} ${name}`, headers.get(name)?.replace(FILENAME, "") ?? "없음");
  }
  check(
    `${extension} 응답 헤더`,
    isStored(uploaded) &&
      status === 200 &&
      headers.get("content-type") === contentType &&
      headers.get("x-content-type-options") === "nosniff" &&
      headers.get("content-security-policy")?.includes("default-src 'none'") === true &&
      headers.get("access-control-allow-origin") === "*",
    "형식, nosniff, CSP, ACAO",
  );
}

interface SlowUpload {
  megabytes: number;
  duration: number;
  ttl: number;
}

/** 만료 전에 시작했어도 끝나는 때가 만료 뒤면 거절되는지 본다. 회선이 막히면 시작이 늦어져 큰 파일과 함께 돌리지 않는다. */
async function checkSlowUpload({ megabytes, duration, ttl }: SlowUpload): Promise<void> {
  const pathname = newPathname("epub");
  const limits = { contentType: "application/epub+zip" as const, maxBytes: megabytes * MB, ttl };
  const expiresAt = Date.now() + ttl;
  const url = await signPut(pathname, limits);
  const answer = await putSlowly(url, randomBytes(megabytes * MB), duration);
  const answeredAt = Date.now();
  const isAbsent = (await headOf(pathname)) === null;
  const isOnTime = duration < ttl;
  const left = (expiresAt - answer.connectedAt) / SECOND;
  check(
    `${megabytes} MB 를 ${duration / SECOND}초 동안 올리기, 만료 ${ttl / SECOND}초`,
    left > MIN_LEFT_SECONDS &&
      (isOnTime ? isStored(answer) && !isAbsent : isForbidden(answer) && isAbsent),
    `${shown(answer)}, 파일 ${isAbsent ? "없음" : "있음"}, 만료 ${left.toFixed(1)}초 전에 시작해 ${((answeredAt - expiresAt) / SECOND).toFixed(1)}초 뒤에 답을 받음`,
  );
}

// --- 작가와 정리

type Row = Record<string, unknown> & { _id: string };

const system = {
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
  deleteDocuments: makeFunctionReference<
    "mutation",
    { toDelete: { id: string; tableName: string }[]; componentId: string | null },
    unknown
  >("_system/frontend/deleteDocuments"),
};

async function createAuthor(): Promise<Id<"users">> {
  const method = { name: "google" as const, profile: { id: "verify-live", emailVerified: false } };
  return await runInternal(internal.users.create, { method });
}

async function signIn(userId: Id<"users">): Promise<void> {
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
  owner.setAuth(accessToken);
}

/** 확인용 작가와 이어진 행. 다른 사람이 만든 행은 남긴다. */
async function rowsOf(userId: string) {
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

async function storedPathnames(): Promise<string[]> {
  const pathnames: string[] = [];
  let cursor: string | null = null;
  do {
    advancedOperations += 1;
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

async function cleanUp(userId: string): Promise<void> {
  const rows = await rowsOf(userId);
  // Google 로 로그인한 적이 있으면 진짜 작가다. 확인용 작가는 그 길을 거치지 않는다.
  if (
    !rows.some(({ row, tableName }) => tableName === "users" && row._id === userId) ||
    rows.some(({ tableName }) => tableName === "accounts")
  ) {
    throw new Error("확인용 작가의 id 가 아니다");
  }
  const ownPathnames = new Set(rows.map(({ row }) => row.pathname));
  const isOwn = (pathname: string) => pathname.startsWith(PREFIX) || ownPathnames.has(pathname);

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
    const toDelete = rows
      .filter((row) => row.componentId === componentId)
      .map(({ row, tableName }) => ({ id: row._id, tableName }));
    // biome-ignore lint/performance/noAwaitInLoops: 많은 행을 지우는 mutation 을 겹치지 않는다
    await admin.mutation(system.deleteDocuments, { toDelete, componentId });
  }
  const left = await rowsOf(userId);
  check(
    "정리",
    left.length === 0,
    `행 ${rows.length}개와 파일 ${pathnames.length}개를 지움. 저장소에 남은 파일 ${stored.length}개`,
  );
}

async function main(): Promise<void> {
  admin.setAdminAuth(deployKey());
  if (new URL(await signGet("files/verifylive.png")).host !== STORE_HOST) {
    throw new Error("배포의 BLOB_READ_WRITE_TOKEN 이 개발용 저장소의 것이 아니다");
  }

  const [, , ...names] = process.argv;
  if (names[0] === "--clean") {
    await cleanUp(names[1] ?? "");
    return;
  }
  const unknown = names.filter((name) => !Object.hasOwn(groups, name));
  if (unknown.length > 0) {
    throw new Error(
      `없는 이름: ${unknown.join(", ")}. ${Object.keys(groups).join(", ")} 가운데 고른다`,
    );
  }

  const userId = await createAuthor();
  note("확인용 작가", userId);
  try {
    await signIn(userId);
    const projectId = await owner.mutation(api.projects.create, { title: "확인", language: "ko" });
    for (const [name, run] of Object.entries(groups)) {
      if (names.length === 0 || names.includes(name)) {
        // biome-ignore lint/performance/noAwaitInLoops: 묶음끼리 회선과 시간을 나눠 쓰지 않는다
        await together(run(projectId));
      }
    }
  } catch (error) {
    checkFailed(error);
  } finally {
    await cleanUp(userId);
    note("고급 작업", `많아야 ${advancedOperations}번`);
  }
}

/** 하나가 멈춰도 나머지가 끝나기를 기다린다. */
async function together(checks: Promise<void>[]): Promise<void> {
  for (const result of await Promise.allSettled(checks)) {
    if (result.status === "rejected") {
      checkFailed(result.reason);
    }
  }
}

function checkFailed(error: unknown): void {
  check("확인 도중 멈춤", false, error instanceof Error ? error.message : "알 수 없는 오류");
}

/** 적은 순서대로 하나씩 돈다. 한 묶음 안의 확인은 함께 돈다. */
const groups: Record<string, (projectId: Id<"projects">) => Promise<void>[]> = {
  images: (projectId) => [checkImages(projectId)],
  svg: (projectId) => [checkSvgs(projectId)],
  saving: (projectId) => [checkSavingLimits(projectId)],
  links: () => [
    ...rejectedPuts(),
    checkContentType(),
    checkOverwrite(),
    checkReading(),
    reportHeaders("png", "image/png"),
    reportHeaders("woff2", "font/woff2"),
    reportHeaders("svg", "image/svg+xml"),
    reportHeaders("epub", "application/epub+zip"),
    checkSlowUpload({ megabytes: 1, duration: 20 * SECOND, ttl: 10 * SECOND }),
    checkSlowUpload({ megabytes: 10, duration: 30 * SECOND, ttl: 10 * SECOND }),
    checkSlowUpload({ megabytes: 10, duration: 30 * SECOND, ttl: 60 * SECOND }),
  ],
  large: () => [checkLargeFiles()],
};

async function checkLargeFiles(): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "verify-live-"));
  try {
    await checkLargeFile(directory, 80);
    await checkLargeFile(directory, 300);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

await main();
process.exitCode = failures === 0 ? 0 : 1;
