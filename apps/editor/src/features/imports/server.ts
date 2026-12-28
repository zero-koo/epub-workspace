import { api } from "@epub/backend/convex/_generated/api.js";
import { useConvex } from "convex/react";
import { useMemo, useSyncExternalStore } from "react";
import { forgetNotes } from "./device.js";
import { type ImportServer, Uploads, type UploadsState } from "./uploads.js";

/** 이 탭의 올리기는 하나뿐이다. 서재를 떠나도 이어진다. */
export const uploads = new Uploads();

/** 작가가 로그아웃하면 부른다. 하던 올리기를 멈추고 파일 이름을 지운다. */
export function forgetImports(): void {
  uploads.reset();
  forgetNotes();
}

export const useUploads = (): UploadsState =>
  useSyncExternalStore(uploads.subscribe, uploads.state);

export function useImportServer(): ImportServer {
  const convex = useConvex();
  return useMemo(
    () => ({
      requestUpload: async (args) => await convex.action(api.imports.requestUpload, args),
      begin: async (args) => await convex.action(api.imports.begin, args),
      cancel: async (args) => await convex.mutation(api.imports.cancel, args),
    }),
    [convex],
  );
}
