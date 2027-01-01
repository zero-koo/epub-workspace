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

export async function colorOfUrl(url: string): Promise<BookColor | null> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  const { promise: gaveUp, resolve } = Promise.withResolvers<null>();
  const timer = setTimeout(resolve, PATIENCE_MS, null);
  image.src = url;
  try {
    return await Promise.race([image.decode().then(() => colorOfImage(image)), gaveUp]);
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
    return await colorOfUrl(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}
