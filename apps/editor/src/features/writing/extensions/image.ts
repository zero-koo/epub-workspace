import { Node } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { NodeView } from "@tiptap/pm/view";
import type { ImageUrls } from "../imageUrls.js";

const NAME = "image";

/** 본문 이미지와 캡션. `src` 는 에셋 id 이고, 보이는 주소는 `urls` 가 준다. 밖의 주소는 붙여 넣어도 읽지 않는다. */
export const imageNode = (urls: ImageUrls) =>
  Node.create({
    name: NAME,
    group: "block",
    content: "inline*",
    draggable: true,
    isolating: true,
    addAttributes: () => ({
      src: { isRequired: true, rendered: false },
      alt: { default: "", rendered: false },
    }),
    parseHTML: () => [
      {
        tag: "figure[data-asset]",
        contentElement: "figcaption",
        getAttrs: (figure) => ({
          src: figure.dataset.asset,
          alt: figure.querySelector("img")?.alt ?? "",
        }),
      },
    ],
    renderHTML: ({ node }) => [
      "figure",
      { "data-asset": node.attrs.src },
      ["img", { alt: node.attrs.alt }],
      ["figcaption", 0],
    ],
    addNodeView:
      () =>
      ({ node }) =>
        imageView(node, urls),
  });

function imageView(first: ProseMirrorNode, urls: ImageUrls): NodeView {
  let node = first;
  const dom = document.createElement("figure");
  const image = document.createElement("img");
  const caption = document.createElement("figcaption");
  image.contentEditable = "false";
  dom.append(image, caption);

  const draw = () => {
    dom.dataset.asset = node.attrs.src;
    caption.toggleAttribute("data-empty", node.childCount === 0);
    image.alt = node.attrs.alt;
    const url = urls.current().get(node.attrs.src);
    if (url === undefined) {
      image.removeAttribute("src");
    } else if (image.getAttribute("src") !== url) {
      image.src = url;
    }
  };
  image.addEventListener("error", () => urls.broken(node.attrs.src));
  const unsubscribe = urls.subscribe(draw);
  draw();
  urls.want(node.attrs.src);

  return {
    dom,
    contentDOM: caption,
    update: (next) => {
      if (next.type !== node.type) {
        return false;
      }
      node = next;
      draw();
      urls.want(node.attrs.src);
      return true;
    },
    // 주소를 바꿔 다는 것은 편집이 아니다.
    ignoreMutation: (mutation) => !caption.contains(mutation.target),
    destroy: unsubscribe,
  };
}
