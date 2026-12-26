import { fileURLToPath } from "node:url";
import { build, type Rolldown } from "vite";
import { expect, it } from "vitest";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));

/** 브라우저용으로 실제로 묶어, 묶음에 들어간 모듈과 밖에 남은 import 를 모은다. */
async function modulesOf(entry: string): Promise<string[]> {
  const modules: string[] = [];
  await build({
    configFile: false,
    logLevel: "silent",
    build: { write: false, lib: { entry: `${SRC}${entry}`, formats: ["es"] } },
    plugins: [
      {
        name: "collect-modules",
        generateBundle(_, bundle) {
          for (const output of Object.values(bundle)) {
            if (output.type === "chunk") {
              modules.push(...output.moduleIds, ...output.imports, ...output.dynamicImports);
            }
          }
        },
      } satisfies Rolldown.Plugin,
    ],
  });
  return modules;
}

const isOurs = (id: string) => id.startsWith(SRC);

it.each(["browser.ts", "index.ts"])(
  "%s 는 이 패키지 밖의 모듈을 끌어오지 않는다",
  async (entry) => {
    const modules = await modulesOf(entry);
    expect(modules).toContain(`${SRC}${entry === "browser.ts" ? entry : "tree.ts"}`);
    expect(modules.filter((id) => !isOurs(id))).toStrictEqual([]);
  },
);

it("node.ts 를 묶으면 Node 쪽 파서가 보인다", async () => {
  const modules = await modulesOf("node.ts");
  expect(modules.some((id) => id.includes("@rgrove/parse-xml"))).toBe(true);
});
