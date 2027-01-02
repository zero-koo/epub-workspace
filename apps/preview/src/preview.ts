import { BASIC_STYLE, bookStyleCss, isBookStyle } from "@epub/epub/book-style";
import type { FrameMessage, RenderMessage } from "./messages.js";
import { READER_STYLE } from "./readerStyle.js";

const { documentElement: root, body } = document;

/**
 * CSP 가 막지 않아 직접 빼는 요소. `<meta http-equiv="refresh">` 는 프레임을 옮기고, `<link rel="preconnect">` 는 밖에 연결한다. 뒤의 것은
 * `<iframe srcdoc>` 안의 글로도 숨어 들어온다.
 */
const REMOVED = "meta, link, iframe, object, embed";

const send = (message: FrameMessage) => parent.postMessage(message, "*");

/**
 * 같은 주소의 이미지는 이미 불러온 요소를 다시 쓴다. 새 요소로 바꾸면 불러올 때까지 높이가 0 이라 밀어 둔 자리가 움직인다.
 *
 * 다른 문서로 옮긴 `<img>` 는 다시 불러오므로, 새 본문을 넣은 뒤에 제자리에 놓는다.
 */
function replaceBody(fresh: HTMLElement): void {
  const shown = [...document.images];
  const kept: [slot: Element, image: HTMLImageElement][] = [];
  for (const image of fresh.querySelectorAll("img")) {
    const at = shown.findIndex(({ src }) => src === image.src);
    const [same] = at === -1 ? [] : shown.splice(at, 1);
    if (same) {
      same.alt = image.alt;
      const slot = document.createElement("span");
      image.replaceWith(slot);
      kept.push([slot, same]);
    }
  }
  body.replaceChildren(...fresh.childNodes);
  for (const [slot, image] of kept) {
    slot.replaceWith(image);
  }
}

let shownChapter: string | undefined;

const sheet = document.createElement("style");
document.head.append(sheet);

function dress(style: unknown): void {
  const css = bookStyleCss(isBookStyle(style) ? style : BASIC_STYLE) + READER_STYLE;
  // 같은 것을 다시 넣어도 브라우저는 모든 글의 모양을 새로 셈한다.
  if (sheet.textContent !== css) {
    sheet.textContent = css;
  }
}

function render({ chapterId, xhtml, theme, style }: RenderMessage): void {
  const chapter = new DOMParser().parseFromString(xhtml, "application/xhtml+xml");
  for (const element of chapter.body.querySelectorAll(REMOVED)) {
    element.remove();
  }
  // `<form name="body">` 가 있으면 `document.body` 가 그 요소를 가리켜 다음 글부터 그리지 못한다.
  for (const element of chapter.body.querySelectorAll("[name]")) {
    element.removeAttribute("name");
  }
  for (const link of chapter.body.querySelectorAll<HTMLElement>('a:not([href^="#"])')) {
    link.tabIndex = -1;
  }
  root.lang = chapter.documentElement.lang;
  root.dataset.theme = theme;
  dress(style);
  replaceBody(chapter.body);
  if (chapterId !== shownChapter) {
    shownChapter = chapterId;
    scrollTo(0, 0);
  }
}

/** 각주로 간다. `id` 는 비어 있지 않다. 주소의 `#` 를 바꾸면 편집기의 뒤로 가기에 끼어들어 직접 민다. */
function goTo(id: string): void {
  const target = document.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
  if (target) {
    // 키보드로 왔으면 다음 `Tab` 이 각주에서 이어진다. -1 이면 Safari 가 글의 처음으로 돌아가므로 초점이 있는 동안만 0 이다.
    target.tabIndex = 0;
    target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
    target.focus({ preventScroll: true });
    target.scrollIntoView();
  }
}

function followOnlyFootnotes(event: MouseEvent): void {
  event.preventDefault();
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  const href = link?.getAttribute("href");
  if (href?.startsWith("#") && href.length > 1) {
    goTo(href.slice(1));
  }
}

document.addEventListener("click", followOnlyFootnotes);
document.addEventListener("auxclick", (event) => event.preventDefault());
// `error` 는 거품이 일지 않는다.
document.addEventListener(
  "error",
  ({ target }) => {
    if (target instanceof HTMLImageElement) {
      send({ type: "image-error", src: target.getAttribute("src") ?? "" });
    }
  },
  true,
);
addEventListener("message", ({ source, data }: MessageEvent<RenderMessage>) => {
  if (source === parent && data.type === "render") {
    render(data);
  }
});
send({ type: "ready" });
