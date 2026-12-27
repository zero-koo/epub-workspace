/** 서버의 버전이 뒤로 갔다. 생길 수 없는 일이라 번호만 남긴다(docs/ARCHITECTURE.md §9.2). */
export function reportVersionRegression(versions: { local: number; server: number }): void {
  // biome-ignore lint/suspicious/noConsole: 원고 없이 버전 번호만 적는 구조화된 로그다
  console.warn(JSON.stringify({ event: "editor.version_regressed", ...versions }));
}
