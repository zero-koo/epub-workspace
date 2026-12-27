/**
 * 백엔드 파일이 소유자 확인(ADR-0019)과 Blob 경계(ADR-0020)를 지키는지 본다.
 *
 * 공개 함수는 모듈을 실제로 불러 찾으므로 라이브러리가 만든 함수도 보인다. 나머지는 구문 트리로 본다.
 */

import type { GenericValidator } from "convex/values";
import { type ESTree, parseSync, Visitor } from "vite";

export interface BackendFile {
  /** `convex/` 에서 센 경로. 예: `cleanup/trash.ts` */
  path: string;
  source: string;
  module: Record<string, unknown>;
}

export interface AuditExceptions {
  wrapperFiles: readonly string[];
  unwrappedFunctions: readonly string[];
  checkedByConvex: readonly string[];
}

/** `convex/` 에서 던지는 `ConvexError` 의 코드. */
export interface ErrorCodes {
  /** 화면이 듣는 코드. */
  heardByScreen: readonly string[];
  /** 작업자만 듣는 코드. 던지는 파일마다 적어, 화면이 부르는 파일에서 던지면 걸리게 한다. */
  heardByWorker: Readonly<Record<string, readonly string[]>>;
  /** 글자로 적지 않은 코드. 자리(`파일: 소스`)마다 될 수 있는 값을 적는다. */
  computed: Readonly<Record<string, readonly string[]>>;
}

interface Import {
  from: string;
  /** 모듈을 통째로 가져오면 `*`, 이름 없이 가져오면 빈 글자다. */
  name: string;
  local: string;
}

const IDENTITY_FILE = "owner.ts";
const BLOB_FILE = "blobStore.ts";
const AUDIT_LOG_FILE = "audit.ts";

const PUBLIC_BUILDERS = /^(?:query|mutation|action|httpAction)(?:Generic)?$|^\*$/u;
const BUILDER_MODULE = /^convex\/server$|(?:^|\/)_generated\/server(?:\.[jt]s)?$/u;
const IDENTITY_READERS = /^(?:getUserIdentity|getAuthUserId)$/u;
const BLOB_PACKAGE = /^@vercel\/blob(?:\/|$)/u;
const ROW_CHANGERS = /^(?:patch|replace|delete)$/u;
const EXTENSION = /\.\w+$/u;
const JS_EXTENSION = /\.js$/u;
/** `components.auth` 와 `internal.auth` 는 신원이 아니라 함수의 이름이다. */
const FUNCTION_REFERENCES = ["components", "internal", "api"];

/**
 * 백엔드 파일을 모두 읽는다. Convex 가 만든 `_generated/` 는 뺀다.
 *
 * `auth.config.ts` 처럼 점이 둘인 파일은 Convex 가 함수로 올리지 않고 밖에서는 불러지지도 않아 소스만 본다.
 */
export async function backendFiles(): Promise<BackendFile[]> {
  const sources = import.meta.glob<string>(
    ["../convex/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}", "!../convex/_generated/**"],
    { query: "?raw", import: "default", eager: true },
  );
  const modules = import.meta.glob<Record<string, unknown>>([
    "../convex/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}",
    "!../convex/_generated/**",
    "!../convex/**/*.*.*",
  ]);
  return await Promise.all(
    Object.entries(sources).map(async ([path, source]) => ({
      path: path.replace("../convex/", ""),
      source,
      module: (await modules[path]?.()) ?? {},
    })),
  );
}

/** 밖에서 부를 수 있는 함수의 이름. `파일:이름` 모양이다. */
export function publicFunctions({ path, module }: Pick<BackendFile, "path" | "module">): string[] {
  return Object.entries(module)
    .filter(
      ([, value]) => typeof value === "function" && ("isPublic" in value || "isHttp" in value),
    )
    .map(([name]) => functionName(path, name));
}

/** `unloggedArgs` 가 남긴 인자의 검사기. Convex 에 검사를 맡긴 함수에는 없다. */
export const declaredArgs = (definition: unknown): GenericValidator | undefined =>
  (definition as { declaredArgs?: GenericValidator }).declaredArgs;

/** 작업자가 부르는 함수. 작업 토큰을 받는다. */
export function isJobFunction(definition: unknown): boolean {
  const args = declaredArgs(definition);
  return args?.kind === "object" && "jobId" in args.fields && "token" in args.fields;
}

const functionName = (path: string, name: string) => `${path.replace(EXTENSION, "")}:${name}`;

/** 어긴 곳을 `파일: 이유` 로 적어 돌려준다. */
export function audit(files: readonly BackendFile[], exceptions: AuditExceptions): string[] {
  const existing = files.flatMap(publicFunctions);
  return [
    ...files.flatMap((file) => auditFile(file, exceptions)),
    ...[...new Set([...exceptions.unwrappedFunctions, ...exceptions.checkedByConvex])]
      .filter((name) => !existing.includes(name))
      .map((name) => `${name}: 예외에 적혀 있지만 없는 공개 함수`),
  ];
}

/** 던지는 코드와 목록이 어긋난 곳. 목록에 없는 코드와, 목록에만 남은 코드를 모두 찾는다. */
export function auditErrorCodes(
  files: readonly Pick<BackendFile, "path" | "source">[],
  { heardByScreen, heardByWorker, computed }: ErrorCodes,
): string[] {
  const thrown = files.flatMap((file) =>
    readSource(file).thrownCodes.map((code) => ({ ...code, path: file.path })),
  );
  const workerCodes = Object.entries(heardByWorker).flatMap(([path, values]) =>
    values.map((code) => ({ path, code })),
  );
  const places = thrown.flatMap(({ path, source }) =>
    source === undefined ? [] : [`${path}: ${source}`],
  );
  const codes = [
    ...thrown.flatMap(({ path, code }) => (code === undefined ? [] : [{ path, code }])),
    ...Object.entries(computed).flatMap(([place, values]) =>
      values.map((code) => ({ path: place.slice(0, place.indexOf(": ")), code })),
    ),
  ];
  return [
    ...places
      .filter((place) => !Object.hasOwn(computed, place))
      .map((place) => `${place}: 될 수 있는 값을 적지 않은 오류 코드`),
    ...Object.keys(computed)
      .filter((place) => !places.includes(place))
      .map((place) => `${place}: 예외에 적혀 있지만 없는 자리`),
    ...codes
      .filter(
        ({ path, code }) => !(heardByScreen.includes(code) || heardByWorker[path]?.includes(code)),
      )
      .map(({ path, code }) => `${path}: 목록에 없는 오류 코드 ${code}`),
    ...heardByScreen
      .filter((code) => !codes.some((each) => each.code === code))
      .map((code) => `${code}: 목록에 있지만 던지지 않는 오류 코드`),
    ...workerCodes
      .filter(({ path, code }) => !codes.some((each) => each.path === path && each.code === code))
      .map(({ path, code }) => `${path}: ${code}: 목록에 있지만 던지지 않는 오류 코드`),
    ...workerCodes
      .filter(({ code }) => heardByScreen.includes(code))
      .map(({ path, code }) => `${path}: ${code}: 두 목록에 모두 있는 오류 코드`),
  ];
}

function auditFile(file: BackendFile, exceptions: AuditExceptions): string[] {
  const { path } = file;
  const facts = readSource(file);
  const violations = auditFunctions(file, facts, exceptions);

  const isWrapper = exceptions.wrapperFiles.includes(path);
  const excepted = publicFunctions(file).filter((name) =>
    exceptions.unwrappedFunctions.includes(name),
  );
  if (
    !isWrapper &&
    excepted.length === 0 &&
    facts.imports.some(({ from, name }) => BUILDER_MODULE.test(from) && PUBLIC_BUILDERS.test(name))
  ) {
    violations.push(`${path}: 래퍼 파일 밖에서 공개 함수 빌더를 가져옴`);
  }
  if (path !== IDENTITY_FILE && facts.readsIdentity) {
    violations.push(`${path}: ${IDENTITY_FILE} 밖에서 신원을 읽음`);
  }
  if (path !== BLOB_FILE && facts.imports.some(({ from }) => BLOB_PACKAGE.test(from))) {
    violations.push(`${path}: ${BLOB_FILE} 밖에서 @vercel/blob 을 가져옴`);
  }
  if (path !== AUDIT_LOG_FILE && path !== "schema.ts" && facts.namesAuditLog) {
    violations.push(`${path}: ${AUDIT_LOG_FILE} 밖에서 auditLog 를 다룸`);
  }
  if (path === AUDIT_LOG_FILE && facts.changesRows) {
    violations.push(`${path}: 추가만 하는 auditLog 를 고치거나 지움`);
  }
  return violations;
}

/** 공개 함수는 래퍼로 선언하고 인자를 `unloggedArgs` 로 검사한다. 두 규칙의 예외는 따로 적는다. */
function auditFunctions(
  file: BackendFile,
  facts: ReturnType<typeof readSource>,
  { wrapperFiles, unwrappedFunctions, checkedByConvex }: AuditExceptions,
): string[] {
  const { path, module } = file;
  const wrappers = facts.imports
    .filter(({ from }) => wrapperFiles.includes(resolveImport(path, from)))
    .map(({ local }) => local);
  const wrapped = facts.exportedCalls
    .filter(({ callee }) => wrappers.includes(callee))
    .map(({ name }) => functionName(path, name));

  return publicFunctions(file).flatMap((name) => {
    if (!(wrapped.includes(name) || unwrappedFunctions.includes(name))) {
      return [`${name}: 래퍼 없이 선언한 공개 함수`];
    }
    const isChecked = declaredArgs(module[name.split(":")[1] ?? ""]) !== undefined;
    return isChecked || checkedByConvex.includes(name)
      ? []
      : [`${name}: 어긋난 인자가 로그에 남는 공개 함수`];
  });
}

/** 상대 경로를 `convex/` 에서 센 경로로 바꾼다. 패키지 이름은 그대로 둔다. */
function resolveImport(path: string, from: string): string {
  return from.startsWith(".")
    ? new URL(from, `file:///${path}`).pathname.slice(1).replace(JS_EXTENSION, ".ts")
    : from;
}

/** 구문 트리에서 감사에 필요한 사실만 뽑는다. */
function readSource({ path, source }: Pick<BackendFile, "path" | "source">) {
  const { program, errors } = parseSync(path, source);
  if (errors.length > 0) {
    throw new Error(`${path} 를 읽지 못했다`, { cause: errors });
  }

  const imports: Import[] = [];
  const exportedCalls: { name: string; callee: string }[] = [];
  const thrownCodes: ThrownCode[] = [];
  let readsIdentity = false;
  let namesAuditLog = false;
  let changesRows = false;

  const importsWhole = (from: string) => imports.push({ from, name: "*", local: "" });

  new Visitor({
    ImportDeclaration(node) {
      if (node.importKind === "type") {
        return;
      }
      imports.push({ from: node.source.value, name: "", local: "" });
      for (const specifier of node.specifiers) {
        if (specifier.type !== "ImportSpecifier") {
          imports.push({ from: node.source.value, name: "*", local: specifier.local.name });
        } else if (specifier.importKind !== "type") {
          const name = nameOf(specifier.imported);
          imports.push({ from: node.source.value, name, local: specifier.local.name });
        }
      }
    },
    ImportExpression(node) {
      importsWhole(nameOf(node.source));
    },
    CallExpression({ callee, arguments: [target] }) {
      if (nameOf(callee) === "require" && target !== undefined) {
        importsWhole(nameOf(target));
      }
    },
    NewExpression({ callee, arguments: [data] }) {
      const name = callee.type === "MemberExpression" ? nameOf(callee.property) : nameOf(callee);
      const isRenamed = imports.some(
        (each) => each.name === "ConvexError" && each.local === name && name !== "",
      );
      if (name === "ConvexError" || isRenamed) {
        thrownCodes.push(codeOf(data, source));
      }
    },
    ExportAllDeclaration(node) {
      importsWhole(node.source.value);
    },
    ExportNamedDeclaration(node) {
      if (node.source !== null) {
        const from = node.source.value;
        imports.push(
          ...node.specifiers.map(({ local }) => ({ from, name: nameOf(local), local: "" })),
        );
      }
      for (const { id, init } of node.declaration?.type === "VariableDeclaration"
        ? node.declaration.declarations
        : []) {
        if (
          id.type === "Identifier" &&
          init?.type === "CallExpression" &&
          init.callee.type === "Identifier"
        ) {
          exportedCalls.push({ name: id.name, callee: init.callee.name });
        }
      }
    },
    ObjectPattern(node) {
      readsIdentity ||= node.properties.some(
        (property) => property.type === "Property" && nameOf(property.key) === "auth",
      );
      changesRows ||= node.properties.some(
        (property) => property.type === "Property" && ROW_CHANGERS.test(nameOf(property.key)),
      );
    },
    MemberExpression({ object, property }) {
      readsIdentity ||=
        nameOf(property) === "auth" &&
        !(object.type === "Identifier" && FUNCTION_REFERENCES.includes(object.name));
      changesRows ||= ROW_CHANGERS.test(nameOf(property));
    },
    Identifier({ name }) {
      readsIdentity ||= IDENTITY_READERS.test(name);
    },
    Literal({ value }) {
      namesAuditLog ||= value === "auditLog";
    },
    TemplateElement({ value }) {
      namesAuditLog ||= value.cooked === "auditLog";
    },
  }).visit(program);

  return { imports, exportedCalls, thrownCodes, readsIdentity, namesAuditLog, changesRows };
}

/** 글자로 적은 코드는 `code`, 실행해야 아는 코드는 그 자리의 `source` 다. */
type ThrownCode = { code: string; source?: never } | { code?: never; source: string };

function codeOf(data: ESTree.Node | undefined, source: string): ThrownCode {
  // 펼친 값이 코드를 덮을 수 있으면 실행해야 안다.
  const property =
    data?.type === "ObjectExpression" &&
    data.properties.every((each) => each.type !== "SpreadElement")
      ? data.properties.find((each) => each.type === "Property" && nameOf(each.key) === "code")
      : undefined;
  if (property?.type !== "Property") {
    return { source: data === undefined ? "" : source.slice(data.start, data.end) };
  }
  const { value } = property;
  const code = value.type === "Identifier" ? "" : nameOf(value);
  return code === "" ? { source: source.slice(value.start, value.end) } : { code };
}

/** 이름이나 고정된 글자. 실행해야 아는 것은 빈 글자다. */
function nameOf(node: ESTree.Node): string {
  if (node.type === "Identifier") {
    return node.name;
  }
  if (node.type === "TemplateLiteral") {
    return node.expressions.length === 0 ? (node.quasis[0]?.value.cooked ?? "") : "";
  }
  return node.type === "Literal" ? String(node.value) : "";
}
