/** 표지를 올리고 책에 붙이기(docs/ARCHITECTURE.md §8.1). 표지는 고르는 즉시 저장한다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Registration } from "@epub/backend/convex/assets.js";
import { type ConvexReactClient, useConvex } from "convex/react";
import { useState } from "react";
import { codeMessage, type ErrorCode, errorMessage } from "../../lib/messages.js";
import { uploadFile } from "../../lib/upload.js";
import { notify } from "../../ui/notices.js";

/** 서버의 `UPLOAD_RULES.cover` 와 같고 테스트가 견준다. */
export const COVER_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const MAX_COVER_BYTES = 10_000_000;

export type CoverStep =
  | { kind: "idle" }
  /** `ratio` 는 올린 만큼이다. 올린 뒤 확인하고 붙이는 동안과 빼는 동안에는 `null` 이다. */
  | { kind: "working"; label: string; ratio: number | null }
  /** `retry` 가 없으면 같은 파일로 다시 해도 답이 같다. */
  | { kind: "failed"; message: string; retry: (() => void) | null };

export interface CoverUpload {
  step: CoverStep;
  upload: (file: File) => void;
  remove: () => void;
}

/** 파일 자체가 틀린 이유. */
const WRONG_FILE: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  "file-empty",
  "file-too-large",
  "file-type-not-allowed",
  "file-type-mismatch",
  "image-size-unknown",
  "image-too-many-pixels",
]);

/** 올리기 전에 아는 거절. */
export function refusalOf({ type, size }: Pick<File, "size" | "type">): ErrorCode | null {
  if (!COVER_TYPES.includes(type)) {
    return "file-type-not-allowed";
  }
  if (size === 0) {
    return "file-empty";
  }
  return size > MAX_COVER_BYTES ? "file-too-large" : null;
}

const IDLE: CoverStep = { kind: "idle" };

export function useCoverUpload(projectId: Id<"projects">): CoverUpload {
  const convex = useConvex();
  const [step, setStep] = useState<CoverStep>(IDLE);
  const isWorking = step.kind === "working";

  const run = async (label: string, work: () => Promise<ErrorCode | null>, done: string) => {
    const retry = () => void run(label, work, done);
    setStep({ kind: "working", label, ratio: null });
    try {
      const code = await work();
      if (code === null) {
        setStep(IDLE);
        notify(done);
      } else {
        setStep({
          kind: "failed",
          message: codeMessage(code),
          retry: WRONG_FILE.has(code) ? null : retry,
        });
      }
    } catch (error) {
      setStep({ kind: "failed", message: errorMessage(error), retry });
    }
  };

  const upload = (file: File) => {
    if (isWorking) {
      return;
    }
    const label = "표지를 올리는 중";
    const send = async () => {
      const answer = await register(convex, projectId, file, (ratio) =>
        setStep({ kind: "working", label, ratio: ratio < 1 ? ratio : null }),
      );
      if ("error" in answer) {
        return answer.error;
      }
      await convex.mutation(api.projects.save, { projectId, coverAssetId: answer.assetId });
      return null;
    };
    void run(label, async () => refusalOf(file) ?? (await send()), "표지를 올렸습니다.");
  };

  const remove = () => {
    if (isWorking) {
      return;
    }
    const takeOff = async () => {
      await convex.mutation(api.projects.save, { projectId, coverAssetId: null });
      return null;
    };
    void run("표지를 빼는 중", takeOff, "표지를 뺐습니다.");
  };

  return { step, upload, remove };
}

async function register(
  convex: ConvexReactClient,
  projectId: Id<"projects">,
  file: File,
  onProgress: (ratio: number) => void,
): Promise<Registration> {
  const [reserved] = await convex.action(api.assets.requestUploads, {
    projectId,
    uploads: [{ kind: "cover", contentType: file.type, byteSize: file.size }],
  });
  if (reserved === undefined) {
    return { error: "file-not-reserved" };
  }
  // 답을 잃었어도 다 올라갔을 수 있다. 올라갔는지는 등록이 알려 준다.
  await uploadFile(reserved.uploadUrl, file, { onProgress }).catch(() => undefined);
  const [answer] = await convex.action(api.assets.register, {
    projectId,
    fileIds: [reserved.fileId],
  });
  return answer ?? { error: "file-not-uploaded" };
}
