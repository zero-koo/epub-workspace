// @vitest-environment jsdom
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { UploadError, type UploadFailure, type uploadFile } from "../../lib/upload.js";
import { type ImportServer, Uploads } from "./uploads.js";

type Send = typeof uploadFile;
const send = vi.hoisted(() => vi.fn<Send>());
vi.mock("../../lib/upload.js", async (original) => ({
  ...(await original<object>()),
  uploadFile: send,
}));

const ID = "i1" as Id<"imports">;
const coded = (code: string) => new ConvexError({ code });
const lost = (reason: UploadFailure) => async () => await Promise.reject(new UploadError(reason));
const book = () => new File(["abc"], "봄밤.epub");

let calls: string[];
let server: { [Name in keyof ImportServer]: ReturnType<typeof vi.fn<ImportServer[Name]>> };
let uploads: Uploads;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  calls = [];
  const log =
    <Answer>(name: string, answer: Answer) =>
    async () => {
      calls.push(name);
      return await Promise.resolve(answer);
    };
  server = {
    requestUpload: vi.fn(log("request", { importId: ID, uploadUrl: "blob" })),
    begin: vi.fn(log("begin", "pending")),
    cancel: vi.fn(log("cancel", "failed")),
  };
  send.mockReset().mockImplementation(log("send", undefined));
  uploads = new Uploads();
});

afterEach(() => vi.useRealTimers());

const settle = async () => await vi.advanceTimersByTimeAsync(10_000);
const step = () => uploads.state().uploads[0]?.step;

it("올리고 시작한다", async () => {
  uploads.start([book()], server);
  expect(step()).toEqual({ kind: "sending", ratio: null });
  await settle();
  expect(calls).toEqual(["request", "send", "begin"]);
  expect(step()).toEqual({ kind: "begun" });
});

it("자리를 기다리는 사이 로그아웃하면 파일 이름을 이 기기에 남기지 않는다", async () => {
  const reserved = Promise.withResolvers<{ importId: Id<"imports">; uploadUrl: string }>();
  server.requestUpload.mockReturnValue(reserved.promise);
  uploads.start([book()], server);
  uploads.reset();
  reserved.resolve({ importId: ID, uploadUrl: "blob" });
  await settle();
  expect(localStorage).toHaveLength(0);
});

it("답만 잃었으면 다시 올리지도 취소하지도 않는다", async () => {
  send.mockImplementation(lost("offline"));
  uploads.start([book()], server);
  await settle();
  expect(send).toHaveBeenCalledTimes(1);
  expect(server.cancel).not.toHaveBeenCalled();
  expect(step()).toEqual({ kind: "begun" });
});

it("파일이 없다고 할 때만 같은 키로 주소를 새로 받아 한 번 더 올린다", async () => {
  server.begin.mockRejectedValueOnce(coded("file-not-uploaded"));
  send.mockImplementationOnce(lost("offline"));
  uploads.start([book()], server);
  await settle();
  expect(send).toHaveBeenCalledTimes(2);
  const [first, second] = server.requestUpload.mock.calls;
  expect(second).toEqual(first);
  expect(step()).toEqual({ kind: "begun" });
});

it("두 번째도 안 되면 취소하고 까닭을 남긴다", async () => {
  server.begin.mockRejectedValue(coded("file-not-uploaded"));
  send.mockImplementation(lost("offline"));
  uploads.start([book()], server);
  await settle();
  expect(send).toHaveBeenCalledTimes(2);
  expect(server.cancel).toHaveBeenCalledExactlyOnceWith({ importId: ID });
  expect(step()).toEqual({
    kind: "failed",
    message: "올리지 못했습니다. 연결을 확인하고 다시 골라 주세요.",
    canRetry: true,
  });
});

it("도는 중에 연결이 끊긴 begin 은 다시 묻고, 끝내 모르면 취소하지 않고 끊긴 줄로 둔 채 얼마 뒤에 또 묻는다", async () => {
  server.begin.mockRejectedValueOnce(new Error("Connection lost"));
  uploads.start([book()], server);
  await settle();
  expect(step()).toEqual({ kind: "begun" });

  uploads = new Uploads();
  server.begin.mockReset().mockRejectedValue(new Error("Connection lost"));
  uploads.start([book()], server);
  await settle();
  expect(server.begin).toHaveBeenCalledTimes(3);
  expect(server.cancel).not.toHaveBeenCalled();
  expect(uploads.state().uploads).toEqual([]);
  expect(uploads.state().leftovers.get(ID)).toEqual({ kind: "cut" });

  server.begin.mockResolvedValue("pending");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(uploads.state().leftovers.get(ID)).toEqual({ kind: "begun" });
});

it("끊긴 줄을 그만두면 더 묻지 않는다", async () => {
  server.begin.mockRejectedValue(new Error("Connection lost"));
  void uploads.resume(ID, server);
  await settle();
  await uploads.stopLeftover(ID, server);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(server.begin).toHaveBeenCalledTimes(3);
});

it("다 올린 뒤 서버를 기다리는 동안에는 얼마나 올랐는지 말하지 않는다", async () => {
  send.mockImplementation(async (_url, _file, { onProgress } = {}) => {
    onProgress?.(1);
    await Promise.resolve();
  });
  server.begin.mockReturnValue(new Promise(() => undefined));
  uploads.start([book()], server);
  await settle();
  expect(step()).toEqual({ kind: "sending", ratio: null });
});

it("begin 이 까닭을 말하며 거절하면 취소하지 않고 그 문구를 남긴다", async () => {
  server.begin.mockRejectedValue(coded("project-limit-reached"));
  uploads.start([book()], server);
  await settle();
  expect(server.cancel).not.toHaveBeenCalled();
  expect(step()).toMatchObject({ kind: "failed", canRetry: false });
});

it("취소하려니 서버가 이미 시작했으면 서버의 상태를 본다", async () => {
  server.begin.mockRejectedValue(coded("file-not-uploaded"));
  server.cancel.mockResolvedValue("pending");
  uploads.start([book()], server);
  await settle();
  expect(step()).toEqual({ kind: "begun" });
});

it("서버가 자리를 주지 않으면 그 문구를 남긴다", async () => {
  server.requestUpload.mockRejectedValue(coded("import-limit-reached"));
  uploads.start([book()], server);
  await settle();
  expect(server.requestUpload).toHaveBeenCalledTimes(1);
  expect(step()).toMatchObject({
    message: "한 번에 세 권까지 가져올 수 있습니다. 앞의 책이 끝난 뒤 다시 골라 주세요.",
    canRetry: true,
  });
});

it("같은 파일을 두 번 넘기면 하나만 올린다", async () => {
  const file = book();
  uploads.start([file, file], server);
  uploads.start([file], server);
  await settle();
  expect(uploads.state().uploads).toHaveLength(1);
  expect(send).toHaveBeenCalledTimes(1);
});

/** 그만둘 때까지 끝나지 않는 올리기. */
const sendUntilStopped: Send = async (_url, _file, { signal } = {}) =>
  await new Promise((_, reject) => {
    signal?.addEventListener("abort", () => reject(new UploadError("aborted")));
  });

it("올리다 그만두면 취소하고 줄을 치운다", async () => {
  send.mockImplementation(sendUntilStopped);
  uploads.start([book()], server);
  await settle();
  uploads.stop(uploads.state().uploads[0]!.key);
  expect(step()).toEqual({ kind: "stopping" });
  await settle();
  expect(server.begin).not.toHaveBeenCalled();
  expect(server.cancel).toHaveBeenCalledTimes(1);
  expect(uploads.state().uploads).toEqual([]);
});

it("자리를 받기 전에 그만두어도 받은 자리를 돌려준다", async () => {
  uploads.start([book()], server);
  uploads.stop(uploads.state().uploads[0]!.key);
  await settle();
  expect(calls).toEqual(["request", "cancel"]);
  expect(uploads.state().uploads).toEqual([]);
});

it("begin 의 답을 기다리다 그만두면 기다리지 않고 취소한다", async () => {
  server.begin.mockReturnValue(new Promise(() => undefined));
  uploads.start([book()], server);
  await settle();
  uploads.stop(uploads.state().uploads[0]!.key);
  await settle();
  expect(server.cancel).toHaveBeenCalledTimes(1);
});

it("로그아웃하면 올리던 것을 멈추고 잊는다", async () => {
  send.mockImplementation(sendUntilStopped);
  uploads.start([book()], server);
  await settle();
  uploads.reset();
  await settle();
  expect(uploads.state()).toEqual({ uploads: [], leftovers: new Map() });
  expect(send.mock.calls[0]?.[2]?.signal?.aborted).toBe(true);
  expect(server.cancel).not.toHaveBeenCalled();
});

it("남은 가져오기는 한 번만 이어서 시작해 본다", async () => {
  server.begin.mockRejectedValue(coded("file-not-uploaded"));
  void uploads.resume(ID, server);
  void uploads.resume(ID, server);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(server.begin).toHaveBeenCalledTimes(1);
  expect(uploads.state().leftovers.get(ID)).toEqual({ kind: "cut" });
});

it("남은 올리기를 그만두지 못하면 까닭을 남긴다", async () => {
  server.cancel.mockRejectedValue(new Error("비밀"));
  await uploads.stopLeftover(ID, server);
  expect(uploads.state().leftovers.get(ID)).toEqual({
    kind: "cut",
    problem: "문제가 생겼습니다. 잠시 뒤에 다시 시도해 주세요.",
  });
});
