// biome-ignore-all lint/correctness/noNodejsModules: 빌드할 때 Node 에서 돈다
import { createHash } from "node:crypto";
// biome-ignore lint/correctness/useImportExtensions: Node 가 이 파일을 바로 돌린다. Node 는 `.js` 를 `.ts` 로 바꿔 찾지 않는다
import { type CspSources, cspText } from "../csp.ts";

const INLINE_SCRIPT = /<script(?![^>]*\ssrc=)[^>]*>(?<code>.*?)<\/script>/gsu;
const CHARSET = /<head><meta charset="utf-8"\/?>/iu;

/** 셸의 인라인 스크립트를 모두 해시로 허용하는 CSP 를 `<head>` 의 맨 앞에 적는다. */
export function withCsp(shell: string, sources: Omit<CspSources, "scriptHashes">): string {
  // `<meta>` 의 정책은 그 뒤에 오는 것에만 걸린다. 앞에는 글자 집합만 둔다.
  const [head] = CHARSET.exec(shell) ?? [];
  if (head === undefined) {
    throw new Error("셸의 <head> 가 글자 집합으로 시작하지 않아 CSP 를 적을 자리가 없습니다.");
  }
  const scriptHashes = [...shell.matchAll(INLINE_SCRIPT)].map(
    ({ groups }) =>
      `sha256-${createHash("sha256")
        .update(groups?.code ?? "")
        .digest("base64")}`,
  );
  const policy = cspText({ ...sources, scriptHashes });
  return shell.replace(
    head,
    () => `${head}<meta http-equiv="Content-Security-Policy" content="${policy}"/>`,
  );
}
