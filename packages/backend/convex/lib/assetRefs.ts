/**
 * 이미지를 보이는 곳의 색인(docs/ARCHITECTURE.md §5.1, ADR-0020). `assetRefs` 와 `orphanedAt` 을 맞추는 곳은 여기 하나다.
 *
 * 참조가 하나라도 있는 이미지에는 `orphanedAt` 이 없다. 등록이 찍은 `orphanedAt` 은 처음 보일 때 없어진다.
 */

import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel.js";
import type { MutationCtx } from "../_generated/server.js";
import { getOwned, type OwnerMutationCtx } from "../owner.js";

/**
 * 본문 하나가 보이는 서로 다른 이미지의 상한(docs/REQUIREMENTS.md §7.2). 이미지를 모두 바꾸는 저장이 한 장에 네 번까지
 * 읽어, 한 트랜잭션의 조회 4 096번 안에 여유를 두고 들어온다.
 */
const MAX_IMAGES = 500;

/** 거절 오류에 담는 `src` 의 길이. 에셋 id 는 다 들어가고, 본문에 붙은 `data:` 이미지는 오류와 로그에 실리지 않는다. */
const MAX_REPORTED_CHARACTERS = 64;

const IMAGE_KINDS: readonly Doc<"assets">["kind"][] = ["image", "cover"];

type BodyVersion = Pick<Doc<"chapterVersions">, "_id" | "projectId" | "chapterId" | "source">;
type HolderId = Doc<"assetRefs">["holderId"];

/** 본문의 `image.src` 를 `projectId` 의 이미지와 그렇지 않은 `src` 로 나눈다. */
export async function findImages(
  ctx: OwnerMutationCtx,
  projectId: Id<"projects">,
  sources: ReadonlySet<string>,
): Promise<{ images: Doc<"assets">[]; missing: ReadonlySet<string> }> {
  if (sources.size > MAX_IMAGES) {
    throw new ConvexError({ code: "too-many-images" });
  }
  const found = await Promise.all(
    [...sources].map(async (source) => ({
      source,
      image: await findImage(ctx, projectId, source),
    })),
  );
  return {
    images: found.flatMap(({ image }) => image ?? []),
    missing: new Set(found.flatMap(({ source, image }) => (image === null ? source : []))),
  };
}

export const imageNotFound = (missing: ReadonlySet<string>) =>
  new ConvexError({
    code: "image-not-found",
    ids: [...missing].map((source) =>
      Array.from(source).slice(0, MAX_REPORTED_CHARACTERS).join(""),
    ),
  });

/** 남의 것, 다른 프로젝트의 것, 없는 것, 이미지가 아닌 것을 구별하지 않는다. */
async function findImage(
  ctx: OwnerMutationCtx,
  projectId: Id<"projects">,
  source: string,
): Promise<Doc<"assets"> | null> {
  const assetId = ctx.db.normalizeId("assets", source);
  if (assetId === null) {
    return null;
  }
  try {
    const asset = await getOwned(ctx, "assets", assetId);
    return asset.projectId === projectId && IMAGE_KINDS.includes(asset.kind) ? asset : null;
  } catch (error) {
    if (error instanceof ConvexError && error.data.code === "not-found") {
      return null;
    }
    throw error;
  }
}

/** 새 현재 본문의 이미지를 적는다. 정리 작업이 지우는 `autosave` 가 아니면 버전도 자기 참조를 갖는다. */
export async function setBodyRefs(
  ctx: Pick<MutationCtx, "db">,
  { _id, projectId, chapterId, source }: BodyVersion,
  images: readonly Doc<"assets">[],
): Promise<void> {
  const holderIds = source === "autosave" ? [chapterId] : [chapterId, _id];
  await setImageRefs(ctx, { projectId, holderIds }, images);
}

/** `holderIds` 가 저마다 `images` 만 보이게 색인을 맞춘다. `images` 는 같은 mutation 에서 확인한 에셋이다. */
export async function setImageRefs(
  ctx: Pick<MutationCtx, "db">,
  { projectId, holderIds }: { projectId: Id<"projects">; holderIds: readonly HolderId[] },
  images: readonly Doc<"assets">[],
): Promise<void> {
  await Promise.all(
    images
      .filter(({ orphanedAt }) => orphanedAt !== undefined)
      .map(({ _id }) => ctx.db.patch("assets", _id, { orphanedAt: undefined })),
  );
  const shown = new Set(images.map(({ _id }) => _id));
  const gone = await Promise.all(
    holderIds.map(async (holderId) => {
      const refs = await refsOf(ctx, holderId).collect();
      const held = new Set(refs.map(({ assetId }) => assetId));
      await Promise.all(
        [...shown]
          .filter((assetId) => !held.has(assetId))
          .map((assetId) => ctx.db.insert("assetRefs", { projectId, holderId, assetId })),
      );
      return refs.filter(({ assetId }) => !shown.has(assetId));
    }),
  );
  await dropRefs(ctx, gone.flat());
}

/** 챕터의 현재 본문이 보이는 이미지를 그 버전도 갖게 한다. 버전이 `autosave` 가 아니게 될 때 부른다. */
export async function keepBodyRefs(
  ctx: Pick<MutationCtx, "db">,
  { _id: holderId, projectId, chapterId }: BodyVersion,
): Promise<void> {
  const refs = await refsOf(ctx, chapterId).collect();
  await Promise.all(
    refs.map(({ assetId }) => ctx.db.insert("assetRefs", { projectId, holderId, assetId })),
  );
}

/** 한 곳의 참조는 `MAX_IMAGES` 개까지라 모두 읽어도 된다. */
export const refsOf = ({ db }: Pick<MutationCtx, "db">, holderId: HolderId) =>
  db.query("assetRefs").withIndex("by_holder", (q) => q.eq("holderId", holderId));

/** 참조를 지우고, 이제 아무 데도 보이지 않는 이미지에 `orphanedAt` 을 찍는다. */
export async function dropRefs(
  ctx: Pick<MutationCtx, "db">,
  refs: readonly Doc<"assetRefs">[],
): Promise<void> {
  await Promise.all(refs.map(({ _id }) => ctx.db.delete("assetRefs", _id)));
  const assetIds = new Set(refs.map(({ assetId }) => assetId));
  await Promise.all(
    [...assetIds].map(async (assetId) => {
      // 영구 삭제가 에셋을 먼저 지웠을 수 있다.
      const asset = await ctx.db.get("assets", assetId);
      if (asset !== null && !(await isShown(ctx, assetId))) {
        await ctx.db.patch("assets", assetId, { orphanedAt: Date.now() });
      }
    }),
  );
}

export async function isShown(
  { db }: Pick<MutationCtx, "db">,
  assetId: Id<"assets">,
): Promise<boolean> {
  const ref = await db
    .query("assetRefs")
    .withIndex("by_asset", (q) => q.eq("assetId", assetId))
    .first();
  return ref !== null;
}
