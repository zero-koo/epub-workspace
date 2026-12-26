import { validateFileName } from "yauzl";
import { ZipError } from "./error.js";

/** `a/./b` 와 `a//b` 를 `a/b` 로 정리한다. 아카이브 루트를 벗어날 수 있는 경로와 역슬래시는 거절한다. */
export function archivePath(name: string): string {
  const path = name
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".")
    .join("/");
  // yauzl 의 오류 메시지에는 파일 이름이 있어 버린다.
  // 정리한 뒤에도 본다. `./C:/a` 는 정리하면 절대 경로가 된다.
  if (path === "" || validateFileName(name) !== null || validateFileName(path) !== null) {
    throw new ZipError("unsafe-path");
  }
  return path;
}

/** 한글을 NFC 로 적은 이름과 NFD 로 적은 이름은 화면에서 같고 macOS 에서는 같은 파일이다. */
export function claimPath(claimed: Set<string>, path: string): void {
  const key = path.normalize("NFC");
  if (claimed.has(key)) {
    throw new ZipError("duplicate-path");
  }
  claimed.add(key);
}
