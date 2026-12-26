import { appendFile, cp, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installToolchain, openToolchain } from "../src/index.js";

const INSTALLED = join(import.meta.dirname, "../.toolchain");

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "toolchain-test-"));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(folder, { recursive: true, force: true });
});

const copyInstalled = async () => {
  const home = join(folder, "copy");
  await cp(INSTALLED, home, { recursive: true, verbatimSymlinks: true });
  return home;
};

describe("openToolchain", () => {
  it("깔려 있지 않으면 무엇을 돌려야 하는지 알려 준다", async () => {
    await expect(openToolchain(join(folder, "none"))).rejects.toThrow(
      "pnpm --filter @epub/epub-validate toolchain",
    );
  });

  it("고정한 것과 같으면 연다", async () => {
    const home = await copyInstalled();
    const { java, jar } = await openToolchain(home);
    expect(java.startsWith(home)).toBe(true);
    expect(jar.startsWith(home)).toBe(true);
  });

  it.each([
    ["epubcheck 가 쓰는 jar 가 바뀜", "epubcheck-5.4.0/lib/guava-33.4.8-jre.jar", appendFile],
    ["epubcheck 에 파일이 늘어남", "epubcheck-5.4.0/lib/extra.jar", writeFile],
    ["JRE 에 파일이 늘어남", "jdk-25.0.5.1+2-jre/extra", writeFile],
  ])("고정한 sha256 과 다르면 열지 않는다: %s", async (_, file, change) => {
    const home = await copyInstalled();
    await change(join(home, file), "x");
    await expect(openToolchain(home)).rejects.toThrow("sha256");
  });
});

describe("installToolchain", () => {
  it("받은 파일의 sha256 이 다르면 아무것도 깔지 않는다", async () => {
    vi.stubGlobal("fetch", async () => new Response("다른 파일"));
    await expect(installToolchain(join(folder, "home"))).rejects.toThrow("sha256");
    await expect(readdir(folder)).resolves.toEqual([]);
  });

  it("이미 맞게 깔려 있으면 받지 않는다", async () => {
    const fetched = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetched);
    await installToolchain(INSTALLED);
    expect(fetched).not.toHaveBeenCalled();
  });
});
