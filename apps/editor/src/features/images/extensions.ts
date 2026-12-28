import { Extension, type Extensions } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { notify } from "../../ui/notices.js";
import { captionedImage, imageShortcuts, selectImage } from "./imageKeys.js";
import { createManuscriptUploads, type ManuscriptUploads } from "./manuscriptUploads.js";
import { isImage } from "./placement.js";
import { createUploads, type ImageServer, isRunning, type Uploads } from "./uploads.js";

/** 편집기마다 하나. 편집기는 화면보다 먼저 만들어지므로 서버와 메뉴는 `Images` 가 나중에 잇는다. */
export interface ImageStorage {
  uploads: Uploads;
  places: ManuscriptUploads | null;
  connect: (server: ImageServer) => void;
  /** 고른 이미지의 메뉴로 초점을 옮긴다. 메뉴가 없으면 `false` 다. */
  openMenu: () => boolean;
}

declare module "@tiptap/core" {
  interface Storage {
    imageEditing: ImageStorage;
  }
}

function createStorage(): ImageStorage {
  // TipTap 이 저장소를 얕게 옮겨 담으므로, 바뀌는 서버는 저장소의 값으로 두지 않는다.
  let connected: ImageServer | null = null;
  return {
    uploads: createUploads(() => {
      if (connected === null) {
        throw new Error("이미지를 올릴 서버가 없다");
      }
      return connected;
    }),
    places: null,
    connect: (server) => {
      connected = server;
    },
    openMenu: () => false,
  };
}

const ImageEditing = Extension.create<object, ImageStorage>({
  name: "imageEditing",
  addStorage: createStorage,
  addKeyboardShortcuts() {
    return imageShortcuts(() => this.storage.openMenu());
  },
  addProseMirrorPlugins() {
    const places = createManuscriptUploads(this.editor, this.storage.uploads);
    this.storage.places = places;
    return [places.plugin, imageInput(places)];
  },
  onDestroy() {
    tellLeftovers(this.storage.uploads);
  },
});

/** 파일을 끌어 놓고 붙여 넣기, 이미지를 눌러 고르기. */
const imageInput = (places: ManuscriptUploads) =>
  new Plugin({
    props: {
      handlePaste: (view, { clipboardData }) => {
        const files = clipboardData === null ? [] : [...clipboardData.files];
        if (files.length === 0 || hasText(clipboardData?.getData("text/html") ?? "")) {
          return false;
        }
        places.start(files, view.state.selection.to);
        return true;
      },
      handleDrop: (view, { dataTransfer, clientX, clientY }) => {
        // 원고 안의 이미지를 끌어도 브라우저가 파일을 함께 준다.
        const files = view.dragging === null ? [...(dataTransfer?.files ?? [])] : [];
        const target = view.posAtCoords({ left: clientX, top: clientY });
        if (files.length === 0 || target === null) {
          return false;
        }
        places.start(files, target.pos);
        return true;
      },
      handleClickOn: (view, ...clicked) => {
        const [, node, position, event] = clicked;
        if (!(isImage(node) && event.target instanceof HTMLImageElement)) {
          return false;
        }
        selectImage(view, position);
        return true;
      },
      decorations: (state) => {
        const image = captionedImage(state);
        return image === null
          ? null
          : DecorationSet.create(state.doc, [
              Decoration.node(image.from, image.to, { class: "is-in-caption" }),
            ]);
      },
    },
  });

/** Word 는 글을 복사해도 그림으로 찍은 것을 함께 준다. 웹에서 복사한 이미지의 HTML 에는 글이 없다. */
const hasText = (html: string): boolean =>
  new DOMParser().parseFromString(html, "text/html").body.textContent.trim() !== "";

/** 챕터를 떠나면 넣을 원고도, 실패를 남길 자리도 없다. 올린 것은 책에 남으므로 어디에 있는지 알린다. */
function tellLeftovers(uploads: Uploads): void {
  const tell = () => {
    const left = uploads.current();
    if (left.length === 0 || left.some(isRunning)) {
      return;
    }
    const kept = left.filter(({ state }) => state.kind === "registered").length;
    const lost = left.length - kept;
    uploads.remove(left.map(({ id }) => id));
    if (kept > 0) {
      notify(`원고에 넣지 못한 이미지 ${kept}장이 이 책의 「이미지」에 있습니다.`);
    }
    if (lost > 0) {
      notify(`올리지 못한 이미지 ${lost}장은 원고에서 뺐습니다.`);
    }
  };
  uploads.subscribe(tell);
  tell();
}

export const imageExtensions: Extensions = [ImageEditing];
