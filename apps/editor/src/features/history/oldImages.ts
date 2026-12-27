import { api } from "@epub/backend/convex/_generated/api.js";
import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { ConvexReactClient } from "convex/react";
import { errorCode } from "../../lib/messages.js";
import { createImageUrls, type ImageUrls } from "../writing/imageUrls.js";

/** 지워진 이미지의 주소. */
export const GONE = "";

/** 옛 글의 이미지 주소. 지워진 이미지는 `GONE` 이다. 묶음에 하나라도 있으면 거절되고 하나씩 다시 묻는다. */
export const createOldImages = (convex: ConvexReactClient): ImageUrls =>
  createImageUrls(async (assetIds) => {
    try {
      return await convex.action(api.assets.getUrls, { assetIds: assetIds as Id<"assets">[] });
    } catch (error) {
      if (assetIds.length === 1 && errorCode(error) === "not-found") {
        return [GONE];
      }
      throw error;
    }
  });
