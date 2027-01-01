/** 표지를 올리고 책에 붙이기(docs/ARCHITECTURE.md §8.1). 표지는 고르는 즉시 저장한다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Registration } from "@epub/backend/convex/assets.js";
import { type ConvexReactClient, useConvex } from "convex/react";
import { type RefObject, useState } from "react";
import { insist } from "../../lib/insist.js";
import { codeMessage, type ErrorCode, errorMessage } from "../../lib/messages.js";
import { uploadFile } from "../../lib/upload.js";
import { notify } from "../../ui/notices.js";
import { colorOfFile } from "../bookColor/readCover.js";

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
  /** 작가가 본 실패를 치운다. 닫힌 동안 난 실패는 다시 열 때 보이도록 남긴다. */
  dismiss: () => void;
}

interface Job {
  label: string;
  done: string;
  /** 서랍이 닫힌 뒤에 실패했을 때의 알림. */
  failed: string;
  work: () => Promise<ErrorCode | null>;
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

export function useCoverUpload(
  projectId: Id<"projects">,
  isShown: RefObject<boolean>,
): CoverUpload {
  const convex = useConvex();
  const [step, setStep] = useState<CoverStep>(IDLE);
  const isWorking = step.kind === "working";

  const run = async (job: Job) => {
    const { label, done, failed, work } = job;
    const retry = () => void run(job);
    const fail = (message: string, canRetry: boolean) => {
      setStep({ kind: "failed", message, retry: canRetry ? retry : null });
      if (!isShown.current) {
        notify(failed);
      }
    };
    setStep({ kind: "working", label, ratio: null });
    try {
      const code = await work();
      if (code === null) {
        setStep(IDLE);
        notify(done);
      } else {
        fail(codeMessage(code), !WRONG_FILE.has(code));
      }
    } catch (error) {
      fail(errorMessage(error), true);
    }
  };

  const upload = (file: File) => {
    if (isWorking) {
      return;
    }
    const label = "표지를 올리는 중";
    const send = async () => {
      const reading = colorOfFile(file);
      const answer = await register(convex, projectId, file, (ratio) =>
        setStep({ kind: "working", label, ratio: ratio < 1 ? ratio : null }),
      );
      if ("error" in answer) {
        return answer.error;
      }
      // 색과 함께 저장해야 바꾼 표지의 색이 늦게 따라오지 않는다.
      const coverColor = await reading;
      await convex.mutation(api.projects.save, {
        ...{ projectId, coverAssetId: answer.assetId },
        ...(coverColor !== null && { coverColor }),
      });
      return null;
    };
    void run({
      label,
      done: "표지를 올렸습니다.",
      failed: "표지를 올리지 못했습니다. 책 정보에서 다시 올려 주세요.",
      work: async () => refusalOf(file) ?? (await send()),
    });
  };

  const remove = () => {
    if (isWorking) {
      return;
    }
    const takeOff = async () => {
      await convex.mutation(api.projects.save, { projectId, coverAssetId: null });
      return null;
    };
    void run({
      label: "표지를 빼는 중",
      done: "표지를 뺐습니다.",
      failed: "표지를 빼지 못했습니다. 책 정보에서 다시 빼 주세요.",
      work: takeOff,
    });
  };

  const dismiss = () => {
    if (!isWorking) {
      setStep(IDLE);
    }
  };

  return { step, upload, remove, dismiss };
}

async function register(
  convex: ConvexReactClient,
  projectId: Id<"projects">,
  file: File,
  onProgress: (ratio: number) => void,
): Promise<Registration> {
  const [reserved] = await insist(() =>
    convex.action(api.assets.requestUploads, {
      projectId,
      uploads: [{ kind: "cover", contentType: file.type, byteSize: file.size }],
    }),
  );
  if (reserved === undefined) {
    return { error: "file-not-reserved" };
  }
  // 답을 잃었어도 다 올라갔을 수 있다. 올라갔는지는 등록이 알려 준다.
  await uploadFile(reserved.uploadUrl, file, { onProgress }).catch(() => undefined);
  const [answer] = await insist(() =>
    convex.action(api.assets.register, { projectId, fileIds: [reserved.fileId] }),
  );
  return answer ?? { error: "file-not-uploaded" };
}
