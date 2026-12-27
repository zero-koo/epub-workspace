/** CSP 가 ADR-0027 결정 5의 표와 같은지, 셸의 인라인 스크립트를 빠짐없이 허용하는지 본다. */

import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { cspDirectives } from "../csp.js";
import { withCsp } from "../scripts/shellCsp.js";
import { tableIn } from "./markdownTable.js";

const BLOB = "https://store.private.blob.vercel-storage.com";
const PREVIEW = "https://preview.example";
const SOURCES = {
  convexUrl: "https://happy-animal-123.convex.cloud",
  blobOrigin: BLOB,
  previewOrigin: PREVIEW,
};
const ADR = "adr/0027-editor-ui-uses-base-ui-and-tailwind-tokens.md";

/** 표가 말로 적은 자리의 값. */
const PLACES: Record<string, string> = {
  sha256: "'sha256-abc='",
  "https://<배포>.convex.cloud": "https://happy-animal-123.convex.cloud",
  "wss://<배포>.convex.cloud": "wss://happy-animal-123.convex.cloud",
  "<Blob 저장소의 출처>": BLOB,
  "<미리보기 출처>": PREVIEW,
};

const quoted = (cell: string) =>
  [...cell.matchAll(/`(?<value>[^`]+)`/gu)].map(({ groups }) => groups?.value ?? "");

const sha256 = (code: string) => `sha256-${createHash("sha256").update(code).digest("base64")}`;

it("지시어마다 ADR-0027 의 표와 같다", () => {
  const documented = tableIn(ADR, "지시어")
    .slice(1)
    .flatMap(([names = "", values = ""]) => {
      const sources = quoted(values)
        .flatMap((value) => (value in PLACES ? [value] : value.split(/ (?!저장소의|출처)/u)))
        .map((value) => PLACES[value] ?? value);
      return quoted(names).map((name) => [name, sources.toSorted()]);
    });
  const ours = Object.entries(cspDirectives({ ...SOURCES, scriptHashes: ["sha256-abc="] }));

  expect(Object.fromEntries(ours.map(([name, values]) => [name, values.toSorted()]))).toEqual(
    Object.fromEntries(documented),
  );
});

it("로컬 Convex 에는 http 와 ws 로 붙는다", () => {
  const { "connect-src": connect } = cspDirectives({
    ...SOURCES,
    convexUrl: "http://127.0.0.1:3210",
    scriptHashes: [],
  });

  expect(connect).toContain("http://127.0.0.1:3210");
  expect(connect).toContain("ws://127.0.0.1:3210");
});

it("인라인 스크립트마다 해시를 적고 파일로 된 스크립트는 넘어간다", () => {
  const shell = withCsp(
    `<html><head><meta charSet="utf-8"/><script>one("$&")</script></head><body><script data-x="">two()
</script><script type="module" src="/a.js"></script></body></html>`,
    SOURCES,
  );

  expect(shell).toContain(
    '<head><meta charSet="utf-8"/><meta http-equiv="Content-Security-Policy" content="',
  );
  expect(shell).toContain(`script-src 'self' '${sha256('one("$&")')}' '${sha256("two()\n")}';`);
});

it("정책보다 앞에 다른 것이 오면 빌드가 실패한다", () => {
  expect(() =>
    withCsp('<head><script>early()</script><meta charset="utf-8"/></head>', SOURCES),
  ).toThrow("CSP");
});
