/**
 * 백엔드 파일이 소유자 확인(ADR-0019)과 Blob 경계(ADR-0020)를 지키는지 본다.
 *
 * 공개 함수는 모듈을 실제로 불러 찾으므로 라이브러리가 만든 함수도 보인다. 나머지는 구문 트리로 본다.
 */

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
}

interface Import {
  from: string;
  /** 모듈을 통째로 가져오면 `*`, 이름 없이 가져오면 빈 글자다. */
  name: string;
  local: string;
}

const IDENTITY_FILE = "owner.ts";
const BLOB_FILE = "blobStore.ts";
const AUDIT_LOG_FILES = ["audit.ts", "schema.ts"];

const PUBLIC_BUILDERS = /^(?:query|mutation|action|httpAction)(?:Generic)?$|^\*$/u;
const BUILDER_MODULE = /^convex\/server$|(?:^|\/)_generated\/server(?:\.[jt]s)?$/u;
const IDENTITY_READERS = /^(?:getUserIdentity|getAuthUserId)$/u;
const BLOB_PACKAGE = /^@vercel\/blob(?:\/|$)/u;
const EXTENSION = /\.\w+$/u;
const JS_EXTENSION = /\.js$/u;
/** `components.auth` 와 `internal.auth` 는 신원이 아니라 함수의 이름이다. */
const FUNCTION_REFERENCES = ["components", "internal", "api"];

/** 백엔드 파일을 모두 읽는다. Convex 가 만든 `_generated/` 는 뺀다. */
export async function backendFiles(): Promise<BackendFile[]> {
  const sources = import.meta.glob<string>(
    ["../convex/**/*.{ts,tsx,js,jsx,mjs}", "!../convex/_generated/**"],
    { query: "?raw", import: "default", eager: true },
  );
  const modules = import.meta.glob<Record<string, unknown>>([
    "../convex/**/*.{ts,tsx,js,jsx,mjs}",
    "!../convex/_generated/**",
  ]);
  return await Promise.all(
    Object.entries(modules).map(async ([path, load]) => ({
      path: path.replace("../convex/", ""),
      source: sources[path] ?? "",
      module: await load(),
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

const functionName = (path: string, name: string) => `${path.replace(EXTENSION, "")}:${name}`;

/** 어긴 곳을 `파일: 이유` 로 적어 돌려준다. */
export function audit(files: readonly BackendFile[], exceptions: AuditExceptions): string[] {
  const existing = files.flatMap(publicFunctions);
  return [
    ...files.flatMap((file) => auditFile(file, exceptions)),
    ...exceptions.unwrappedFunctions
      .filter((name) => !existing.includes(name))
      .map((name) => `${name}: 예외에 적혀 있지만 없는 공개 함수`),
  ];
}

function auditFile(file: BackendFile, exceptions: AuditExceptions): string[] {
  const { path } = file;
  const facts = readSource(file);
  const violations: string[] = [];

  const isWrapper = exceptions.wrapperFiles.includes(path);
  const functions = publicFunctions(file);
  const excepted = functions.filter((name) => exceptions.unwrappedFunctions.includes(name));
  const wrappers = facts.imports
    .filter(({ from }) => exceptions.wrapperFiles.includes(resolveImport(path, from)))
    .map(({ local }) => local);
  const wrapped = facts.exportedCalls
    .filter(({ callee }) => wrappers.includes(callee))
    .map(({ name }) => functionName(path, name));

  for (const name of functions) {
    if (!(wrapped.includes(name) || excepted.includes(name))) {
      violations.push(`${name}: 래퍼 없이 선언한 공개 함수`);
    }
  }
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
  if (!AUDIT_LOG_FILES.includes(path) && facts.namesAuditLog) {
    violations.push(`${path}: audit.ts 밖에서 auditLog 를 다룸`);
  }
  return violations;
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
  const libraryResults = new Set<ESTree.Node>();
  let readsIdentity = false;
  let namesAuditLog = false;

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
      if (node.source.type === "Literal") {
        importsWhole(String(node.source.value));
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
    VariableDeclarator({ id, init }) {
      // 인증 라이브러리의 설정 함수가 돌려준 `auth` 는 `ctx.auth` 가 아니다.
      if (init?.type === "CallExpression") {
        libraryResults.add(id);
      }
    },
    ObjectPattern(node) {
      readsIdentity ||=
        !libraryResults.has(node) &&
        node.properties.some(
          (property) => property.type === "Property" && nameOf(property.key) === "auth",
        );
    },
    MemberExpression({ object, property }) {
      readsIdentity ||=
        nameOf(property) === "auth" &&
        !(object.type === "Identifier" && FUNCTION_REFERENCES.includes(object.name));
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

  return { imports, exportedCalls, readsIdentity, namesAuditLog };
}

function nameOf(node: ESTree.Node): string {
  if (node.type === "Identifier") {
    return node.name;
  }
  return node.type === "Literal" ? String(node.value) : "";
}
