/** 픽스처의 챕터를 프레임 없이 연 미리보기 페이지에 그린다. */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { writeChapter } from "@epub/chapter";
import { parseEpub } from "@epub/epub";
import { nodeXmlAdapter } from "@epub/xml/node";
import type { Page } from "@playwright/test";
import type { RenderMessage } from "../src/messages.js";
import type { Sites } from "./sites.js";

const SYNTHETIC = resolve(import.meta.dirname, "../../../fixtures/synthetic");

export const BOOKS = ["with-ruby", "heavy-footnotes", "multi-chapter-korean"];
export const PLACES = ["first", "middle", "last"] as const;
export const THEMES = ["light", "dark"] as const;

/** 책의 첫, 가운데, 마지막 챕터. 챕터가 셋보다 적으면 같은 챕터가 나온다. */
export async function chapterAt(book: string, place: (typeof PLACES)[number]): Promise<string> {
  const parsed = await parseEpub(await readFile(`${SYNTHETIC}/${book}.epub`));
  const { chapters, language } = parsed.book;
  const last = chapters.length - 1;
  const chapter = chapters[{ first: 0, middle: Math.floor(last / 2), last }[place]]!;
  return writeChapter(chapter.doc, {
    xml: nodeXmlAdapter,
    title: chapter.title,
    language,
    imageSrc: (assetId) => assetId,
  });
}

/** 맨 위에서 열면 `parent` 가 자기 자신이라 페이지가 보낸 글을 받는다. */
export async function openChapter(
  page: Page,
  sites: Sites,
  message: Pick<RenderMessage, "xhtml" | "theme">,
): Promise<void> {
  await page.goto(sites.preview.origin);
  await page.evaluate((data) => postMessage(data, "*"), {
    type: "render",
    chapterId: "c1",
    ...message,
  });
  await page.waitForFunction(() => document.body.childElementCount > 0);
}
