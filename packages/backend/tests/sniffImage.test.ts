import { describe, expect, it } from "vitest";
import { type Sniffed, sniffImage } from "../convex/lib/sniffImage.js";
import {
  bytesOf,
  extendedWebp,
  gif,
  joined,
  jpeg,
  losslessWebp,
  png,
  pngOf,
  progressiveJpeg,
  webp,
  woff2,
} from "./sampleFiles.js";

const sniff = (bytes: Uint8Array) => sniffImage(new Uint8Array(bytes).buffer);

const RASTERS: [string, Uint8Array, Sniffed["contentType"]][] = [
  ["PNG", png, "image/png"],
  ["JPEG", jpeg, "image/jpeg"],
  ["EXIF 가 있는 점진 JPEG", progressiveJpeg, "image/jpeg"],
  ["GIF", gif, "image/gif"],
  ["손실 WebP", webp, "image/webp"],
  ["무손실 WebP", losslessWebp, "image/webp"],
  ["확장 WebP", extendedWebp, "image/webp"],
];

describe("형식과 화소 수", () => {
  it.each(RASTERS)("%s", (_name, bytes, contentType) => {
    expect(sniff(bytes)).toEqual({ contentType, pixels: 7 * 3 });
  });

  it("WOFF2 는 화소가 없다", () => {
    expect(sniff(woff2)).toEqual({ contentType: "font/woff2" });
  });

  it("32비트를 다 쓴 크기도 넘치지 않고 곱한다", () => {
    expect(sniff(pngOf(2 ** 32 - 1, 2 ** 31))).toEqual({
      contentType: "image/png",
      pixels: (2 ** 32 - 1) * 2 ** 31,
    });
  });

  it("WebP 의 가장 큰 크기를 읽는다", () => {
    const lossless = losslessWebp.slice();
    lossless.set([0xff, 0xff, 0xff, 0x0f], 21);
    const extended = extendedWebp.slice();
    extended.set([0xff, 0xff, 0xff, 0, 0, 0], 24);

    expect(sniff(lossless)).toMatchObject({ pixels: 16_384 * 16_384 });
    expect(sniff(extended)).toMatchObject({ pixels: 2 ** 24 });
  });

  it("손실 WebP 의 확대 비율은 크기에 넣지 않는다", () => {
    const scaled = webp.slice();
    scaled.set([7, 0b0100_0000, 3, 0b1000_0000], 26);

    expect(sniff(scaled)).toEqual({ contentType: "image/webp", pixels: 21 });
  });

  it("JPEG 의 허프만 표가 크기보다 먼저 와도 크기로 읽지 않는다", () => {
    const table = bytesOf("\u00FF\u00C4\u0000\u0009\u0000\u00FF\u00FF\u00FF\u00FF\u00FF\u00FF");
    const tableFirst = joined(jpeg.subarray(0, 2), table, jpeg.subarray(2));

    expect(sniff(tableFirst)).toEqual({ contentType: "image/jpeg", pixels: 21 });
  });

  it("JPEG 의 표식 앞을 채운 0xFF 를 건너뛴다", () => {
    const padded = joined(jpeg.subarray(0, 2), bytesOf("\u00FF\u00FF"), jpeg.subarray(2));

    expect(sniff(padded)).toEqual({ contentType: "image/jpeg", pixels: 21 });
  });
});

describe("잘린 파일", () => {
  it.each(RASTERS)("%s 는 어디서 잘려도 예외 없이, 다 읽은 크기만 답한다", (_name, bytes) => {
    const whole = sniff(bytes);
    const unknownSize = { contentType: whole!.contentType, pixels: null };

    for (let length = 0; length < bytes.length; length += 1) {
      expect([null, unknownSize, whole]).toContainEqual(sniff(bytes.subarray(0, length)));
    }
  });

  it.each([
    ["PNG", png, 8],
    ["JPEG", jpeg, 3],
    ["GIF", gif, 6],
    ["WebP", webp, 12],
  ])("%s 의 매직 바이트만 있으면 크기를 모른다", (_name, bytes, length) => {
    expect(sniff(bytes.subarray(0, length))).toMatchObject({ pixels: null });
    expect(sniff(bytes.subarray(0, length - 1))).toBeNull();
  });

  it("헤더만 있는 PNG 는 크기까지 읽는다. 뒤의 내용은 보지 않는다", () => {
    expect(sniff(png.subarray(0, 33))).toEqual({ contentType: "image/png", pixels: 21 });
  });

  it("빈 파일은 아는 형식이 아니다", () => {
    expect(sniff(new Uint8Array())).toBeNull();
  });
});

describe("크기를 알 수 없는 파일", () => {
  it("너비나 높이가 0 이면 크기를 모른다", () => {
    expect(sniff(pngOf(0, 3))).toMatchObject({ pixels: null });
    expect(sniff(pngOf(7, 0))).toMatchObject({ pixels: null });
  });

  it("PNG 의 첫 조각이 IHDR 이 아니면 크기를 모른다", () => {
    const wrong = png.slice();
    wrong.set(bytesOf("tEXt"), 12);

    expect(sniff(wrong)).toMatchObject({ pixels: null });
  });

  it("JPEG 의 그림이 크기보다 먼저 나오면 크기를 모른다", () => {
    const scanFirst = joined(bytesOf("\u00FF\u00D8\u00FF\u00DA\u0000\u0002"), jpeg.subarray(2));

    expect(sniff(scanFirst)).toMatchObject({ pixels: null });
  });

  it("길이가 0 인 조각이 이어져도 끝난다", () => {
    const stuck = joined(bytesOf("\u00FF\u00D8"), bytesOf("\u00FF\u00E0\u0000\u0000").slice());

    expect(sniff(joined(stuck, new Uint8Array(100)))).toMatchObject({ pixels: null });
  });
});

describe("HTML 이 섞인 파일", () => {
  const html = bytesOf("<!doctype html><script>alert(1)</script>");

  it("PNG 뒤에 HTML 이 붙어도 PNG 로만 본다", () => {
    expect(sniff(joined(png, html))).toEqual({ contentType: "image/png", pixels: 21 });
  });

  it("HTML 이 먼저 오면 뒤에 PNG 가 있어도 이미지가 아니다", () => {
    expect(sniff(joined(html, png))).toBeNull();
    expect(sniff(joined(bytesOf(" "), png))).toBeNull();
  });

  it("매직 바이트 바로 뒤가 HTML 이면 크기를 모른다", () => {
    expect(sniff(joined(png.subarray(0, 8), html))).toEqual({
      contentType: "image/png",
      pixels: null,
    });
  });
});

it.each([
  ["SVG", "<svg xmlns='http://www.w3.org/2000/svg'/>"],
  ["WAV 인 RIFF", "RIFF\u0000\u0000\u0000\u0000WAVEfmt "],
  ["WOFF1", "wOFF\u0000\u0001\u0000\u0000"],
  ["TTF", "\u0000\u0001\u0000\u0000"],
  ["OTF", "OTTO"],
  ["BMP", "BM\u0000\u0000"],
])("%s 는 아는 형식이 아니다", (_name, text) => {
  expect(sniff(bytesOf(text.padEnd(64, "\u0000")))).toBeNull();
});
