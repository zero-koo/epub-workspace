/**
 * 이미지 올리기(docs/ARCHITECTURE.md §8.1). 여러 장을 한 번에 예약하고, 다 올린 뒤 모아서 등록한다. 어디에 넣을지는
 * 모른다. 원고와 서랍이 하나씩 갖는다.
 */

import type { Id } from "@epub/backend/convex/_generated/dataModel.js";
import type { Registration } from "@epub/backend/convex/assets.js";
import { formatCount } from "../../lib/format.js";
import { codeMessage, type ErrorCode, errorCode, errorMessage } from "../../lib/messages.js";
import { isPermanent, MAX_FILES, refusalOf } from "./uploadRules.js";

type FileId = Id<"files">;

/** 이미지 화면이 서버에 하는 일. 테스트는 이 자리에 가짜 서버를 넣는다. */
export interface ImageServer {
  requestUploads: (files: readonly File[]) => Promise<{ fileId: FileId; uploadUrl: string }[]>;
  put: (url: string, file: File, onProgress: (ratio: number) => void) => Promise<void>;
  register: (fileIds: FileId[]) => Promise<Registration[]>;
}

export type UploadState =
  /** 예약하거나 올리는 중이다. */
  | { kind: "sending"; ratio: number }
  | { kind: "registering" }
  | { kind: "registered"; assetId: Id<"assets"> }
  | { kind: "failed"; message: string; canRetry: boolean };

/** 바뀔 때마다 새 객체다. */
export interface Upload {
  readonly id: string;
  readonly fileName: string;
  readonly state: UploadState;
}

export interface Uploads {
  /** 받은 순서대로다. */
  current: () => readonly Upload[];
  subscribe: (listener: () => void) => () => void;
  /** 올리기 시작하고 새 id 를 받은 순서대로 준다. */
  add: (files: readonly File[]) => string[];
  /** 실패한 것만 다시 한다. */
  retry: (ids: readonly string[]) => void;
  remove: (ids: readonly string[]) => void;
}

/** `fileId` 는 서버가 아직 파일을 갖고 있을 수 있는 예약이다. 다시 올리기 전에 먼저 묻는다. */
interface Item {
  id: string;
  file: File;
  fileId: FileId | null;
}
interface Reserved {
  item: Item;
  fileId: FileId;
}

/** 브라우저가 한 서버에 함께 여는 연결은 여섯 개쯤이다. 원고의 다른 요청이 쓸 것을 남긴다. */
const PARALLEL_PUTS = 4;

/** 거절해도 서버가 파일을 남겨 두는 까닭. 같은 `fileId` 로 다시 등록하면 된다. */
const KEPT: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  "svg-sanitizer-busy",
  "file-quota-exceeded",
]);

/** 서버에 파일이 없다. 다시 올려야 한다. */
const NOT_THERE: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  "file-not-uploaded",
  "file-not-reserved",
]);

export const isRunning = ({ state }: Upload): boolean =>
  state.kind === "sending" || state.kind === "registering";

export function createUploads(server: () => ImageServer): Uploads {
  const items = new Map<string, Item>();
  let uploads: readonly Upload[] = [];
  const listeners = new Set<() => void>();

  const publish = (next: readonly Upload[]) => {
    uploads = next;
    for (const listener of [...listeners]) {
      listener();
    }
  };
  const settle = (states: ReadonlyMap<string, UploadState>) =>
    publish(
      uploads.map((upload) => {
        const state = states.get(upload.id);
        return state === undefined ? upload : { ...upload, state };
      }),
    );
  const moveAll = (moved: readonly Item[], state: UploadState) =>
    settle(new Map(moved.map(({ id }) => [id, state])));

  /** 등록하고 결과를 적는다. 서버에 파일이 없어 다시 올려야 하는 것을 준다. */
  const register = async (asked: readonly Reserved[]): Promise<Item[]> => {
    moveAll(
      asked.map(({ item }) => item),
      { kind: "registering" },
    );
    const answers = await server().register(asked.map(({ fileId }) => fileId));
    const states = new Map<string, UploadState>();
    const missing: Item[] = [];
    for (const [index, { item }] of asked.entries()) {
      const answer = answers[index] ?? { error: "file-not-uploaded" };
      if ("error" in answer && !KEPT.has(answer.error)) {
        item.fileId = null;
      }
      if ("error" in answer && NOT_THERE.has(answer.error)) {
        missing.push(item);
      } else {
        states.set(item.id, stateOf(answer));
      }
    }
    settle(states);
    return missing;
  };

  /** 앞에서 답을 잃은 것을 먼저 묻는다. */
  const ask = async (asked: readonly Reserved[]): Promise<Item[]> => {
    try {
      return await register(asked);
    } catch (error) {
      if (errorCode(error) !== "not-found") {
        throw error;
      }
      // 정리 작업이 예약을 지웠다. 하나만 없어도 묶음이 모두 거절되니, 이미 등록된 것을 또 올리지 않게 따로 묻는다.
      if (asked.length > 1) {
        return (await Promise.all(asked.map((one) => ask([one])))).flat();
      }
      return asked.map(({ item }) => {
        item.fileId = null;
        return item;
      });
    }
  };

  const send = async (sent: readonly Item[]): Promise<void> => {
    if (sent.length === 0) {
      return;
    }
    moveAll(sent, { kind: "sending", ratio: 0 });
    const reserved = await server().requestUploads(sent.map(({ file }) => file));
    const sending = sent.map((item, index) => {
      const reservation = reserved[index];
      if (reservation === undefined) {
        throw new Error("예약한 수가 올릴 수와 다르다");
      }
      item.fileId = reservation.fileId;
      return { item, ...reservation };
    });
    const queue = [...sending];
    const work = async (): Promise<void> => {
      const next = queue.shift();
      if (next === undefined) {
        return;
      }
      const { item, uploadUrl } = next;
      await server()
        .put(uploadUrl, item.file, (ratio) => moveAll([item], { kind: "sending", ratio }))
        // 답을 잃었어도 다 올라갔을 수 있다. 올라갔는지는 등록이 알려 준다.
        .catch(() => undefined);
      await work();
    };
    await Promise.all(Array.from({ length: PARALLEL_PUTS }, work));
    moveAll(await register(sending), failure("file-not-uploaded"));
  };

  const run = async (started: readonly Item[]): Promise<void> => {
    try {
      const fresh = started.filter(({ fileId }) => fileId === null);
      const reserved = started.flatMap((item) =>
        item.fileId === null ? [] : [{ item, fileId: item.fileId }],
      );
      const missing = reserved.length === 0 ? [] : await ask(reserved);
      await send([...fresh, ...missing]);
    } catch (error) {
      const code = errorCode(error);
      const failed: UploadState = {
        kind: "failed",
        message: errorMessage(error),
        canRetry: code === null || !isPermanent(code),
      };
      const running = new Set(uploads.filter(isRunning).map(({ id }) => id));
      moveAll(
        started.filter(({ id }) => running.has(id)),
        failed,
      );
    }
  };

  return {
    current: () => uploads,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add: (files) => {
      if (files.length === 0) {
        return [];
      }
      if (files.length > MAX_FILES) {
        const id = crypto.randomUUID();
        const fileName = `파일 ${formatCount(files.length)}개`;
        publish([...uploads, { id, fileName, state: failure("too-many-files") }]);
        return [id];
      }
      const accepted: Item[] = [];
      const added = files.map((file): Upload => {
        const id = crypto.randomUUID();
        const refusal = refusalOf(file);
        if (refusal === null) {
          const item = { id, file, fileId: null };
          items.set(id, item);
          accepted.push(item);
        }
        return {
          id,
          fileName: file.name,
          state: refusal === null ? { kind: "sending", ratio: 0 } : failure(refusal),
        };
      });
      publish([...uploads, ...added]);
      void run(accepted);
      return added.map(({ id }) => id);
    },
    retry: (ids) => {
      const retried = uploads.flatMap(({ id, state }) =>
        ids.includes(id) && state.kind === "failed" && state.canRetry ? (items.get(id) ?? []) : [],
      );
      // 누른 것이 바로 보이고, 두 번 눌러도 한 번만 한다.
      moveAll(retried, { kind: "sending", ratio: 0 });
      // 여러 번에 나눠 넣은 것이 함께 실패했으면 한 번에 보낼 수 있는 수를 넘는다.
      for (let start = 0; start < retried.length; start += MAX_FILES) {
        void run(retried.slice(start, start + MAX_FILES));
      }
    },
    remove: (ids) => {
      for (const id of ids) {
        items.delete(id);
      }
      publish(uploads.filter(({ id }) => !ids.includes(id)));
    },
  };
}

const failure = (code: ErrorCode): UploadState => ({
  kind: "failed",
  message: codeMessage(code),
  canRetry: !isPermanent(code),
});

const stateOf = (answer: Registration): UploadState =>
  "error" in answer ? failure(answer.error) : { kind: "registered", assetId: answer.assetId };
