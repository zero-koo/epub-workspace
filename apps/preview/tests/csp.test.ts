import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { localHeaders } from "../headers.js";
import { config } from "../vercel.js";

const ADR = resolve(
  import.meta.dirname,
  "../../../docs/adr/0013-preview-and-assets-live-on-separate-sites.md",
);
const HTTPS_ORIGIN = "https://[a-z0-9-]+(?:\\.[a-z0-9-]+)+";

const [rule] = config.headers ?? [];
const header = (key: string) => rule?.headers.find((entry) => entry.key === key)?.value;

/** ADR 의 정책. `<에셋 출처>` 처럼 적은 자리는 `https` 출처 하나만 받는다. 편집기의 주소는 아래에서 따로 본다. */
async function decidedPolicy(): Promise<RegExp> {
  const adr = await readFile(ADR, "utf8");
  const policy = /미리보기의 CSP 는 `(?<policy>[^`]+)`/u.exec(adr)?.groups?.policy ?? "";
  return new RegExp(`^${policy.replaceAll(/<[^>]+>/gu, HTTPS_ORIGIN)}$`, "u");
}

it("모든 주소에 ADR-0013 의 CSP 를 붙인다", async () => {
  expect(rule?.source).toBe("/(.*)");
  expect(header("Content-Security-Policy")).toMatch(await decidedPolicy());
  expect(header("X-Content-Type-Options")).toBe("nosniff");
});

it("ADR-0013 에 적은 편집기만 미리보기를 담을 수 있다", async () => {
  const adr = await readFile(ADR, "utf8");
  const { host } = /편집기는 `(?<host>[^`]+)` 이다/u.exec(adr)!.groups!;
  expect(header("Content-Security-Policy")).toMatch(
    new RegExp(`frame-ancestors https://${host}$`, "u"),
  );
});

it("로컬에서는 두 출처만 바뀐다", async () => {
  const local = localHeaders({ editor: "https://editor.example", assets: "https://files.example" });
  expect(local["Content-Security-Policy"]).toMatch(await decidedPolicy());
  expect(local["Content-Security-Policy"]).toContain("img-src https://files.example;");
  expect(local["Content-Security-Policy"]).toContain("frame-ancestors https://editor.example");
});
