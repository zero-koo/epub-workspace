/** 서명 주소로 파일을 올린다. `fetch` 는 올린 양을 알려 주지 않아 `XMLHttpRequest` 를 쓴다. */

/**
 * - `offline`: 답을 받지 못했다. 파일은 다 올라갔을 수 있다. 다시 올리기 전에 서버에 먼저 묻는다(docs/SCREENS.md §7).
 * - `refused`: 저장소가 거절했다. 주소가 죽었거나 이미 올린 주소다.
 * - `aborted`: 그만두었다.
 */
export type UploadFailure = "offline" | "refused" | "aborted";

/** 주소와 파일 이름을 담지 않는다. */
export class UploadError extends Error {
  override readonly name = "UploadError";
  readonly reason: UploadFailure;

  constructor(reason: UploadFailure) {
    super(reason);
    this.reason = reason;
  }
}

export interface UploadOptions {
  /** 0 부터 1 까지. */
  onProgress?: (ratio: number) => void;
  signal?: AbortSignal;
}

/** 다 올라가면 끝난다. 아니면 `UploadError` 를 던진다. */
export function uploadFile(
  url: string,
  file: Blob,
  { onProgress, signal }: UploadOptions = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadError("aborted"));
      return;
    }
    const request = new XMLHttpRequest();
    const abort = () => request.abort();
    const fail = (reason: UploadFailure) => () => reject(new UploadError(reason));

    request.upload.addEventListener("progress", ({ lengthComputable, loaded, total }) => {
      if (lengthComputable && total > 0) {
        onProgress?.(loaded / total);
      }
    });
    request.addEventListener("load", () => {
      if (request.status >= 200 && request.status < 300) {
        resolve();
      } else {
        reject(new UploadError("refused"));
      }
    });
    request.addEventListener("error", fail("offline"));
    request.addEventListener("abort", fail("aborted"));
    request.addEventListener("loadend", () => signal?.removeEventListener("abort", abort));
    signal?.addEventListener("abort", abort);

    request.open("PUT", url);
    request.send(file);
  });
}
