import { UPLOAD_RULES } from "@epub/backend/convex/assets.js";
import { ConvexError } from "convex/values";
import { describe, expect, it, vi } from "vitest";
import { UploadError } from "../../lib/upload.js";
import { assetOf, createTestServer, type FileId, png } from "./testServer.js";
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from "./uploadRules.js";
import { createUploads, isRunning, type Uploads } from "./uploads.js";

const settled = (uploads: Uploads) => vi.waitUntil(() => !uploads.current().some(isRunning));
const states = (uploads: Uploads) => uploads.current().map(({ state }) => state);
const failedIds = (uploads: Uploads) =>
  uploads.current().flatMap(({ id, state }) => (state.kind === "failed" ? [id] : []));

function open() {
  const fake = createTestServer();
  return { ...fake, uploads: createUploads(() => fake.server) };
}

describe("이미지 올리기", () => {
  it("서버의 규칙과 같은 형식과 크기를 받는다", () => {
    expect(IMAGE_TYPES).toEqual(UPLOAD_RULES.image.contentTypes);
    expect(MAX_IMAGE_BYTES).toBe(UPLOAD_RULES.image.maxBytes);
  });

  it("여러 장을 한 번에 예약하고 다 올린 뒤 한 번에 등록한다", async () => {
    const { uploads, calls } = open();
    const names = Array.from({ length: 12 }, (_, index) => `${index}.png`);
    uploads.add(names.map((name) => png(name)));
    await settled(uploads);
    expect(calls.requested).toEqual([names]);
    expect(new Set(calls.put)).toEqual(new Set(names));
    expect(calls.put).toHaveLength(names.length);
    expect(calls.registered).toEqual([names]);
    expect(states(uploads)).toEqual(
      names.map((name) => ({ kind: "registered", assetId: assetOf(name) })),
    );
  });

  it("보내기 전에 아는 것은 빼고 나머지를 올린다", async () => {
    const { uploads, calls } = open();
    uploads.add([
      png("그림.png"),
      png("글.pdf", "application/pdf"),
      new File([], "빈.png", { type: "image/png" }),
      new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], "큰.png", { type: "image/png" }),
    ]);
    await settled(uploads);
    expect(calls.requested).toEqual([["그림.png"]]);
    expect(states(uploads)).toMatchObject([
      { kind: "registered" },
      { kind: "failed", message: expect.stringContaining("쓸 수 없는 형식"), canRetry: false },
      { kind: "failed", message: "빈 파일입니다.", canRetry: false },
      { kind: "failed", message: expect.stringContaining("너무 큽니다"), canRetry: false },
    ]);
  });

  it("50장을 넘으면 아무것도 올리지 않는다", async () => {
    const { uploads, calls } = open();
    uploads.add(Array.from({ length: 51 }, (_, index) => png(`${index}.png`)));
    await settled(uploads);
    expect(calls.requested).toEqual([]);
    expect(uploads.current()).toMatchObject([
      { fileName: "파일 51개", state: { kind: "failed", canRetry: false } },
    ]);
  });

  it("한 장이 거절돼도 나머지는 등록되고, 다시 시도는 실패한 것만 한다", async () => {
    const { uploads, calls, errors } = open();
    errors.set("나.png", "svg-sanitize-failed");
    uploads.add([png("가.png"), png("나.png"), png("다.png")]);
    await settled(uploads);
    expect(states(uploads).map(({ kind }) => kind)).toEqual(["registered", "failed", "registered"]);
    errors.clear();
    uploads.retry(uploads.current().map(({ id }) => id));
    await settled(uploads);
    expect(calls.requested).toEqual([["가.png", "나.png", "다.png"], ["나.png"]]);
    expect(states(uploads).map(({ kind }) => kind)).toEqual([
      "registered",
      "registered",
      "registered",
    ]);
  });

  it("답을 잃었어도 다 올라간 파일은 다시 올리지 않는다", async () => {
    const { uploads, calls, server, uploaded } = open();
    server.put = (url) => {
      uploaded.add(url as FileId);
      return Promise.reject(new UploadError("offline"));
    };
    uploads.add([png("가.png")]);
    await settled(uploads);
    expect(states(uploads)).toMatchObject([{ kind: "registered" }]);
    expect(calls.requested).toHaveLength(1);
  });

  it("등록의 답을 잃었으면 다시 시도할 때 올리지 않고 먼저 묻는다", async () => {
    const { uploads, calls, server } = open();
    const { register } = server;
    server.register = () => Promise.reject(new Error("끊겼다"));
    uploads.add([png("가.png")]);
    await settled(uploads);
    expect(states(uploads)).toMatchObject([{ kind: "failed", canRetry: true }]);
    server.register = register;
    uploads.retry(failedIds(uploads));
    await settled(uploads);
    expect(states(uploads)).toMatchObject([{ kind: "registered" }]);
    expect(calls.put).toEqual(["가.png"]);
  });

  it("물어보니 예약이 없으면 다시 올린다", async () => {
    const { uploads, calls, server } = open();
    const { register } = server;
    server.register = () => Promise.reject(new Error("끊겼다"));
    uploads.add([png("가.png")]);
    await settled(uploads);
    let isGone = true;
    server.register = (fileIds) => {
      if (isGone) {
        isGone = false;
        return Promise.reject(new ConvexError({ code: "not-found" }));
      }
      return register(fileIds);
    };
    uploads.retry(failedIds(uploads));
    await settled(uploads);
    expect(states(uploads)).toMatchObject([{ kind: "registered" }]);
    expect(calls.put).toEqual(["가.png", "가.png"]);
  });

  it("묶음 가운데 하나만 예약이 없으면 그것만 다시 올린다", async () => {
    const { uploads, calls, server } = open();
    const { register } = server;
    const reserved: FileId[] = [];
    server.register = (fileIds) => {
      reserved.push(...fileIds);
      return Promise.reject(new Error("끊겼다"));
    };
    uploads.add([png("가.png"), png("나.png")]);
    await settled(uploads);
    server.register = (fileIds) =>
      fileIds.includes(reserved[1] as FileId)
        ? Promise.reject(new ConvexError({ code: "not-found" }))
        : register(fileIds);
    uploads.retry(failedIds(uploads));
    await settled(uploads);
    expect(states(uploads)).toMatchObject([{ kind: "registered" }, { kind: "registered" }]);
    expect(calls.put).toEqual(["가.png", "나.png", "나.png"]);
  });

  it("나눠 넣은 것이 함께 실패했으면 다시 시도할 때 50장씩 나눈다", async () => {
    const { uploads, calls, server } = open();
    const { requestUploads } = server;
    server.requestUploads = () => Promise.reject(new Error("끊겼다"));
    const files = Array.from({ length: 30 }, (_, index) => png(`${index}.png`));
    uploads.add(files);
    uploads.add(files);
    await settled(uploads);
    server.requestUploads = requestUploads;
    uploads.retry(failedIds(uploads));
    await settled(uploads);
    expect(calls.requested.map(({ length }) => length)).toEqual([50, 10]);
    expect(states(uploads).every(({ kind }) => kind === "registered")).toBe(true);
  });

  it("올라가지 않은 파일은 다시 시도할 때 새로 예약해 올린다", async () => {
    const { uploads, calls, server } = open();
    const { put } = server;
    server.put = () => Promise.reject(new UploadError("offline"));
    uploads.add([png("가.png")]);
    await settled(uploads);
    expect(states(uploads)).toEqual([
      {
        kind: "failed",
        message: "파일이 다 올라가지 않았습니다. 다시 시도해 주세요.",
        canRetry: true,
      },
    ]);
    server.put = put;
    uploads.retry(failedIds(uploads));
    await settled(uploads);
    expect(states(uploads)).toMatchObject([{ kind: "registered" }]);
    expect(calls.requested).toHaveLength(2);
  });

  it("SVG 처리가 밀렸으면 다시 올리지 않고 같은 파일로 잇는다", async () => {
    const { uploads, calls, errors } = open();
    errors.set("선.svg", "svg-sanitizer-busy");
    uploads.add([png("선.svg", "image/svg+xml")]);
    await settled(uploads);
    errors.clear();
    uploads.retry(failedIds(uploads));
    await settled(uploads);
    expect(states(uploads)).toMatchObject([{ kind: "registered" }]);
    expect(calls.put).toEqual(["선.svg"]);
  });

  it("예약이 거절되면 모두 같은 까닭을 보인다", async () => {
    const { uploads, server } = open();
    server.requestUploads = () => Promise.reject(new ConvexError({ code: "file-quota-exceeded" }));
    uploads.add([png("가.png"), png("나.png")]);
    await settled(uploads);
    const full = { kind: "failed", message: expect.stringContaining("5 GB"), canRetry: true };
    expect(states(uploads)).toMatchObject([full, full]);
  });
});
