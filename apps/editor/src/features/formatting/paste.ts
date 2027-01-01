/** 다른 곳에서 복사한 HTML 을 붙이기 전에 다듬는 일(docs/SCREENS.md §9.2). 서식은 스키마가 거른다. */

import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { notify } from "../../ui/notices.js";
import { readAlign } from "./alignment.js";

/** ProseMirror 편집기가 복사한 HTML 에 붙는 표시. 다른 사이트의 편집기도 붙인다. */
const SLICE = "[data-pm-slice]";
/** 이 편집기가 쓰는 본문 이미지. 안의 `<img>` 는 대체 텍스트만 읽는다. */
const OUR_IMAGE = "figure[data-asset]";

export interface PastedHtml {
  html: string;
  /** 뺀 이미지의 수. */
  images: number;
}

/** `DOMParser` 가 만든 문서는 이미지를 요청하지 않고 스크립트를 돌리지 않는다. */
export function cleanHtml(html: string): PastedHtml {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  const isSlice = body.querySelector(SLICE) !== null;
  const images = [...body.querySelectorAll("img")].filter(
    (image) => !isSlice || image.closest(OUR_IMAGE) === null,
  );
  for (const image of images) {
    image.remove();
  }
  for (const wrapper of body.querySelectorAll<HTMLElement>("b")) {
    // Google 문서는 글 전체를 굵지 않은 `<b>` 로 감싼다. 그 안에서는 블록 사이의 줄바꿈이 빈칸 문단이 된다.
    if (wrapper.style.fontWeight === "normal") {
      wrapper.replaceWith(...wrapper.childNodes);
    }
  }
  for (const cell of body.querySelectorAll("td, th")) {
    // 그대로 두면 한 줄의 칸들이 띄어쓰기도 없이 이어진다.
    const block = document.createElement("div");
    block.append(...cell.childNodes);
    cell.replaceWith(block);
  }
  for (const ruby of body.querySelectorAll("ruby")) {
    splitRuby(ruby);
  }
  for (const ruby of body.querySelectorAll("ruby")) {
    joinRuby(ruby);
  }
  if (!isSlice) {
    for (const container of body.querySelectorAll<HTMLElement>(CONTAINERS)) {
      if (readAlign(container) !== null) {
        wrapLines(container);
      }
    }
  }
  return { html: body.innerHTML, images: images.length };
}

/** 글을 `<p>` 없이 바로 담기도 하는 요소. */
const CONTAINERS = "div, center, section, article, blockquote, li, h4, h5, h6";
const BLOCKS = `${CONTAINERS}, p, h1, h2, h3, ul, ol, dl, table, figure, pre, hr, aside`;

/** ProseMirror 는 `<p>` 없는 글의 문단을 스스로 만들고 정렬을 읽지 않는다. 문단을 적어 두면 읽는다. */
function wrapLines(container: HTMLElement): void {
  let line: HTMLElement | null = null;
  for (const child of [...container.childNodes]) {
    const isBlock =
      child instanceof Element && (child.matches(BLOCKS) || child.querySelector(BLOCKS) !== null);
    if (isBlock) {
      line = null;
    } else if (line !== null) {
      line.append(child);
    } else if (child instanceof Element || child.textContent?.trim()) {
      line = document.createElement("p");
      child.replaceWith(line);
      line.append(child);
    }
  }
}

/** 글자마다 읽기가 있는 루비(`東とう京きょう`)를 읽기마다 하나로 가른다. 스키마는 루비 하나에서 읽기를 하나만 읽는다. */
function splitRuby(ruby: Element): void {
  if (ruby.querySelectorAll(":scope > rt").length < 2) {
    return;
  }
  const parts: Element[] = [];
  let part = document.createElement("ruby");
  for (const child of [...ruby.childNodes]) {
    part.append(child);
    if (child.nodeName === "RT") {
      parts.push(part);
      part = document.createElement("ruby");
    }
  }
  ruby.replaceWith(...parts, ...part.childNodes);
}

const readingOf = (ruby: Element | null): string => ruby?.querySelector("rt")?.textContent ?? "";

/** 읽기가 같은 루비가 맞붙어 있으면 읽기도 잇는다(docs/ARCHITECTURE.md §5.4). 그대로 두면 루비 하나가 되며 읽기를 잃는다. */
function joinRuby(ruby: Element): void {
  const reading = readingOf(ruby);
  if (reading === "") {
    return;
  }
  let joined = reading;
  for (
    let next = ruby.nextSibling;
    next instanceof Element && next.nodeName === "RUBY" && readingOf(next) === reading;
    next = ruby.nextSibling
  ) {
    for (const extra of next.querySelectorAll("rt, rp")) {
      extra.remove();
    }
    ruby.append(...next.childNodes);
    next.remove();
    joined += reading;
  }
  ruby.querySelector("rt")?.replaceChildren(joined);
}

export const CleanPaste = Extension.create({
  name: "cleanPaste",
  addProseMirrorPlugins() {
    let images = 0;
    /** 이미지 파일을 받는 확장이 먼저 듣는다. 파일로 들어갔으면 여기까지 오지 않는다. */
    const tell = (): boolean => {
      if (images > 0) {
        notify(`밖에 있는 이미지 ${images}장은 붙이지 않았습니다. 파일로 넣어 주세요.`);
      }
      return false;
    };
    /** 앞의 것을 다른 확장이 파일로 받았으면 센 것이 남아 있다. */
    const reset = (): boolean => {
      images = 0;
      return false;
    };
    return [
      new Plugin({
        props: {
          handleDOMEvents: { paste: reset, drop: reset },
          transformPastedHTML: (html) => {
            const cleaned = cleanHtml(html);
            ({ images } = cleaned);
            return cleaned.html;
          },
          handlePaste: tell,
          handleDrop: tell,
        },
      }),
    ];
  },
});
