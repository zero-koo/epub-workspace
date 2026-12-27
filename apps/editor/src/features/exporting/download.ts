import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import { useAction } from "convex/react";
import { useState } from "react";
import { errorMessage } from "../../lib/messages.js";
import { epubFileName } from "./fileName.js";

type ExportId = Id<"exports">;

export type DownloadStep =
  | { kind: "idle" }
  /** 크기를 모르면 `percent` 가 `null` 이다. */
  | { kind: "receiving"; exportId: ExportId; percent: number | null }
  | { kind: "saved" }
  /** 서버가 주소를 주지 않았다. */
  | { kind: "refused"; exportId: ExportId; message: string }
  /** 내용을 읽지 못해 주소를 바로 열었다. */
  | { kind: "opened"; exportId: ExportId; url: string };

export interface Download {
  step: DownloadStep;
  start: (exportId: ExportId) => void;
  /** 끝난 일의 자취를 지운다. 받는 중이면 그대로 둔다. */
  clear: () => void;
}

/** 파일 하나를 받는다. 책 전체를 메모리에 올리므로 한 번에 하나만 받는다. */
export function useDownload(title: string): Download {
  const getUrl = useAction(api.exports.getDownloadUrl);
  const [step, setStep] = useState<DownloadStep>({ kind: "idle" });

  const receive = async (exportId: ExportId) => {
    const report = (percent: number | null) => setStep({ kind: "receiving", exportId, percent });
    report(null);
    let url: string;
    try {
      url = await getUrl({ exportId });
    } catch (error) {
      setStep({ kind: "refused", exportId, message: errorMessage(error) });
      return;
    }
    try {
      saveAs(await readFile(url, report), epubFileName(title));
      setStep({ kind: "saved" });
    } catch {
      openAddress(url);
      setStep({ kind: "opened", exportId, url });
    }
  };
  return {
    step,
    start: (exportId) => void receive(exportId),
    clear: () => setStep((now) => (now.kind === "receiving" ? now : { kind: "idle" })),
  };
}

async function readFile(url: string, onPercent: (percent: number) => void): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok || response.body === null) {
    throw new Error("파일을 읽지 못했다");
  }
  const total = Number(response.headers.get("content-length"));
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  let shown = -1;
  const reader = response.body.getReader();
  while (true) {
    // biome-ignore lint/performance/noAwaitInLoops: 조각은 차례로 온다
    const { done, value } = await reader.read();
    if (done) {
      return new Blob(chunks, { type: "application/epub+zip" });
    }
    chunks.push(value);
    received += value.length;
    const percent = Math.min(100, Math.floor((received / total) * 100));
    if (total > 0 && percent !== shown) {
      shown = percent;
      onPercent(percent);
    }
  }
}

/** 브라우저가 파일로 옮겨 적는 동안 주소가 살아 있어야 한다. */
const REVOKE_AFTER_MS = 60_000;

function saveAs(file: Blob, name: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), REVOKE_AFTER_MS);
}

/** 새 탭에 연다. 같은 탭에 열면 주소까지 닿지 않을 때 집필 화면이 오류 화면으로 바뀐다. */
function openAddress(url: string): void {
  const link = document.createElement("a");
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.click();
}
