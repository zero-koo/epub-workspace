import { trimSpace } from "./space.js";

/** `href` 가 가리키는 곳. `file` 의 `path` 는 아카이브 안 경로다. `readZip` 처럼 유니코드 정규형을 바꾸지 않는다. */
export type HrefTarget =
  | { kind: "file"; path: string; fragment?: string }
  /** 스킴이 있거나 `//` 로 시작한다. */
  | { kind: "remote" }
  /** 아카이브 밖이나 루트를 가리키거나, 절대 경로이거나, 역슬래시가 있다. */
  | { kind: "unsafe" };

const HREF = /^(?<path>[^?#]*)(?:\?[^#]*)?(?:#(?<fragment>.*))?$/su;
const REMOTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu;
const SEPARATOR = /[/\\]/u;

/** `from` 파일에 적힌 `href` 를 푼다. `from` 은 아카이브 안 경로다. */
export function resolveHref(from: string, href: string): HrefTarget {
  const trimmed = trimSpace(href);
  if (REMOTE.test(trimmed)) {
    return { kind: "remote" };
  }
  const { path = "", fragment } = HREF.exec(trimmed)?.groups ?? {};
  const resolved = path === "" ? from : resolvePath(from, path);
  if (resolved === undefined) {
    return { kind: "unsafe" };
  }
  return {
    kind: "file",
    path: resolved,
    ...(fragment !== undefined && { fragment: percentDecode(fragment) }),
  };
}

function resolvePath(from: string, path: string): string | undefined {
  if (path.startsWith("/")) {
    return undefined;
  }
  const resolved = from.split("/").slice(0, -1);
  // 나눈 뒤에 풀어야 `%2F` 가 폴더를 만들지 않고, 푼 뒤에 봐야 `%2e%2e` 가 `..` 로 걸린다.
  for (const segment of path.split("/").map(percentDecode)) {
    if (SEPARATOR.test(segment) || (segment === ".." && resolved.length === 0)) {
      return undefined;
    }
    if (segment === "..") {
      resolved.pop();
    } else if (segment !== "" && segment !== ".") {
      resolved.push(segment);
    }
  }
  return resolved.length === 0 ? undefined : resolved.join("/");
}

/** 잘못 적은 `%` 는 글자 그대로 둔다. `100%.xhtml` 을 인코딩하지 않고 적은 책이 있다. */
function percentDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** `from` 파일에 적을, `to` 파일을 가리키는 상대 주소. 둘 다 아카이브 안 경로다. */
export function relativeHref(from: string, to: string): string {
  const folders = from.split("/").slice(0, -1);
  const segments = to.split("/");
  const differing = folders.findIndex(
    (folder, index) => index === segments.length - 1 || folder !== segments[index],
  );
  const shared = differing === -1 ? folders.length : differing;
  return [
    ...folders.slice(shared).map(() => ".."),
    ...segments.slice(shared).map(encodeURIComponent),
  ].join("/");
}
