/**
 * 올라온 파일의 앞부분으로 형식과 화소 수를 알아낸다(docs/ARCHITECTURE.md §8.1). 정해진 위치의 바이트만 읽고
 * 디코드하지 않는다.
 */

import { type Infer, v } from "convex/values";
import { literals } from "convex-helpers/validators";

/** `pixels` 가 `null` 이면 형식은 맞지만 크기가 앞부분에 없거나 0 이다. */
export const sniffedValidator = v.union(
  v.object({
    contentType: literals("image/png", "image/jpeg", "image/webp", "image/gif"),
    pixels: v.union(v.number(), v.null()),
  }),
  v.object({ contentType: literals("font/woff2", "image/svg+xml") }),
);
export type Sniffed = Infer<typeof sniffedValidator>;

/** 작업자가 정화해 적은 SVG 의 처음. 정화하지 않은 SVG 는 알아보지 않는다. */
const SANITIZED_SVG = '<?xml version="1.0" encoding="UTF-8"?>\n<svg';

/** 아는 형식이 아니면 `null` 이다. */
export function sniffImage(prefix: ArrayBuffer): Sniffed | null {
  const view = new DataView(prefix);
  if (hasText(view, 0, "\u0089PNG\r\n\u001A\n")) {
    return { contentType: "image/png", pixels: pngPixels(view) };
  }
  if (hasText(view, 0, "\u00FF\u00D8\u00FF")) {
    return { contentType: "image/jpeg", pixels: jpegPixels(view) };
  }
  if (hasText(view, 0, "RIFF") && hasText(view, 8, "WEBP")) {
    return { contentType: "image/webp", pixels: webpPixels(view) };
  }
  if (hasText(view, 0, "GIF87a") || hasText(view, 0, "GIF89a")) {
    return { contentType: "image/gif", pixels: gifPixels(view) };
  }
  if (hasText(view, 0, "wOF2")) {
    return { contentType: "font/woff2" };
  }
  return hasText(view, 0, SANITIZED_SVG) ? { contentType: "image/svg+xml" } : null;
}

/** 글자 하나를 바이트 하나로 견준다. 파일이 거기서 끝나면 `false` 다. */
const hasText = (view: DataView, offset: number, text: string): boolean =>
  view.byteLength >= offset + text.length &&
  Array.from(text).every(
    (character, index) => view.getUint8(offset + index) === character.charCodeAt(0),
  );

const area = (width: number, height: number): number | null => width * height || null;

function pngPixels(view: DataView): number | null {
  const isHeader = view.byteLength >= 24 && view.getUint32(8) === 13 && hasText(view, 12, "IHDR");
  return isHeader ? area(view.getUint32(16), view.getUint32(20)) : null;
}

function gifPixels(view: DataView): number | null {
  return view.byteLength >= 10 ? area(view.getUint16(6, true), view.getUint16(8, true)) : null;
}

/** 14비트로 적은 변의 길이가 갖는 값의 수. */
const SIDE_14_BITS = 2 ** 14;

function webpPixels(view: DataView): number | null {
  if (view.byteLength < 30) {
    return null;
  }
  // 손실 압축. 위의 두 비트는 확대 비율이다.
  if (hasText(view, 12, "VP8 ") && hasText(view, 23, "\u009D\u0001\u002A")) {
    return area(view.getUint16(26, true) % SIDE_14_BITS, view.getUint16(28, true) % SIDE_14_BITS);
  }
  // 무손실. 1을 뺀 너비와 높이가 14비트씩 이어진다.
  if (hasText(view, 12, "VP8L") && hasText(view, 20, "\u002F")) {
    const sides = view.getUint32(21, true);
    return area((sides % SIDE_14_BITS) + 1, (Math.floor(sides / SIDE_14_BITS) % SIDE_14_BITS) + 1);
  }
  // 확장. 1을 뺀 너비와 높이가 24비트씩이다.
  if (hasText(view, 12, "VP8X")) {
    return area(uint24(view, 24) + 1, uint24(view, 27) + 1);
  }
  return null;
}

const uint24 = (view: DataView, offset: number) =>
  view.getUint16(offset, true) + view.getUint8(offset + 2) * 2 ** 16;

/** 크기를 가진 표식(SOF)은 0xC0~0xCF 이고, 그 가운데 이 셋은 다른 것이다. */
const NOT_FRAME_MARKERS = [0xc4, 0xc8, 0xcc];
const START_OF_SCAN = 0xda;

/** 크기 앞에 EXIF 나 색 프로파일이 얼마든지 올 수 있어 조각을 차례로 건너뛴다. */
function jpegPixels(view: DataView): number | null {
  let offset = 2;
  while (offset + 9 <= view.byteLength && view.getUint8(offset) === 0xff) {
    const marker = view.getUint8(offset + 1);
    if (marker === 0xff) {
      // 표식 앞을 0xFF 로 채울 수 있다.
      offset += 1;
    } else if (marker >= 0xc0 && marker <= 0xcf && !NOT_FRAME_MARKERS.includes(marker)) {
      return area(view.getUint16(offset + 7), view.getUint16(offset + 5));
    } else if (marker === START_OF_SCAN) {
      return null;
    } else {
      offset += 2 + view.getUint16(offset + 2);
    }
  }
  return null;
}
