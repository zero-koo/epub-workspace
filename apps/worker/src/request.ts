export type JobKind = "export" | "import";

/** Convex 가 보내는 본문. 약속은 docs/ARCHITECTURE.md §7.1 에 있다. */
export interface JobRequest {
  convexUrl: string;
  /** 밀리초 epoch */
  deadlineAt: number;
  jobId: string;
  token: string;
}

const JOB_ID = /^[A-Za-z0-9_-]{1,64}$/u;

/** 약속과 다르거나 이 배포가 섬기지 않는 Convex 를 가리키면 `null` 이다. */
export function parseJobRequest(text: string, convexUrl: string): JobRequest | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const { jobId, token, deadlineAt, convexUrl: requestedUrl } = body as Record<string, unknown>;
  // jobId 는 로그에 남으므로 글자를 제한한다.
  if (typeof jobId !== "string" || !JOB_ID.test(jobId)) {
    return null;
  }
  if (typeof token !== "string" || token === "") {
    return null;
  }
  if (typeof deadlineAt !== "number") {
    return null;
  }
  return requestedUrl === convexUrl ? { jobId, token, deadlineAt, convexUrl } : null;
}
