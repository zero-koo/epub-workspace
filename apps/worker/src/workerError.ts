export type WorkerErrorCode =
  "asset-unavailable" | "source-changed" | "source-unreadable" | `http-${number}`;

/** 작업자가 던지는 오류. 이름과 코드가 로그에 남으므로 정해진 값만 받는다. */
export abstract class WorkerError extends Error {
  abstract override readonly name: "AssetUnavailable" | "SourceError" | "UploadRefused";
  readonly code: WorkerErrorCode;

  constructor(code: WorkerErrorCode) {
    super(code);
    this.code = code;
  }
}
