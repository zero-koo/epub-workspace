/** Convex 가 작업자를 부르는 유일한 곳(ADR-0021). */

import { env } from "../_generated/server.js";

const TIMEOUT_MS = 30_000;
const TRAILING_SLASHES = /\/+$/u;

/** 공유 비밀을 붙여 보내고 HTTP 상태를 준다. 답이 없으면 0 이다. */
export type PostToWorker = (path: string, body: object) => Promise<number>;

/** 환경 변수가 하나라도 없으면 `null` 이다. */
export function connectWorker(): PostToWorker | null {
  const { WORKER_URL: url = "", WORKER_SECRET: secret = "" } = env;
  if (url === "" || secret === "") {
    return null;
  }
  return async (path, body) => {
    try {
      const { status } = await fetch(`${url.replace(TRAILING_SLASHES, "")}${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        // 따라가면 다른 곳에 토큰이나 서명 주소를 보낸다.
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return status;
    } catch {
      // 오류의 글에 주소나 헤더가 들어갈 수 있어 버린다.
      return 0;
    }
  };
}
