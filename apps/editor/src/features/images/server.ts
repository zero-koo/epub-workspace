import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ConvexReactClient } from "convex/react";
import { insist } from "../../lib/insist.js";
import { uploadFile } from "../../lib/upload.js";
import type { ImageServer } from "./uploads.js";

export const convexImageServer = (
  convex: ConvexReactClient,
  projectId: Id<"projects">,
): ImageServer => ({
  requestUploads: (files) =>
    insist(() =>
      convex.action(api.assets.requestUploads, {
        projectId,
        uploads: files.map(({ type, size }) => ({
          kind: "image" as const,
          contentType: type,
          byteSize: size,
        })),
      }),
    ),
  put: (url, file, onProgress) => uploadFile(url, file, { onProgress }),
  // 이미 등록한 파일이면 같은 에셋을 준다.
  register: (fileIds) => insist(() => convex.action(api.assets.register, { projectId, fileIds })),
});
