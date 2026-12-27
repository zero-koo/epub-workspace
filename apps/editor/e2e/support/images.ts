// biome-ignore-all lint/correctness/noNodejsModules: 테스트를 돌리는 Node 에서만 돈다
import { Buffer } from "node:buffer";
import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Author } from "./authors.js";

/** 너비 7, 높이 3 의 PNG. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAcAAAADCAIAAADQoYKSAAAAG0lEQVR4nGM8IafBgAGYGBgYLB5dRxNlxKoWAKXiBBKVoRLgAAAAAElFTkSuQmCC",
  "base64",
);

/** 편집기처럼 올리고 등록한다. 본문에는 준 id 를 `asset:` 주소로 적는다. SVG 는 받지 않는다(README). */
export async function seedImage(
  { convex }: Pick<Author, "convex">,
  projectId: Id<"projects">,
  {
    bytes = PNG,
    contentType = "image/png",
    kind = "image",
  }: { bytes?: Uint8Array<ArrayBuffer>; contentType?: string; kind?: "cover" | "image" } = {},
): Promise<Id<"assets">> {
  const [reserved] = await convex.action(api.assets.requestUploads, {
    projectId,
    uploads: [{ kind, contentType, byteSize: bytes.length }],
  });
  if (reserved === undefined) {
    throw new Error("올리기 주소가 없다");
  }
  const { ok, status } = await fetch(reserved.uploadUrl, { method: "PUT", body: bytes });
  if (!ok) {
    throw new Error(`이미지를 올리지 못했다: ${status}`);
  }
  const [registered] = await convex.action(api.assets.register, {
    projectId,
    fileIds: [reserved.fileId],
  });
  if (registered === undefined || "error" in registered) {
    throw new Error(`이미지를 등록하지 못했다: ${registered?.error ?? "답이 비었다"}`);
  }
  return registered.assetId;
}
