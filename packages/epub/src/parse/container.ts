import { attributeOf } from "@epub/xml";
import { archivePath } from "../epub-zip/path.js";
import { trimSpace } from "../space.js";
import {
  type Archive,
  type ArchiveFile,
  elementsNamed,
  readRequiredXml,
  readText,
} from "./archive.js";
import { EpubError } from "./error.js";

const PACKAGE_TYPE = "application/oebps-package+xml";

/** EPUB 인지 확인하고 패키지 문서를 찾는다. 패키지 문서가 여럿이면 첫 것이 기본이다. */
export function findPackage(archive: Archive): ArchiveFile {
  const mimetype = archive.find("mimetype");
  // 끝에 줄바꿈을 넣은 책이 많고 리더 앱은 모두 연다.
  if (!mimetype || trimSpace(readText(mimetype)?.text ?? "") !== "application/epub+zip") {
    throw new EpubError("not-epub");
  }
  const container = archive.find("META-INF/container.xml");
  const rootfiles = container ? [...elementsNamed("rootfile", readRequiredXml(container))] : [];
  const rootfile =
    rootfiles.find((element) => attributeOf(element, "media-type") === PACKAGE_TYPE) ??
    rootfiles[0];
  const path = rootfile && attributeOf(rootfile, "full-path");
  // `full-path` 는 URL 이 아니라 경로라서 퍼센트를 풀지 않는다.
  const found = path === undefined ? undefined : archive.find(archivePath(path));
  if (!found) {
    throw new EpubError("bad-container");
  }
  return found;
}
