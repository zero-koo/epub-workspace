/** 테스트가 쓰는 가짜 이미지 서버. 부른 것을 적고, 등록의 답을 정할 수 있다. */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Registration } from "@epub/backend/convex/assets.js";
import type { ImageServer } from "./uploads.js";

export type FileId = Id<"files">;
type RegisterError = Extract<Registration, { error: string }>["error"];

export const png = (name: string, type = "image/png"): File => new File(["그림"], name, { type });

export const assetOf = (fileName: string) => `asset-${fileName}` as Id<"assets">;

export function createTestServer() {
  const names = new Map<FileId, string>();
  const uploaded = new Set<FileId>();
  const calls = { requested: [] as string[][], put: [] as string[], registered: [] as string[][] };
  /** 파일 이름마다 등록이 줄 오류. 지울 때까지 이어진다. */
  const errors = new Map<string, RegisterError>();
  const server: ImageServer = {
    requestUploads: (files) => {
      calls.requested.push(files.map(({ name }) => name));
      return Promise.resolve(
        files.map(({ name }) => {
          const fileId = `file-${names.size}` as FileId;
          names.set(fileId, name);
          return { fileId, uploadUrl: fileId };
        }),
      );
    },
    put: (url, { name }) => {
      calls.put.push(name);
      uploaded.add(url as FileId);
      return Promise.resolve();
    },
    register: (fileIds) => {
      calls.registered.push(fileIds.map((id) => names.get(id) ?? ""));
      return Promise.resolve(
        fileIds.map((id) => {
          const name = names.get(id) ?? "";
          const error = errors.get(name);
          if (error !== undefined) {
            return { error };
          }
          return uploaded.has(id) ? { assetId: assetOf(name) } : { error: "file-not-uploaded" };
        }),
      );
    },
  };
  return { server, calls, errors, uploaded };
}
