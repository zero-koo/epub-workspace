/** 다른 곳에서 복사한 HTML 을 붙이기 전에 다듬는 일(docs/SCREENS.md §9.2). 서식은 스키마가 거른다. */

import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { notify } from "../../ui/notices.js";

/** 이 편집기가 복사한 HTML 에 ProseMirror 가 붙이는 표시. */
const OURS = "[data-pm-slice]";

export interface PastedHtml {
  html: string;
  /** 뺀 이미지의 수. */
  images: number;
}

/** `DOMParser` 가 만든 문서는 이미지를 요청하지 않고 스크립트를 돌리지 않는다. */
export function cleanHtml(html: string): PastedHtml {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  if (body.querySelector(OURS) !== null) {
    return { html, images: 0 };
  }
  const images = body.querySelectorAll("img");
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
  return { html: body.innerHTML, images: images.length };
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

export const CleanPaste = Extension.create({
  name: "cleanPaste",
  addProseMirrorPlugins() {
    let images = 0;
    /** 이미지 파일을 받는 확장이 먼저 듣는다. 파일로 들어갔으면 여기까지 오지 않는다. */
    const tell = (): boolean => {
      if (images > 0) {
        notify(`밖에 있는 이미지 ${images}장은 붙이지 않았습니다. 파일로 넣어 주세요.`);
      }
      images = 0;
      return false;
    };
    return [
      new Plugin({
        props: {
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
