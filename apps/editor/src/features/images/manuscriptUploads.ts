/**
 * 원고에 올리는 이미지. 등록이 끝날 때까지 문서에는 없고 자리만 기억한다(docs/SCREENS.md §9.2). 그래서 그 사이에
 * 저장하는 본문에도 없다.
 */

import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import type { StepMap } from "@tiptap/pm/transform";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { notify } from "../../ui/notices.js";
import { imagePlace, imageType } from "./placement.js";
import type { Uploads } from "./uploads.js";

interface Place {
  id: string;
  position: number;
  /** 넣은 순서. 같은 자리에 여럿이면 이 순서로 놓인다. */
  order: number;
}

type Change =
  | { kind: "added"; places: Place[] }
  | { kind: "removed"; ids: readonly string[] }
  /** 단계마다 이미지 하나를 넣었다. */
  | { kind: "inserted"; places: Place[] };

const key = new PluginKey<readonly Place[]>("manuscriptUploads");

/** 문서가 바뀐 만큼 자리를 옮긴다. 같은 자리에 넣은 이미지가 앞 순서면 뒤로 밀린다. */
const movePlace = (place: Place, maps: readonly StepMap[], inserted: readonly Place[]): Place => ({
  ...place,
  position: maps.reduce((position, map, step) => {
    const other = inserted[step];
    return map.map(position, other !== undefined && other.order < place.order ? 1 : -1);
  }, place.position),
});

function applyChange(tr: Transaction, places: readonly Place[]): readonly Place[] {
  const change = tr.getMeta(key) as Change | undefined;
  if (change === undefined && !tr.docChanged) {
    return places;
  }
  const inserted = change?.kind === "inserted" ? change.places : [];
  const moved = places.map((place) => movePlace(place, tr.mapping.maps, inserted));
  switch (change?.kind) {
    case "added":
      return [...moved, ...change.places];
    case "removed":
      return moved.filter(({ id }) => !change.ids.includes(id));
    case "inserted":
      return moved.filter(({ id }) => !inserted.some((place) => place.id === id));
    default:
      return moved;
  }
}

export interface ManuscriptUploads {
  plugin: Plugin;
  /** `position` 의 자리에 올리기 시작한다. */
  start: (files: readonly File[], position: number) => void;
  remove: (id: string) => void;
  /** 올리는 이미지마다 원고 안에 있는 자리. 안은 React 가 그린다. */
  hostOf: (id: string) => HTMLElement;
}

export function createManuscriptUploads(editor: Editor, uploads: Uploads): ManuscriptUploads {
  const hosts = new Map<string, HTMLElement>();
  let nextOrder = 0;

  const hostOf = (id: string): HTMLElement => {
    let host = hosts.get(id);
    if (host === undefined) {
      host = document.createElement("div");
      host.className = "image-upload";
      hosts.set(id, host);
    }
    return host;
  };

  const change = (view: EditorView, made: Change, tr = view.state.tr) =>
    view.dispatch(tr.setMeta(key, made));

  /** 등록이 끝난 것을 받은 순서대로 넣는다. */
  const insertRegistered = (view: EditorView) => {
    if (editor.isDestroyed || view.composing || !view.editable) {
      return;
    }
    const { state } = view;
    const assetIds = new Map(
      uploads
        .current()
        .flatMap(({ id, state: upload }) =>
          upload.kind === "registered" ? [[id, upload.assetId] as const] : [],
        ),
    );
    const type = imageType(state);
    const { tr } = state;
    const inserted: Place[] = [];
    for (const place of key.getState(state) ?? []) {
      const assetId = assetIds.get(place.id);
      if (assetId !== undefined) {
        const { position } = movePlace(place, tr.mapping.maps, inserted);
        tr.insert(imagePlace(tr.doc, position, type), type.create({ src: assetId, alt: "" }));
        inserted.push(place);
      }
    }
    if (inserted.length === 0) {
      return;
    }
    change(view, { kind: "inserted", places: inserted }, closeHistory(tr));
    const ids = inserted.map(({ id }) => id);
    forget(ids);
    notify(`이미지 ${ids.length}장을 넣었습니다.`);
  };

  const forget = (ids: readonly string[]) => {
    for (const id of ids) {
      hosts.delete(id);
    }
    uploads.remove(ids);
  };

  const plugin = new Plugin<readonly Place[]>({
    key,
    state: { init: () => [], apply: applyChange },
    props: {
      decorations: (state) => decorate(state.doc, key.getState(state) ?? [], hostOf),
    },
    view: (view) => {
      // 읽기만 하는 동안(복구 제안, 복원)이나 글자를 조합하는 동안에 끝났으면 그 뒤에 넣는다.
      const settle = () => {
        if (uploads.current().some(({ state }) => state.kind === "registered")) {
          queueMicrotask(() => insertRegistered(view));
        }
      };
      // ProseMirror 가 마지막 글자를 문서에 넣은 뒤여야 한다.
      const afterComposition = () => setTimeout(settle);
      view.dom.addEventListener("compositionend", afterComposition);
      const unsubscribe = uploads.subscribe(settle);
      return {
        update: settle,
        destroy: () => {
          view.dom.removeEventListener("compositionend", afterComposition);
          unsubscribe();
        },
      };
    },
  });

  return {
    plugin,
    hostOf,
    start: (files, position) => {
      const { view } = editor;
      const at = imagePlace(view.state.doc, position, imageType(view.state));
      const places = uploads.add(files).map((id): Place => {
        nextOrder += 1;
        return { id, position: at, order: nextOrder };
      });
      change(view, { kind: "added", places });
    },
    remove: (id) => {
      change(editor.view, { kind: "removed", ids: [id] });
      forget([id]);
    },
  };
}

const decorate = (
  doc: Node,
  places: readonly Place[],
  hostOf: (id: string) => HTMLElement,
): DecorationSet =>
  DecorationSet.create(
    doc,
    places
      .toSorted((a, b) => a.order - b.order)
      .map(({ id, position }) =>
        Decoration.widget(position, () => hostOf(id), {
          key: id,
          side: -1,
          ignoreSelection: true,
          stopEvent: () => true,
        }),
      ),
  );
