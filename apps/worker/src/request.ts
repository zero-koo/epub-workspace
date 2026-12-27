import type { JobId } from "@epub/backend/convex/jobAccess.js";

export type JobKind = "export" | "import";

/** Convex 가 보내는 본문. 약속은 docs/ARCHITECTURE.md §7.1 에 있다. */
export interface JobRequest {
  convexUrl: string;
  /** 밀리초 epoch */
  deadlineAt: number;
  jobId: JobId;
  token: string;
}

const JOB_ID = /^[A-Za-z0-9_-]{1,64}$/u;
/** 로그에 남으므로 글자를 제한한다. 있는 작업인지는 백엔드가 본다. */
const isJobId = (value: unknown): value is JobId => typeof value === "string" && JOB_ID.test(value);

/** 편집기에서 올린 SVG 하나. 약속은 docs/ARCHITECTURE.md §8.1 에 있다. */
export interface SvgUpload {
  /** 원본을 읽는 서명 주소. */
  sourceUrl: string;
  /** 정화본을 올리는 서명 주소. */
  uploadUrl: string;
}

/** 약속과 다르거나 이 배포가 섬기지 않는 Convex 를 가리키면 `null` 이다. */
export function parseJobRequest(text: string, convexUrl: string): JobRequest | null {
  const { jobId, token, deadlineAt, convexUrl: requestedUrl } = fieldsOf(text);
  if (!isJobId(jobId)) {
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

const PRIVATE_STORE = /^[a-z0-9]+\.private\.blob\.vercel-storage\.com$/u;
/** 올리기는 모든 저장소가 함께 쓰는 API 로 간다. */
const UPLOAD_ENDPOINT = /^https:\/\/vercel\.com\/api\/blob\/?\?/u;
const FILE_PATH = /^\/files\/[0-9a-z]+\.svg$/u;

/** 약속과 다르거나 Vercel Blob 이 서명한 주소의 모양이 아니면 `null` 이다. */
export function parseSvgUpload(text: string): SvgUpload | null {
  const { sourceUrl, uploadUrl } = fieldsOf(text);
  if (typeof sourceUrl !== "string" || typeof uploadUrl !== "string") {
    return null;
  }
  const source = URL.parse(sourceUrl);
  const upload = URL.parse(uploadUrl);
  const isSigned =
    source?.origin === `https://${source?.hostname}` &&
    PRIVATE_STORE.test(source.hostname) &&
    FILE_PATH.test(source.pathname) &&
    upload !== null &&
    UPLOAD_ENDPOINT.test(upload.href);
  return isSigned ? { sourceUrl: source.href, uploadUrl: upload.href } : null;
}

/** JSON 객체가 아니면 비어 있다. */
function fieldsOf(text: string): Record<string, unknown> {
  try {
    const body: unknown = JSON.parse(text);
    return typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
