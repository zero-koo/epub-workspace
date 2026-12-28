import { Buffer } from "node:buffer";
import type { Page } from "@playwright/test";

export interface DroppedFile {
  name: string;
  bytes: Uint8Array;
}

/** 파일을 끌고 화면 위에 온다. 놓는 함수를 준다. Playwright 에는 밖에서 파일을 끌어 오는 길이 없다. */
export async function dragOver(
  page: Page,
  { name, bytes }: DroppedFile,
): Promise<() => Promise<void>> {
  const dataTransfer = await page.evaluateHandle(
    ([fileName, base64]) => {
      const data = new DataTransfer();
      const content = Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0));
      data.items.add(new File([content], fileName, { type: "application/epub+zip" }));
      return data;
    },
    [name, Buffer.from(bytes).toString("base64")] as const,
  );
  const send = async (type: "dragover" | "drop") =>
    await page.evaluate(
      ([data, event]) => {
        document.body.dispatchEvent(
          new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer: data }),
        );
      },
      [dataTransfer, type] as const,
    );
  await send("dragover");
  return async () => await send("drop");
}
