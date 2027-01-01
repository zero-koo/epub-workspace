import { Buffer } from "node:buffer";
import { crc32, deflateSync } from "node:zlib";
import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Author } from "./authors.js";

/** 너비 7, 높이 3 의 PNG. */
export const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAcAAAADCAIAAADQoYKSAAAAG0lEQVR4nGM8IafBgAGYGBgYLB5dRxNlxKoWAKXiBBKVoRLgAAAAAElFTkSuQmCC",
  "base64",
);

/** 편집기처럼 올리고 등록한다. 본문의 `image.src` 에는 받은 id 를 그대로 적는다. SVG 는 받지 않는다(README). */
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

/** 표지를 올려 책에 붙인다. 색은 적지 않는다. 가져온 책과 색이 생기기 전의 책이 그렇다. */
export async function seedCover(
  author: Pick<Author, "convex">,
  projectId: Id<"projects">,
  bytes: Uint8Array<ArrayBuffer> = PNG,
): Promise<void> {
  const coverAssetId = await seedImage(author, projectId, { kind: "cover", bytes });
  await author.convex.mutation(api.projects.save, { projectId, coverAssetId });
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 위에서 아래로 색이 바뀌는 2:3 표지. `colors` 마다 높이가 같다. */
export function stripedCover(...colors: string[]): Buffer<ArrayBuffer> {
  const width = 40;
  const height = 60;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  // 8비트 RGB.
  header.set([8, 2], 8);
  const rows = Array.from({ length: height }, (_, y) => {
    const color = colors[Math.floor((y * colors.length) / height)] ?? "#000000";
    const pixel = Buffer.from(color.slice(1), "hex");
    return Buffer.concat([Buffer.from([0]), ...new Array<Buffer>(width).fill(pixel)]);
  });
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.concat(rows))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, checksum]);
}
