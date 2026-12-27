/** 책마다 하나인 이미지 서랍의 상태. 서랍을 닫거나 화면을 떠나도 올리기가 이어진다. */

import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ConvexReactClient } from "convex/react";
import { notify } from "../../ui/notices.js";
import { createImageUrls, type ImageUrls } from "../writing/imageUrls.js";
import { convexImageServer } from "./server.js";
import { createUploads, isRunning, type Uploads } from "./uploads.js";

export interface Shelf {
  /** 등록이 끝난 것은 격자에 보이므로 여기서 빠진다. */
  uploads: Uploads;
  urls: ImageUrls;
}

const shelves = new Map<Id<"projects">, Shelf>();

export function shelfOf(convex: ConvexReactClient, projectId: Id<"projects">): Shelf {
  const opened = shelves.get(projectId);
  if (opened !== undefined) {
    return opened;
  }
  const server = convexImageServer(convex, projectId);
  const uploads = createUploads(() => server);
  uploads.subscribe(() => {
    const current = uploads.current();
    const registered = current.filter(({ state }) => state.kind === "registered");
    if (registered.length > 0 && !current.some(isRunning)) {
      uploads.remove(registered.map(({ id }) => id));
      notify(`이미지 ${registered.length}장을 올렸습니다.`);
    }
  });
  const shelf = {
    uploads,
    urls: createImageUrls((assetIds) =>
      convex.action(api.assets.getUrls, { assetIds: assetIds as Id<"assets">[] }),
    ),
  };
  shelves.set(projectId, shelf);
  return shelf;
}
