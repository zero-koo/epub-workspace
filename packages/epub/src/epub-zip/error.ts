export type ZipErrorCode =
  | "corrupt"
  | "duplicate-path"
  | "too-compressed"
  | "too-large"
  | "too-many-entries"
  | "unsafe-path"
  | "unsupported";

/** 파일 이름과 내용은 원고의 일부라 담지 않는다. */
export class ZipError extends Error {
  readonly code: ZipErrorCode;

  constructor(code: ZipErrorCode, options?: ErrorOptions) {
    super(`ZIP: ${code}`, options);
    this.name = "ZipError";
    this.code = code;
  }
}
