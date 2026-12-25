/**
 * 백엔드가 로그를 남기는 유일한 곳(ADR-0024). 숫자만 받으므로 원고, 책 제목, 서명 주소가 로그에 들어가지 않는다.
 */
export function record(
  level: "info" | "error",
  event: "files.drift" | "files.delete_retries" | "files.delete_stuck",
  counts: Record<string, number>,
): void {
  // biome-ignore lint/suspicious/noConsole: Convex 의 로그 스트림은 console 로만 쓴다
  console[level](JSON.stringify({ event, ...counts }));
}
