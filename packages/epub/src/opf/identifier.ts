// biome-ignore-all lint/correctness/noNodejsModules: EPUB 을 만드는 작업자는 Node 에서 돈다(ADR-0021).
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

/** 바꾸면 이미 내보낸 책이 리더 앱에서 모두 다른 책이 된다. */
const NAMESPACE = Buffer.from("6b24d59ba0d94a04b1432ab5b495ecf5", "hex");

/** 프로젝트의 `dc:identifier`. 프로젝트 id 에서 계산한 UUIDv5(RFC 9562 §5.5)라 다시 내보내도 같다. */
export function bookIdentifier(projectId: string): string {
  const bytes = createHash("sha1").update(NAMESPACE).update(projectId).digest().subarray(0, 16);
  bytes.writeUInt8(0x50 + (bytes.readUInt8(6) % 0x10), 6);
  bytes.writeUInt8(0x80 + (bytes.readUInt8(8) % 0x40), 8);
  const hex = bytes.toString("hex");
  const groups = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20)];
  return `urn:uuid:${[...groups, hex.slice(20)].join("-")}`;
}
