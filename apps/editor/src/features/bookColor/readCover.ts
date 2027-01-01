/** 표지의 그림에서 색을 읽는다. 읽지 못하면 던지지 않고 `null` 을 준다. */

import type { BookColor } from "@epub/backend/convex/lib/bookColors.js";
import { colorOfPixels } from "./palette.js";

/** 대표 색에는 이만하면 된다. 비율은 상관없어 그림을 이 칸에 맞춰 누른다. */
const WIDTH = 32;
const HEIGHT = 48;
/** 멈춘 그림 하나가 화면의 색이나 표지 저장을 붙잡지 않게 한다. */
const PATIENCE_MS = 5000;

/** 이미 열린 그림. 다른 출처의 것이면 `crossOrigin` 을 주고 열었어야 읽힌다. */
export function colorOfImage(image: HTMLImageElement): BookColor | null {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (context === null || image.naturalWidth === 0) {
      return null;
    }
    context.drawImage(image, 0, 0, WIDTH, HEIGHT);
    return colorOfPixels(context.getImageData(0, 0, WIDTH, HEIGHT).data);
  } catch {
    return null;
  }
}

/** 주소를 받는 시간까지 함께 센다. */
export async function colorOfUrl(getUrl: () => Promise<string>): Promise<BookColor | null> {
  const read = async () => {
    const url = await getUrl();
    const image = new Image();
    image.crossOrigin = "anonymous";
    // `decode()` 는 쓰지 않는다. 리눅스의 WebKit 에서 머리말만 있는 그림을 만나면 끝나지 않는다.
    const loaded = new Promise((open, fail) => {
      image.addEventListener("load", open);
      image.addEventListener("error", fail);
    });
    image.src = url;
    await loaded;
    return colorOfImage(image);
  };
  const { promise: gaveUp, resolve } = Promise.withResolvers<null>();
  const timer = setTimeout(resolve, PATIENCE_MS, null);
  try {
    return await Promise.race([read(), gaveUp]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 작가가 고른 파일. 올리기 전에 이 기기에서 읽는다. */
export async function colorOfFile(file: File): Promise<BookColor | null> {
  const url = URL.createObjectURL(file);
  try {
    return await colorOfUrl(async () => await Promise.resolve(url));
  } finally {
    URL.revokeObjectURL(url);
  }
}
